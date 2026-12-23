import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createAppCommands, type AppCommandDeps } from "../src/main/commands/app-commands";
import { MediaProbe } from "../src/main/services/media-probe";
import { PHOTO_SOUND_EXTENSIONS, PHOTO_SOUND_FILE_NAME, PhotoSound } from "../src/main/services/photo-sound";
import { runProcess } from "../src/main/services/process-runner";
import { ProjectStore } from "../src/main/services/project-store";
import { SourceService } from "../src/main/services/source-service";
import { UserPreferencesStore } from "../src/main/services/user-preferences";

// Each test encodes several sounds; a busy machine needs more than five seconds.
vi.setConfig({ testTimeout: 30_000 });
const original = "stand-in shutter bytes";
vi.mock("../src/shared/domain", async (load) => ({
  ...(await load<typeof import("../src/shared/domain")>()),
  DUNES_SHUTTER_EFFECT_SHA256: createHash("sha256").update("stand-in shutter bytes").digest("hex").toUpperCase(),
}));

let root: string;
let keep: string;
let resources: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "sw-photo-sound-"));
  keep = path.join(root, "keep");
  resources = path.join(root, "resources");
  await mkdir(resources);
});
afterEach(() => rm(root, { recursive: true, force: true }));

async function tone(name: string, frequency = 900, codec: string[] = []): Promise<string> {
  const file = path.join(root, name);
  await runProcess("ffmpeg", [
    ...["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", `sine=frequency=${frequency}:duration=0.4`],
    ...["-metadata", "title=private title", ...codec, file],
  ]);
  return file;
}

const packageOriginal = () => writeFile(path.join(resources, PHOTO_SOUND_FILE_NAME), original);

it("keeps a private copy of the chosen sound, also after a restart and after the file moved", async () => {
  await packageOriginal();
  const sound = new PhotoSound([resources], keep);
  expect(await sound.state()).toEqual({ kind: "DEFAULT", choiceLost: false, defaultAvailable: true });
  const file = await tone("pop.wav");
  await sound.adopt(file);
  const used = (await sound.find())!;
  expect(path.dirname(used.path)).toBe(keep);
  expect(
    createHash("sha256")
      .update(await readFile(used.path))
      .digest("hex")
      .toUpperCase(),
  ).toBe(used.sha256);
  expect((await readFile(used.path)).includes("private title")).toBe(false);
  await rm(file);
  const reopened = new PhotoSound([resources], keep);
  expect(await reopened.find()).toEqual(used);
  expect(await reopened.state()).toMatchObject({ kind: "CHOSEN", name: "pop.wav", defaultAvailable: true });
  expect((await reopened.state()).durationMs).toBeCloseTo(400, -2);

  await reopened.useDefault();
  expect(await reopened.state()).toMatchObject({ kind: "DEFAULT" });
  expect((await reopened.find())!.path).toBe(path.join(resources, PHOTO_SOUND_FILE_NAME));
});

it("gives every sound its own file and hash, and removes old copies at the next start", async () => {
  const sound = new PhotoSound([resources], keep);
  await sound.adopt(await tone("one.wav", 500));
  const one = (await sound.find())!;
  await sound.adopt(await tone("two.wav", 1500));
  const two = (await sound.find())!;
  expect(two.sha256).not.toBe(one.sha256);
  await readFile(one.path); // A render that started with the first sound can still read it.
  await sound.adopt(path.join(root, "two.wav"));
  expect(await sound.find()).toEqual(two);
  await sound.removeUnused();
  expect((await readdir(keep)).sort()).toEqual([path.basename(two.path), "photo-sound.json"].sort());
});

it("accepts every offered format", async () => {
  const sound = new PhotoSound([resources], keep);
  for (const extension of PHOTO_SOUND_EXTENSIONS) {
    await sound.adopt(await tone(`sound.${extension}`));
    expect(await sound.state()).toMatchObject({ kind: "CHOSEN", name: `sound.${extension}`, defaultAvailable: false });
    expect(await new MediaProbe().probe((await sound.find())!.path)).toMatchObject({ audioCodec: "flac" });
  }
});

it("refuses files that are not sound and keeps the current one", async () => {
  await packageOriginal();
  const sound = new PhotoSound([resources], keep);
  const before = await sound.find();
  const text = path.join(root, "text.mp3");
  await writeFile(text, "not a sound at all".repeat(500));
  await expect(sound.adopt(text)).rejects.toThrow(/讀不到聲音/);
  await expect(sound.adopt(path.join(root, "gone.mp3"))).rejects.toThrow(/讀不到聲音/);
  await expect(sound.adopt(path.join(root, "notes.txt"))).rejects.toThrow(/MP3、WAV/);
  await expect(sound.adopt("\\\\nas\\sounds\\a.mp3")).rejects.toThrow(/網路路徑/);
  expect(await sound.find()).toEqual(before);
  expect(await readdir(keep)).toEqual([]);
});

it("falls back to the original when the kept copy is gone or damaged, and says so", async () => {
  await packageOriginal();
  const sound = new PhotoSound([resources], keep);
  await sound.adopt(await tone("pop.wav"));
  await writeFile((await sound.find())!.path, "damaged");
  const reopened = new PhotoSound([resources], keep);
  expect(await reopened.state()).toEqual({ kind: "DEFAULT", choiceLost: true, defaultAvailable: true });
  await rm(path.join(resources, PHOTO_SOUND_FILE_NAME));
  expect(await reopened.state()).toEqual({ kind: "NONE", choiceLost: true, defaultAvailable: false });
});

it("treats the original as the default again when the user picks it", async () => {
  const sound = new PhotoSound([resources], keep);
  await sound.adopt(await tone("pop.wav"));
  const download = path.join(root, "download.mp3");
  await writeFile(download, original);
  await sound.adopt(download);
  expect(await sound.state()).toEqual({ kind: "DEFAULT", choiceLost: false, defaultAvailable: true });
  expect((await sound.find())!.path).toBe(path.join(keep, PHOTO_SOUND_FILE_NAME));
});

it("warns agents and phones before an export whose photos would be silent", async () => {
  const store = new ProjectStore(path.join(root, "data"));
  await store.initialize();
  const preferences = new UserPreferencesStore(path.join(root, "data"));
  await preferences.initialize();
  const photo = path.join(root, "photo.jpg");
  await writeFile(photo, "photo bytes");
  const probe = new MediaProbe();
  vi.spyOn(probe, "probe").mockResolvedValue({ width: 1920, height: 1080 });
  const sources = new SourceService(store, probe);
  const { addedAssetIds } = await sources.importSelected([photo]);
  await sources.ensureMetadata(addedAssetIds[0]);
  const sound = new PhotoSound([resources], keep);
  const mode = { warnings: [], estimatedOutputBytes: 1 };
  const answers: Record<string, () => unknown> = {
    "concat:prepare-output": () => ({ token: "t", displayPath: "out.mp4" }),
    "concat:estimate": () => ({ canRender: true, modeEstimates: { lowMemory: mode, normal: mode } }),
    "photo-sound:get-state": () => sound.state(),
  };
  const commands = createAppCommands({
    store,
    preferences: () => preferences.snapshot(),
    renderCommands: {} as AppCommandDeps["renderCommands"],
    invoke: (async (channel: string) => answers[channel]()) as AppCommandDeps["invoke"],
    files: {} as AppCommandDeps["files"],
  });
  expect(await commands.render_check({})).toMatchObject({ warnings: [expect.stringContaining("不會有拍照聲")] });
  await packageOriginal();
  expect(await commands.render_check({})).toMatchObject({ warnings: [] });
});

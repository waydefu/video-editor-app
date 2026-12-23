import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { AudioPreviewService } from "../src/main/services/audio-preview";
import type { ProjectStore } from "../src/main/services/project-store";
import { DEFAULT_AUDIO_PROCESSING_OPTIONS } from "../src/shared/domain";

const controls = vi.hoisted(() => ({ probe: vi.fn(), run: vi.fn() }));
vi.mock("../src/main/services/media-probe", () => ({
  MediaProbe: class {
    probe = controls.probe;
  },
}));
vi.mock("../src/main/services/process-runner", () => ({ runProcess: controls.run }));
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  controls.probe.mockReset();
  controls.run.mockReset();
});

async function fixture(extension = "mp4") {
  const root = await mkdtemp(path.join(os.tmpdir(), "audio-preview-safety-"));
  roots.push(root);
  const source = path.join(root, `source.${extension}`);
  await writeFile(source, "four");
  const assetId = "a".repeat(64);
  let generation = 0;
  const fakeStore = {
    getProjectContext: () => ({ projectId: "project", generation }),
    isCurrentProjectContext: (context: { generation: number }) => context.generation === generation,
    getProject: () => ({ sources: [{ id: assetId, sourcePath: source, kind: "VIDEO" }], timelineRevision: 1 }),
  } as unknown as ProjectStore;
  const service = new AudioPreviewService(path.join(root, "preview"), fakeStore);
  await service.initialize();
  controls.probe.mockResolvedValue({ audioCodec: "aac", durationMs: 10_000 });
  controls.run.mockImplementation(async (_executable: string, args: string[]) => {
    if (args.at(-1)?.endsWith(".m4a")) await writeFile(args.at(-1)!, "audio");
    return { stdout: "", stderr: "" };
  });
  return {
    root,
    source,
    service,
    switchProject: () => {
      generation++;
    },
    request: { assetId, options: DEFAULT_AUDIO_PROCESSING_OPTIONS },
  };
}
it("rejects a non-finite preview range without probing or invoking ffmpeg", async () => {
  const { service, request } = await fixture();
  await expect(service.create({ ...request, startMs: NaN })).rejects.toThrow(/時間/);
  expect(controls.probe).not.toHaveBeenCalled();
  expect(controls.run).not.toHaveBeenCalled();
});
it("cache cleanup cannot delete unrelated user files in a preview directory", async () => {
  const { root, service } = await fixture();
  const unknown = path.join(root, "preview", "personal.mp3");
  await writeFile(unknown, "private");
  await service.cleanup(Date.now() + 9 * 24 * 60 * 60_000);
  expect((await stat(unknown)).size).toBe(7);
});
it("does not publish a preview when the source changes while it is being processed", async () => {
  const { service, request, source } = await fixture();
  controls.run.mockImplementation(async (_executable: string, args: string[]) => {
    if (args.at(-1)?.endsWith(".m4a")) {
      await writeFile(args.at(-1)!, "wrong audio");
      await writeFile(source, "changed bytes");
    }
    return { stdout: "", stderr: "" };
  });
  await expect(service.create(request)).rejects.toThrow(/來源.*變更/);
});

it("does not publish audio from a project reopened with the same source ID during processing", async () => {
  const { service, request, switchProject } = await fixture();
  controls.run.mockImplementation(async (_executable: string, args: string[]) => {
    if (args.at(-1)?.endsWith(".m4a")) {
      await writeFile(args.at(-1)!, "audio");
      switchProject();
    }
    return { stdout: "", stderr: "" };
  });
  await expect(service.create(request)).rejects.toThrow(/專案/);
});

it("puts a late sound at its own time, and reads the picture along where the sound alone hides it", async () => {
  for (const [extension, readsPicture] of [
    ["mp4", false],
    ["mts", true],
  ] as const) {
    controls.run.mockReset();
    const { service, request } = await fixture(extension);
    controls.run.mockImplementation(async (_executable: string, args: string[]) => {
      await Promise.all(args.filter((value) => value.endsWith(".m4a")).map((file) => writeFile(file, "audio")));
      return { stdout: "", stderr: "" };
    });
    await service.create(request);
    const args: string[] = controls.run.mock.calls[0][1];
    expect(args[args.indexOf("-af") + 1]).toMatch(/^aresample=48000:async=1:first_pts=0,/);
    expect(args.includes("0:v:0?"), extension).toBe(readsPicture);
  }
});

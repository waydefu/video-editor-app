import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAppCommands, type AppCommandDeps } from "../src/main/commands/app-commands";
import { buildConcatFilterGraph, buildInputArguments } from "../src/main/services/concat-render";
import { MediaProbe } from "../src/main/services/media-probe";
import { ProjectStore } from "../src/main/services/project-store";
import { isEnospcError } from "../src/main/services/render-disk-space";
import { SourceService } from "../src/main/services/source-service";
import { UserPreferencesStore, sanitizeAudioProtectionOptions } from "../src/main/services/user-preferences";
import { VoiceSeparation } from "../src/main/services/voice-separation";
import { reduceVoice } from "../src/main/services/voice-separation-worker";
import { DEFAULT_AUDIO_PROTECTION_OPTIONS } from "../src/shared/domain";
import { voiceSeparationWith } from "./helpers/voice-worker";

const roots: string[] = [];
const newRoot = async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "voice-separation-"));
  roots.push(root);
  return root;
};
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("lowering a separated voice", () => {
  const run = async (frames: number, removeShare: number, voiceShare = 1) => {
    const root = await newRoot();
    const source = Float32Array.from({ length: frames * 2 }, (_, index) => Math.sin(index * 0.37) * 1.5);
    const inputPath = path.join(root, "in.f32");
    const outputPath = path.join(root, "out.f32");
    await writeFile(inputPath, Buffer.from(source.buffer));
    const progress: number[] = [];
    await reduceVoice(
      { inputPath, outputPath, removeShare },
      // Like the real model: useless at both ends of what it is given.
      (left, right) => {
        const voice = (samples: Float32Array) =>
          samples.map((value, index) => (index < 4 || index >= samples.length - 4 ? 199 : value * voiceShare));
        return [voice(left), voice(right)];
      },
      (share) => progress.push(share),
      { partFrames: 100, fadeFrames: 10, marginFrames: 5 },
    );
    const bytes = await readFile(outputPath);
    return { source, output: new Float32Array(new Uint8Array(bytes).buffer), progress };
  };

  it.each([1, 99, 100, 101, 250, 305])(
    "keeps length, level and both channels without seams for %i frames",
    async (n) => {
      const { source, output, progress } = await run(n, 0.75);
      expect(output).toHaveLength(source.length);
      for (let index = 0; index < source.length; index += 1) expect(output[index]).toBeCloseTo(source[index] * 0.25, 5);
      expect(progress.at(-1)).toBe(1);
    },
  );

  it("does not touch sound the model does not take for a voice", async () => {
    const { source, output } = await run(250, 0.94, 0);
    // The useless ends never reach the output.
    expect([...output]).toEqual([...source]);
  });
});

describe("voice model download", () => {
  const contents = [Buffer.from("vocals model"), Buffer.from("accompaniment")];
  const files = ["vocals.onnx", "accompaniment.onnx"].map((name, index) => ({
    name,
    bytes: contents[index].length,
    sha256: createHash("sha256").update(contents[index]).digest("hex"),
  }));
  const setup = async (fetcher: typeof fetch, runtime = true) => {
    const root = await newRoot();
    if (runtime) {
      await mkdir(path.join(root, "node_modules", "sherpa-onnx-node"), { recursive: true });
      await writeFile(path.join(root, "node_modules", "sherpa-onnx-node", "sherpa-onnx.js"), "");
    }
    const models = path.join(root, "models");
    return { models, service: new VoiceSeparation({ runtimeRoots: [root], modelRoots: [models], fetcher, files }) };
  };
  const serve = (bodies: Buffer[]) =>
    vi.fn(async (url: string | URL | Request) => {
      expect(String(url)).toMatch(/^https:\/\/huggingface\.co\/.+\/resolve\/[0-9a-f]{40}\//);
      return new Response(new Uint8Array(bodies[files.findIndex((file) => String(url).endsWith(file.name))]));
    }) as unknown as typeof fetch;

  it("downloads once, checks the files and is ready", async () => {
    const fetcher = serve(contents);
    const { service } = await setup(fetcher);
    expect((await service.status()).state).toBe("NOT_INSTALLED");
    await expect(service.assertReady()).rejects.toThrow("模型還沒下載完成");
    const [first] = await Promise.all([service.install(), service.install()]);
    expect(first.state).toBe("DOWNLOADING");
    await vi.waitFor(async () => expect((await service.status()).state).toBe("READY"));
    expect(fetcher).toHaveBeenCalledTimes(2);
    await service.assertReady();
  });

  it.each([
    ["changed", [Buffer.from("vocals MODEL"), contents[1]]],
    ["longer", [Buffer.from("vocals model and more"), contents[1]]],
    ["shorter", [Buffer.from("voc"), contents[1]]],
  ])("refuses and removes a %s file", async (_name, bodies) => {
    const { service, models } = await setup(serve(bodies));
    await service.install();
    await vi.waitFor(async () => expect((await service.status()).error).toContain("內容不符"));
    expect((await service.status()).state).toBe("NOT_INSTALLED");
    expect(await readdir(path.join(models, "spleeter-2stems-fp16"))).toEqual([]);
  });

  it("explains a missing network and can try again", async () => {
    let online = false;
    const good = serve(contents);
    const { service } = await setup((async (...args: Parameters<typeof fetch>) => {
      if (!online) throw new TypeError("fetch failed");
      return good(...args);
    }) as typeof fetch);
    await service.install();
    await vi.waitFor(async () => expect((await service.status()).error).toContain("無法連線"));
    online = true;
    await service.install();
    await vi.waitFor(async () => expect(await service.status()).toMatchObject({ state: "READY" }));
    expect((await service.status()).error).toBeUndefined();
  });

  it("notices a model damaged after its download and offers it again", async () => {
    const { service, models } = await setup(serve(contents));
    await service.install();
    await vi.waitFor(async () => expect((await service.status()).state).toBe("READY"));
    await writeFile(path.join(models, "spleeter-2stems-fp16", files[0].name), Buffer.alloc(files[0].bytes));
    await expect(service.assertReady()).rejects.toThrow("已損壞");
    expect((await service.status()).state).toBe("NOT_INSTALLED");
    await service.install();
    await vi.waitFor(async () => expect((await service.status()).state).toBe("READY"));
    await service.assertReady();
  });

  it("says when this build cannot do it", async () => {
    const { service } = await setup(serve(contents), false);
    expect((await service.install()).state).toBe("UNSUPPORTED");
    await expect(service.assertReady()).rejects.toThrow("執行元件");
  });
});

describe("the separation process", () => {
  const fail = async (message: string) => {
    const root = await newRoot();
    const service = await voiceSeparationWith(
      root,
      `exports.OfflineSourceSeparation = class { constructor() { throw new Error(${JSON.stringify(message)}); } };`,
    );
    const sound = path.join(root, "sound.wav");
    const header = Buffer.from(
      "524946460000000057415645666d7420100000000100020044ac000010b1020004001000646174610",
      "hex",
    );
    await writeFile(sound, Buffer.concat([header, Buffer.alloc(44_100)]));
    const clip = { sourcePath: sound, startMs: 0, durationMs: 100 };
    const error = await service.reduce(clip, 12, path.join(root, "out.wv")).catch((reason: unknown) => reason);
    expect((await readdir(root)).filter((name) => name.startsWith("out.wv"))).toEqual([]);
    return error as Error;
  };

  it("names the reason instead of the end of a stack", async () => {
    const error = await fail("模型讀取失敗\n{ long configuration }");
    expect(error.message).toBe("AI 降低人聲失敗：模型讀取失敗");
    expect(isEnospcError(error)).toBe(false);
  }, 30_000);

  it("lets the render see that the disk is full, so it pauses instead of failing", async () => {
    expect(isEnospcError(await fail("ENOSPC: no space left on device, write"))).toBe(true);
  }, 30_000);
});

describe("AI voice option", () => {
  it("is refused before a phone or agent starts a render without the model", async () => {
    const root = await newRoot();
    const store = new ProjectStore(root);
    await store.initialize();
    const preferences = new UserPreferencesStore(root);
    await preferences.initialize();
    let state = "NOT_INSTALLED";
    let audioProtection = { ...DEFAULT_AUDIO_PROTECTION_OPTIONS, aiVoiceSeparation: true as true | undefined };
    const mode = { warnings: [], estimatedOutputBytes: 1 };
    const answers: Record<string, () => unknown> = {
      "concat:prepare-output": () => ({ token: "t", displayPath: "out.mp4" }),
      "concat:estimate": () => ({ canRender: true, modeEstimates: { lowMemory: mode, normal: mode } }),
      "photo-sound:get-state": () => ({ kind: "DEFAULT" }),
      "voice-model:get-status": () => ({ state }),
    };
    const clip = path.join(root, "clip.mp4");
    await writeFile(clip, "clip bytes");
    const probe = new MediaProbe();
    vi.spyOn(probe, "probe").mockResolvedValue({ width: 1920, height: 1080, durationMs: 5_000, audioCodec: "aac" });
    const sources = new SourceService(store, probe);
    const { addedAssetIds } = await sources.importSelected([clip]);
    await sources.ensureMetadata(addedAssetIds[0]);
    const commands = createAppCommands({
      store,
      preferences: () => {
        const saved = preferences.snapshot();
        return { ...saved, renderDefaults: { ...saved.renderDefaults, audioProtection } };
      },
      renderCommands: {} as AppCommandDeps["renderCommands"],
      invoke: (async (channel: string) => answers[channel]()) as AppCommandDeps["invoke"],
      files: {} as AppCommandDeps["files"],
    });
    expect(await commands.render_check({})).toMatchObject({
      canRender: false,
      reason: expect.stringContaining("模型還沒下載完成"),
    });
    state = "READY";
    expect(await commands.render_check({})).toMatchObject({ canRender: true });
    state = "NOT_INSTALLED";
    audioProtection = { ...audioProtection, aiVoiceSeparation: undefined };
    expect(await commands.render_check({})).toMatchObject({ canRender: true });
  });

  it("is kept only when it is on, so other renders keep their keys", () => {
    expect(sanitizeAudioProtectionOptions(DEFAULT_AUDIO_PROTECTION_OPTIONS)).not.toHaveProperty("aiVoiceSeparation");
    expect(
      sanitizeAudioProtectionOptions({ ...DEFAULT_AUDIO_PROTECTION_OPTIONS, aiVoiceSeparation: true }),
    ).toHaveProperty("aiVoiceSeparation", true);
  });

  it("reads every lowered file at its own place after photos, music and effects, and does not duck again", () => {
    const clip = { durationMs: 2_000, hasAudio: true };
    const inputs = [
      { ...clip, sourcePath: "a.mp4", reducedVoicePath: "a.wv" },
      {
        ...clip,
        sourcePath: "b.jpg",
        hasAudio: false,
        isImage: true,
        photoSoundEnabled: true,
        photoSoundInputIndex: 3,
      },
      { ...clip, sourcePath: "c.mp4", reducedVoicePath: "c.wv" },
    ];
    const args = buildInputArguments(inputs, "shutter.mp3", []);
    const files = args.flatMap((value, index) => (value === "-i" ? [args[index + 1]] : []));
    expect(files).toEqual(["a.mp4", "b.jpg", "c.mp4", "shutter.mp3", "a.wv", "c.wv"]);
    const { filterGraph } = buildConcatFilterGraph(inputs, 0.3, "360P", [], 100, false, {
      ...DEFAULT_AUDIO_PROTECTION_OPTIONS,
      aiVoiceSeparation: true,
    });
    expect(filterGraph).toContain("[4:a:0]");
    expect(filterGraph).toContain("[5:a:0]");
    expect(filterGraph).not.toMatch(/\[[02]:a:0\]/);
    expect(filterGraph).not.toContain("sidechaincompress");
    expect(filterGraph).toContain("equalizer=f=2500");
  });
});

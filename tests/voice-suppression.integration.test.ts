import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  baseMasterKey,
  buildConcatFilterGraph,
  ConcatRenderService,
  pictureBaseRenderSignature,
  validateAudioProtectionOptions,
} from "../src/main/services/concat-render";
import { MediaProbe } from "../src/main/services/media-probe";
import { runProcess } from "../src/main/services/process-runner";
import { ProjectStore } from "../src/main/services/project-store";
import { SourceService } from "../src/main/services/source-service";
import { mainRenderSelections } from "../src/shared/editing-rules";
import {
  DEFAULT_AUDIO_PROTECTION_OPTIONS,
  type AudioProtectionOptions,
  type ConcatRenderRequest,
} from "../src/shared/domain";
import { requiresFfmpeg7 } from "./helpers/platform";
import { voiceSeparationWith } from "./helpers/voice-worker";

const RATE = 48_000;
const SECONDS = 4;
/** Only the ducking itself: the extra EQ would hide a detector that never reacts. */
const DUCKING_ONLY: AudioProtectionOptions = { ...DEFAULT_AUDIO_PROTECTION_OPTIONS, eqEnabled: false };
const SPEECH_BAND = "highpass=f=300,lowpass=f=3400";
const LOW_BAND = "lowpass=f=120,lowpass=f=120";

let root: string;
let speechPath: string;
let fileNumber = 0;

const db = (value: number) => 20 * Math.log10(value);
const amplitude = (decibels: number) => 10 ** (decibels / 20);
const rms = (samples: Float32Array) => {
  let sum = 0;
  for (const value of samples) sum += value * value;
  return db(Math.sqrt(sum / samples.length));
};
const peak = (samples: Float32Array) => {
  let highest = 0;
  for (const value of samples) highest = Math.max(highest, Math.abs(value));
  return highest;
};
/** Repeatable noise, so no threshold depends on chance. */
function noise(length: number, level: number): Float32Array {
  let state = 1;
  return Float32Array.from({ length }, () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return (state / 2 ** 31 - 1) * level;
  });
}
/** A close, clear voice: harmonics from 200 to 3400 Hz, louder and quieter four times a second like syllables. */
function speech(length: number, rate: number, levelDb: number, fall = 0): Float32Array {
  const samples = Float32Array.from({ length }, (_, index) => {
    const time = index / rate;
    let value = 0;
    for (let harmonic = 1; harmonic <= 17; harmonic += 1)
      value += Math.sin(2 * Math.PI * 200 * harmonic * time + harmonic * harmonic) / harmonic ** fall;
    return value * (0.6 - 0.4 * Math.cos(2 * Math.PI * 4 * time));
  });
  const gain = amplitude(levelDb - rms(samples));
  return samples.map((value) => value * gain);
}

async function writePcm(samples: Float32Array, rate = RATE, channels = 1): Promise<string> {
  const raw = path.join(root, `input-${(fileNumber += 1)}.f32`);
  const wav = raw.replace(/f32$/, "wav");
  await writeFile(raw, Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength));
  await runProcess("ffmpeg", [
    ...["-hide_banner", "-loglevel", "error", "-y", "-f", "f32le", "-ar", String(rate), "-ac", "1", "-i", raw],
    ...["-ac", String(channels), "-c:a", "pcm_f32le", wav],
  ]);
  return wav;
}

/** The left channel at 48 kHz, optionally through a measuring filter. */
async function readPcm(source: string, filter = "anull"): Promise<Float32Array> {
  const raw = path.join(root, `output-${(fileNumber += 1)}.f32`);
  await runProcess("ffmpeg", [
    ...["-hide_banner", "-loglevel", "error", "-y", "-i", source, "-map", "0:a:0"],
    ...["-af", `aresample=${RATE},aformat=channel_layouts=stereo,pan=mono|c0=c0,${filter}`, "-f", "f32le", raw],
  ]);
  const bytes = await readFile(raw);
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
}

async function suppress(source: string, options: Partial<AudioProtectionOptions>, seconds = SECONDS): Promise<string> {
  const plan = buildConcatFilterGraph(
    [{ sourcePath: source, durationMs: seconds * 1_000, hasAudio: true }],
    0.3,
    "360P",
    [],
    100,
    false,
    { ...DUCKING_ONLY, ...options },
    { streams: "AUDIO", skipFinalDynamics: true },
  );
  const script = path.join(root, `graph-${(fileNumber += 1)}.txt`);
  const output = script.replace(/txt$/, "wav");
  await writeFile(script, plan.filterGraph, "utf8");
  await runProcess("ffmpeg", [
    ...["-hide_banner", "-loglevel", "error", "-y", "-i", source, "-/filter_complex", script],
    ...["-map", `[${plan.audioOutputLabel}]`, "-c:a", "pcm_f32le", output],
  ]);
  return output;
}

const level = async (source: string, filter?: string) => rms(await readPcm(source, filter));

beforeAll(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), "voice-suppression-")));
  if (!requiresFfmpeg7) return;
  const voice = speech(SECONDS * RATE, RATE, -30);
  const floor = noise(voice.length, amplitude(-60));
  speechPath = await writePcm(
    voice.map((value, index) => value + floor[index] + amplitude(-30) * Math.sin((2 * Math.PI * 80 * index) / RATE)),
  );
}, 60_000);

afterAll(() => rm(root, { recursive: true, force: true }));

describe("voice suppression keys", () => {
  it("does not find a saved master whose sound came from the older filters", () => {
    const signature = "A".repeat(64);
    const key = baseMasterKey(signature, DEFAULT_AUDIO_PROTECTION_OPTIONS);
    expect(key).not.toBe(signature);
    expect(key).toMatch(/^[0-9A-F]{64}$/);
    expect(baseMasterKey(signature, { ...DEFAULT_AUDIO_PROTECTION_OPTIONS })).toBe(key);
    // The key of v0.92, whose sound could be early.
    expect(key).not.toBe("26E244A0F123F0136741D038F7BF0D938F1E4FC54EEEA9B62B009FB13D3306BB");
    // Without ducking v0.92 saved the master under the plain signature.
    const off = { ...DEFAULT_AUDIO_PROTECTION_OPTIONS, enabled: false };
    expect(baseMasterKey(signature, off)).toMatch(/^[0-9A-F]{64}$/);
    expect(baseMasterKey(signature, off)).not.toBe(signature);
    expect(baseMasterKey(signature, off)).not.toBe(key);
    expect(baseMasterKey(signature, { ...DEFAULT_AUDIO_PROTECTION_OPTIONS, autoDuckVoiceAndSuddenSounds: false })).toBe(
      baseMasterKey(signature, off),
    );
  });

  it("accepts the whole range in half steps and names it when a value is outside", () => {
    const options = { ...DEFAULT_AUDIO_PROTECTION_OPTIONS };
    for (const maxDuckingDb of [3, 4.5, 6, 12.5, 24])
      expect(validateAudioProtectionOptions({ ...options, maxDuckingDb }).maxDuckingDb).toBe(maxDuckingDb);
    for (const eqReductionDb of [0.5, 4, 12])
      expect(validateAudioProtectionOptions({ ...options, eqReductionDb }).eqReductionDb).toBe(eqReductionDb);
    expect(() => validateAudioProtectionOptions({ ...options, maxDuckingDb: 24.5 })).toThrow(/3–24 dB.*0\.5–12 dB/);
    expect(() => validateAudioProtectionOptions({ ...options, eqReductionDb: 12.5 })).toThrow(/0\.5–12 dB/);
  });

  it("ducks every clip with sound once, and never a stage file that was ducked before", () => {
    const inputs = [
      { sourcePath: "a.mp4", durationMs: 2_000, hasAudio: true },
      { sourcePath: "b.mp4", durationMs: 2_000, hasAudio: false },
      { sourcePath: "c.mp4", durationMs: 2_000, hasAudio: true },
    ];
    const count = (inputsAreNormalized: boolean) =>
      buildConcatFilterGraph(inputs, 0.3, "360P", [], 100, false, undefined, {
        inputsAreNormalized,
      }).filterGraph.split("sidechaincompress=").length - 1;
    expect(count(false)).toBe(2);
    expect(count(true)).toBe(0);
  });
});

describe.runIf(requiresFfmpeg7)("voice suppression sound", () => {
  it("lowers speech at the default setting, lowers it further at 18 dB and keeps low sound", async () => {
    const before = await level(speechPath, SPEECH_BAND);
    const lowBefore = await level(speechPath, LOW_BAND);
    const byDefault = await suppress(speechPath, {});
    const strong = await suppress(speechPath, { maxDuckingDb: 18 });
    const defaultDrop = before - (await level(byDefault, SPEECH_BAND));
    const strongDrop = before - (await level(strong, SPEECH_BAND));
    expect(defaultDrop).toBeGreaterThan(3);
    expect(defaultDrop).toBeLessThan(6.2);
    expect(strongDrop).toBeGreaterThan(defaultDrop + 2);
    expect(Math.abs((await level(byDefault, LOW_BAND)) - lowBefore)).toBeLessThan(1);
    expect(Math.abs((await level(strong, LOW_BAND)) - lowBefore)).toBeLessThan(1);
  }, 60_000);

  it("lowers the quiet, dull speech of real clips, not only a close and clear voice", async () => {
    // Overtones that fall like a real voice leave the 1-4 kHz detector far below the total level.
    const source = await writePcm(speech(SECONDS * RATE, RATE, -36, 1));
    const before = await level(source, SPEECH_BAND);
    const drop = async (preserveDistantCrowdAmbience: boolean) =>
      before - (await level(await suppress(source, { maxDuckingDb: 12, preserveDistantCrowdAmbience }), SPEECH_BAND));
    expect(await drop(true)).toBeGreaterThan(1);
    expect(await drop(false)).toBeGreaterThan(6);
  }, 60_000);

  it("keeps steady ambience nearly as it is when distant ambience is kept", async () => {
    const source = await writePcm(noise(SECONDS * RATE, amplitude(-34)));
    const before = await level(source, SPEECH_BAND);
    const drop = async (preserveDistantCrowdAmbience: boolean) =>
      before - (await level(await suppress(source, { preserveDistantCrowdAmbience }), SPEECH_BAND));
    const kept = await drop(true);
    expect(kept).toBeLessThan(1.5);
    expect(await drop(false)).toBeGreaterThan(kept + 1);
  }, 60_000);

  it("reacts to quieter speech when distant ambience is not kept", async () => {
    const quiet = await writePcm(speech(SECONDS * RATE, RATE, -50));
    const kept = await level(await suppress(quiet, { maxDuckingDb: 12 }), SPEECH_BAND);
    const lowered = await level(
      await suppress(quiet, { maxDuckingDb: 12, preserveDistantCrowdAmbience: false }),
      SPEECH_BAND,
    );
    expect(lowered).toBeLessThan(kept - 1);
  }, 60_000);

  it("leaves quiet sound as it is, at the same time, for mono, stereo and 44.1 kHz sources", async () => {
    for (const [rate, channels] of [
      [RATE, 1],
      [RATE, 2],
      [44_100, 1],
    ]) {
      const source = await writePcm(noise(SECONDS * rate, amplitude(-50)), rate, channels);
      const before = await readPcm(source);
      const after = await readPcm(await suppress(source, { maxDuckingDb: 24 }));
      expect(after.length).toBe(SECONDS * RATE);
      expect(Math.abs(rms(after) - rms(before))).toBeLessThan(0.2);
      // The two match best where they are; the crossover may move the top band by a few samples (under 0.1 ms).
      const match = (shift: number) => {
        let sum = 0;
        for (let index = RATE; index < 2 * RATE; index += 1) sum += before[index] * after[index + shift];
        return sum;
      };
      const shifts = Array.from({ length: 201 }, (_, index) => index - 100);
      expect(Math.abs(shifts.reduce((best, shift) => (match(shift) > match(best) ? shift : best)))).toBeLessThan(5);
    }
  }, 90_000);

  it("adds no click and no level overshoot at 24 dB when loud sound starts and stops", async () => {
    const samples = Float32Array.from({ length: SECONDS * RATE }, (_, index) => {
      const time = index / RATE;
      const edge = Math.min(time - 1, 3 - time) / 0.02;
      const envelope = edge <= 0 ? 0 : edge >= 1 ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * edge);
      return amplitude(-6) * envelope * Math.sin(2 * Math.PI * 1_000 * time);
    });
    const source = await writePcm(samples);
    const output = await suppress(source, { maxDuckingDb: 24, preserveSceneMatchedSounds: false });
    const after = await readPcm(output);
    expect(db(peak(after))).toBeLessThan(db(peak(samples)) + 0.5);
    expect(db(peak(after.subarray(2 * RATE, 2.5 * RATE)))).toBeLessThan(-20);
    // A click is wide-band: nothing may appear far above the 1 kHz tone.
    const clicks = "highpass=f=6000,highpass=f=6000,highpass=f=6000";
    expect(db(peak(await readPcm(output, clicks)))).toBeLessThan(-60);
  }, 60_000);
});

describe.runIf(requiresFfmpeg7)("AI-lowered sound", () => {
  it("lasts as long as the clip and stays in time when the sound starts late, pauses or ends early", async () => {
    const base = path.join(root, "ai");
    // Stands in for the model: all sound counts as voice.
    const service = await voiceSeparationWith(
      base,
      "exports.OfflineSourceSeparation = class { process(sound) { return { sampleRate: 44100, stems: [sound.samples] }; } };",
    );
    // Ten seconds of video with a beep at 8.0 s of the picture, or no beep at all.
    const make = async (name: string, start: number, end: number, filter = "anull", codec = "flac") => {
      const file = path.join(base, name);
      const beep = `0.5*sin(2*PI*1000*t)*between(t\\,${8 - start}\\,${8.2 - start})`;
      await runProcess("ffmpeg", [
        ...["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=gray:s=160x90:r=30:d=10"],
        ...["-itsoffset", String(start), "-f", "lavfi", "-i", `aevalsrc=${beep}:s=48000:d=${end - start}`],
        ...[
          "-map",
          "0:v",
          "-map",
          "1:a",
          "-c:v",
          "libx264",
          "-preset",
          "ultrafast",
          "-af",
          filter,
          "-c:a",
          codec,
          file,
        ],
      ]);
      return file;
    };
    const cases: Array<[string, string, number | undefined]> = [
      ["whole", await make("whole.mkv", 0, 10), 8],
      ["late", await make("late.mkv", 6, 10), 8],
      ["paused", await make("paused.mkv", 0, 10, "aselect='not(between(t,3,5))'"), 8],
      ["late-ts", await make("late.mts", 6, 10, "anull", "ac3"), 8],
      ["late-ps", await make("late.mpg", 6, 10, "anull", "mp2"), 8],
      ["early", await make("early.mkv", 0, 4), undefined],
    ];
    for (const [name, sourcePath, beepAt] of cases)
      for (const [startMs, durationMs] of [
        [0, 10_000],
        [6_000, 3_000],
        [4_500, 1_000],
      ]) {
        const output = path.join(base, `${name}-${startMs}.wv`);
        await service.reduce({ sourcePath, startMs, durationMs }, 6, output);
        const samples = await readPcm(output);
        const label = `${name} from ${startMs} ms`;
        expect(Math.abs(samples.length - (durationMs / 1000) * RATE), label).toBeLessThan(RATE / 100);
        const first = samples.findIndex((value) => Math.abs(value) > 0.1);
        const expected = beepAt === undefined ? -1 : beepAt * 1000 - startMs;
        if (expected < 0 || expected >= durationMs) expect(first, label).toBe(-1);
        else expect(Math.abs((first / RATE) * 1000 - expected), label).toBeLessThan(30);
      }
  }, 90_000);
});

describe.runIf(requiresFfmpeg7)("voice suppression in finished videos", () => {
  it("is applied once by every way of rendering, and old sound is not reused", async () => {
    const clips: string[] = [];
    for (let index = 0; index < 4; index += 1) {
      const clip = path.join(root, `clip-${index}.mp4`);
      await runProcess("ffmpeg", [
        ...["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi"],
        ...["-i", `color=c=gray:s=320x180:r=30000/1001:d=${1.5 + index / 10}`, "-i", speechPath],
        ...["-map", "0:v", "-map", "1:a", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"],
        ...["-c:a", "aac", "-b:a", "256k", "-shortest", clip],
      ]);
      clips.push(clip);
    }
    const store = new ProjectStore(path.join(root, "app-data"));
    await store.initialize();
    const sources = new SourceService(store, new MediaProbe());
    await sources.importSelected(clips);
    await Promise.all(store.getProject().sources.map((asset) => sources.ensureMetadata(asset.id)));
    const selections = mainRenderSelections(store.getProject());
    const base: ConcatRenderRequest = {
      outputToken: "voice",
      orderedAssetIds: selections.map((clip) => clip.assetId),
      clipSelections: selections,
      transitionSeconds: 0.3,
      resolution: "360P",
      videoCodec: "H264",
      purpose: "CONCAT",
      includeWatermark: false,
      includeBgm: false,
      renderTemporaryFolder: path.join(root, "temp"),
      runtimePolicy: {
        mode: "NORMAL",
        maxVisualInputsPerStage: 3,
        initialParallelJobs: 1,
        maximumParallelJobs: 1,
        filterComplexThreads: 1,
        encoderThreads: 2,
        systemSafetyReserveBytes: 1024 ** 3,
        renderRamBudgetBytes: 1024 ** 3,
        pauseNewStageBelowAvailableBytes: 1024 ** 2,
      },
    };
    const voice: AudioProtectionOptions = { ...DUCKING_ONLY, maxDuckingDb: 12 };
    const separated: string[] = [];
    // Stands in for the model: everything in the clip counts as voice, so the drop is exactly the chosen one.
    const separation = {
      assertReady: async () => undefined,
      reduce: async (
        clip: { sourcePath: string; startMs: number; durationMs: number },
        reductionDb: number,
        outputPath: string,
      ) => {
        separated.push(outputPath);
        await runProcess("ffmpeg", [
          ...["-hide_banner", "-loglevel", "error", "-ss", String(clip.startMs / 1000)],
          ...["-t", String(clip.durationMs / 1000), "-i", clip.sourcePath, "-vn", "-af", `volume=-${reductionDb}dB`],
          ...["-c:a", "wavpack", outputPath],
        ]);
      },
    };
    const render = async (request: Partial<ConcatRenderRequest>, protection = voice) => {
      const output = path.join(root, `video-${(fileNumber += 1)}.mp4`);
      const none = undefined;
      const service = new ConcatRenderService(
        ...[store, sources, none, none, none, none, none, none, none, none, none, separation],
      );
      const result = await service.render({ ...base, ...request, audioProtection: protection }, output);
      return { result, speech: await level(output, SPEECH_BAND) };
    };
    const one = { orderedAssetIds: base.orderedAssetIds.slice(0, 1), clipSelections: selections.slice(0, 1) };
    const single = { ...one, purpose: "CLIP" as const, resolution: "4K" as const };
    const oneCommand = { runtimePolicy: { ...base.runtimePolicy!, maxVisualInputsPerStage: 8 } };
    const off = { ...voice, enabled: false };
    const plainFilm = (await render(oneCommand, off)).speech;
    const plainClip = (await render(single, off)).speech;
    const ways: Array<[string, Partial<ConcatRenderRequest>, number]> = [
      ["one clip", single, plainClip],
      [
        "Shorts",
        { ...one, purpose: "SHORTS", shortsSource: "MAIN", shortsPortrait: true, shortsMaxDurationSec: 60 },
        plainClip,
      ],
      ["segments of one pass", { segmentedSinglePass: true }, plainFilm],
      ["staged levels", { segmentedSinglePass: false }, plainFilm],
      ["one command", oneCommand, plainFilm],
    ];
    const recordPath = path.join(store.getRenderStateRoot(), `${store.getProject().id}.video-base-master.json`);
    // The ways may share one finished picture, so without this only the first would really render.
    const renderAgain = async (...args: Parameters<typeof render>) => {
      await rm(recordPath, { force: true });
      const done = await render(...args);
      expect(done.result.videoBaseMasterReused).not.toBe(true);
      return done;
    };
    const drops: Record<string, number> = {};
    for (const [name, request, plain] of ways) {
      const lowered = await renderAgain(request);
      expect(lowered.result, name).toMatchObject({ audioProtectionApplied: true });
      drops[name] = plain - lowered.speech;
      expect(lowered.result.singlePassSegmentCount !== undefined, name).toBe(name === "segments of one pass");
      expect(lowered.result.segmentedRender, name).toBe(name === "segments of one pass" || name === "staged levels");
    }
    // Never skipped, and never twice: that would lower it by about double.
    for (const [name] of ways) {
      expect(drops[name], JSON.stringify(drops)).toBeGreaterThan(3);
      expect(Math.abs(drops[name] - drops["one command"]), JSON.stringify(drops)).toBeLessThan(1.5);
    }

    for (const [name, request, plain] of ways) {
      separated.length = 0;
      const lowered = await renderAgain(request, { ...voice, aiVoiceSeparation: true });
      expect(separated, name).toHaveLength((request.orderedAssetIds ?? base.orderedAssetIds).length);
      expect(lowered.result.aiVoiceApplied, name).toBe(true);
      expect(separated.filter(existsSync), name).toEqual([]);
      expect(Math.abs(plain - lowered.speech - 12), name).toBeLessThan(0.6);
    }

    // The other sound was rendered last, so the filter version has to be made again first.
    await render(oneCommand);
    const request = { ...base, ...oneCommand };
    expect((await render(request)).result.videoBaseMasterReused).toBe(true);
    // Older versions saved the master under the plain picture signature.
    const project = store.getProject();
    const record = JSON.parse(await readFile(recordPath, "utf8"));
    record.pictureBaseSignature = pictureBaseRenderSignature(project, { ...request, audioProtection: voice });
    await writeFile(recordPath, JSON.stringify(record), "utf8");
    expect((await render(request)).result.videoBaseMasterReused).toBe(false);
  }, 360_000);
});

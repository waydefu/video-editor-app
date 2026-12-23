import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AiStoryAnalysisService } from "../src/main/services/ai-story-analysis";
import { AudioPreviewService } from "../src/main/services/audio-preview";
import { ConcatRenderService } from "../src/main/services/concat-render";
import { MediaProbe } from "../src/main/services/media-probe";
import { runProcess } from "../src/main/services/process-runner";
import { ProjectStore } from "../src/main/services/project-store";
import { ClipSilenceDetector } from "../src/main/services/silence-detection";
import { SourceService } from "../src/main/services/source-service";
import { mainRenderSelections } from "../src/shared/editing-rules";
import {
  DEFAULT_AUDIO_PROCESSING_OPTIONS,
  DEFAULT_AUDIO_PROTECTION_OPTIONS,
  type ConcatRenderRequest,
  type RenderClipSelection,
  type SourceAsset,
} from "../src/shared/domain";
import { pictureReadArguments, soundOnClipTime } from "../src/main/services/source-sound";
import { requiresFfmpeg7 } from "./helpers/platform";

const RATE = 48_000;
const FRAME_SECONDS = 1001 / 30_000;
/** Every source shows a flash and plays a beep at this time of its own film. */
const EVENT_SECONDS = 3;
const LENGTH_SECONDS = 4.5;
const LATE_SECONDS = 1.5;
const TRANSITION_SECONDS = 0.3;
const TOLERANCE_MS = 45;
const quiet = ["-hide_banner", "-loglevel", "error", "-y"];

let root: string;
let store: ProjectStore;
let sources: SourceService;
let fileNumber = 0;

interface Fixture {
  soundStart?: number;
  pictureStart?: number;
  soundFilter?: string;
  codecs?: string[];
  cutUntilMs?: number;
}
const TS = ["-c:v", "libx264", "-preset", "ultrafast", "-c:a", "ac3"];
/** The sound is late, paused or early; `cutUntilMs` moves the IN point before or behind the start of the sound. */
const FIXTURES: Record<string, Fixture> = {
  "sync.mp4": {},
  "late.mp4": { soundStart: LATE_SECONDS },
  "late-in-before.mkv": { soundStart: LATE_SECONDS, cutUntilMs: 1_000 },
  "late-in-after.mp4": { soundStart: LATE_SECONDS, cutUntilMs: 2_000 },
  "late.mts": { soundStart: LATE_SECONDS, codecs: TS },
  "late-in-before.m2ts": { soundStart: LATE_SECONDS, codecs: TS, cutUntilMs: 1_000 },
  "late.mpg": { soundStart: LATE_SECONDS, codecs: ["-c:v", "mpeg2video", "-c:a", "mp2"] },
  "picture-late.mp4": { pictureStart: 1 },
  "picture-late.mts": { pictureStart: 1, codecs: TS },
  "paused.mkv": { soundFilter: "aselect='not(between(t,1,2))'" },
};

async function makeSource(name: string, fixture: Fixture): Promise<string> {
  const file = path.join(root, name);
  const { soundStart = 0, pictureStart = 0 } = fixture;
  const flash = EVENT_SECONDS - pictureStart;
  const beep = EVENT_SECONDS - soundStart;
  const picture = `color=c=black:s=160x90:r=30000/1001:d=${LENGTH_SECONDS - pictureStart},drawbox=c=white:t=fill:enable='between(t,${flash - 0.001},${flash + 0.2})'`;
  const sound = `aevalsrc=0.5*sin(2*PI*1000*t)*between(t\\,${beep}\\,${beep + 0.2}):s=${RATE}:c=stereo:d=${LENGTH_SECONDS - soundStart}`;
  await runProcess("ffmpeg", [
    ...[...quiet, "-itsoffset", String(pictureStart), "-f", "lavfi", "-i", picture],
    ...["-itsoffset", String(soundStart), "-f", "lavfi", "-i", sound, "-map", "0:v", "-map", "1:a"],
    ...["-af", fixture.soundFilter ?? "anull", "-pix_fmt", "yuv420p", "-g", "15"],
    ...(fixture.codecs ?? ["-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac"]),
    file,
  ]);
  return file;
}

async function rawOutput(source: string, args: string[]): Promise<Buffer> {
  const raw = path.join(root, `raw-${(fileNumber += 1)}`);
  await runProcess("ffmpeg", [...quiet, "-i", source, ...args, raw]);
  return readFile(raw);
}

/** Start of every beep, in seconds of the file's own time. */
async function beeps(source: string): Promise<number[]> {
  const filter = `aresample=${RATE}:async=1:first_pts=0,pan=mono|c0=c0`;
  const bytes = await rawOutput(source, ["-map", "0:a:0", "-af", filter, "-f", "f32le"]);
  const samples = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const starts: number[] = [];
  let last = -RATE;
  samples.forEach((value, index) => {
    if (Math.abs(value) < 0.02) return;
    if (index - last > RATE / 10) starts.push(index / RATE);
    last = index;
  });
  return starts;
}

/** Start of every flash, in seconds of the file's own time. */
async function flashes(source: string): Promise<number[]> {
  const filter = "fps=30000/1001:start_time=0,scale=16:9,format=gray";
  const pixels = await rawOutput(source, ["-map", "0:v:0", "-vf", filter, "-f", "rawvideo"]);
  const starts: number[] = [];
  let bright = false;
  for (let frame = 0; frame < pixels.length / 144; frame += 1) {
    const now = pixels[frame * 144 + 70] > 120;
    if (now && !bright) starts.push(frame * FRAME_SECONDS);
    bright = now;
  }
  return starts;
}

const asset = (name: string): SourceAsset => store.getProject().sources.find((item) => item.fileName === name)!;

/** Where the event of every clip belongs on the output timeline. */
function eventTimes(clips: RenderClipSelection[]): number[] {
  let start = 0;
  return clips.map((clip) => {
    const time = start + EVENT_SECONDS - clip.inMs / 1000;
    start += (clip.outMs - clip.inMs) / 1000 - TRANSITION_SECONDS;
    return time;
  });
}

async function expectInTime(output: string, clips: RenderClipSelection[], label: string): Promise<void> {
  const names = clips.map((clip) => store.getProject().sources.find((item) => item.id === clip.assetId)!.fileName);
  const [flash, beep] = [await flashes(output), await beeps(output)];
  const report = `${label}: ${JSON.stringify({ names, wanted: eventTimes(clips), flash, beep })}`;
  expect(flash, report).toHaveLength(clips.length);
  expect(beep, report).toHaveLength(clips.length);
  eventTimes(clips).forEach((wanted, index) => {
    expect(Math.abs(beep[index] - flash[index]) * 1000, report).toBeLessThan(TOLERANCE_MS);
    expect(Math.abs(flash[index] - wanted) * 1000, report).toBeLessThan(80);
  });
}

function request(clips: RenderClipSelection[]): ConcatRenderRequest {
  return {
    outputToken: "sound-timing",
    orderedAssetIds: clips.map((clip) => clip.assetId),
    clipSelections: clips,
    transitionSeconds: TRANSITION_SECONDS,
    resolution: "360P",
    videoCodec: "H264",
    purpose: "CONCAT",
    includeWatermark: false,
    includeBgm: false,
    audioProtection: DEFAULT_AUDIO_PROTECTION_OPTIONS,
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
}

/** Stands in for the voice model: gives back the clip's own sound, on the clip's time. */
const separation = {
  assertReady: async () => undefined,
  reduce: async (
    clip: { sourcePath: string; startMs: number; durationMs: number },
    _reductionDb: number,
    outputPath: string,
  ) => {
    await runProcess("ffmpeg", [
      ...[...quiet, "-ss", String(clip.startMs / 1000), "-t", String(clip.durationMs / 1000), "-i", clip.sourcePath],
      ...["-map", "0:a:0", "-af", soundOnClipTime(), "-c:a", "wavpack", outputPath],
      ...pictureReadArguments(clip.sourcePath),
    ]);
  },
};

async function render(options: ConcatRenderRequest) {
  // The ways of rendering share one saved master, so without this only the first would really render.
  await rm(path.join(store.getRenderStateRoot(), `${store.getProject().id}.video-base-master.json`), { force: true });
  const output = path.join(root, `video-${(fileNumber += 1)}.mp4`);
  const none = undefined;
  const service = new ConcatRenderService(
    ...[store, sources, none, none, none, none, none, none, none, none, none, separation],
  );
  const result = await service.render(options, output);
  expect(result.videoBaseMasterReused).not.toBe(true);
  return { output, result };
}

beforeAll(async () => {
  if (!requiresFfmpeg7) return;
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), "sound-timing-")));
  const files: string[] = [];
  for (const [name, fixture] of Object.entries(FIXTURES)) files.push(await makeSource(name, fixture));
  store = new ProjectStore(path.join(root, "app-data"));
  await store.initialize();
  sources = new SourceService(store, new MediaProbe());
  await sources.importSelected(files);
  for (const item of store.getProject().sources) await sources.ensureMetadata(item.id);
  for (const [name, { cutUntilMs }] of Object.entries(FIXTURES))
    if (cutUntilMs)
      await store.setMainExclusionRanges(asset(name).id, [{ id: `cut-${name}`, startMs: 0, endMs: cutUntilMs }]);
}, 120_000);

afterAll(async () => {
  if (root) await rm(root, { recursive: true, force: true });
});

describe.runIf(requiresFfmpeg7)("sound that starts late or pauses", () => {
  it("stays with its picture in every way of rendering", async () => {
    const clips = mainRenderSelections(store.getProject());
    expect(clips).toHaveLength(Object.keys(FIXTURES).length);
    const film = request(clips);
    const ways: Array<[string, Partial<ConcatRenderRequest>]> = [
      ["one command", { runtimePolicy: { ...film.runtimePolicy!, maxVisualInputsPerStage: 12 } }],
      ["staged levels", { segmentedSinglePass: false }],
      ["segments of one pass", { segmentedSinglePass: true }],
    ];
    for (const [name, change] of ways) {
      const { output, result } = await render({ ...film, ...change });
      expect(result.singlePassSegmentCount !== undefined, name).toBe(name === "segments of one pass");
      expect(result.segmentedRender, name).toBe(name !== "one command");
      await expectInTime(output, clips, name);
    }
    for (const name of ["late.mp4", "late.mts", "late.mpg", "picture-late.mp4", "picture-late.mts", "paused.mkv"]) {
      const clip = clips.filter((item) => item.assetId === asset(name).id);
      const { output } = await render({
        ...request(clip),
        purpose: "SHORTS",
        shortsSource: "MAIN",
        shortsPortrait: true,
        shortsMaxDurationSec: 60,
      });
      await expectInTime(output, clip, `Shorts ${name}`);
    }
  }, 600_000);

  it("stays with its picture when the sound comes from the AI voice files", async () => {
    const clips = mainRenderSelections(store.getProject());
    const film = request(clips);
    const { output, result } = await render({
      ...film,
      audioProtection: { ...DEFAULT_AUDIO_PROTECTION_OPTIONS, aiVoiceSeparation: true },
      runtimePolicy: { ...film.runtimePolicy!, maxVisualInputsPerStage: 12 },
    });
    expect(result.aiVoiceApplied).toBe(true);
    await expectInTime(output, clips, "AI voice files");
  }, 180_000);

  it("stays with its picture when native multichannel sound is copied", async () => {
    const file = await makeSource("surround.mts", {
      soundStart: LATE_SECONDS,
      soundFilter: "pan=5.1(side)|FL=c0|FR=c1|FC=c0|LFE=c0|SL=c0|SR=c1",
      codecs: TS,
    });
    await sources.importSelected([file]);
    const source = await sources.ensureMetadata(asset("surround.mts").id);
    const clip = { assetId: source.id, inMs: 1_000, outMs: 4_000 };
    const { output } = await render({
      ...request([clip]),
      purpose: "CLIP",
      resolution: "4K",
      audioProcessing: { ...DEFAULT_AUDIO_PROCESSING_OPTIONS, mode: "PRESERVE_MULTICHANNEL" },
    });
    expect((await new MediaProbe().probe(output)).audioChannels).toBe(6);
    await expectInTime(output, [clip], "copied sound");
  }, 300_000);

  it("is read at the right time for subtitles, silence checks and sound previews", async () => {
    const story = new AiStoryAnalysisService(path.join(root, "story"), store, sources, undefined as never);
    await story.initialize();
    const extract = (item: SourceAsset, startMs: number, durationMs: number) =>
      (story as unknown as { extractAudio(...args: unknown[]): Promise<string> }).extractAudio(
        item,
        startMs,
        durationMs,
      );
    const silence = new ClipSilenceDetector();
    const preview = new AudioPreviewService(path.join(root, "preview"), store);
    await preview.initialize();
    for (const name of ["late.mp4", "late-in-before.mkv", "late.mts", "late.mpg", "paused.mkv"]) {
      const item = asset(name);
      for (const startMs of [0, 1_000, 2_000]) {
        const [beep] = await beeps(await extract(item, startMs, 3_400));
        expect(Math.abs(beep - (EVENT_SECONDS - startMs / 1000)) * 1000, `${name} from ${startMs}`).toBeLessThan(80);
      }
      expect(await silence.isSilent(item, 0, 2_500), name).toBe(true);
      expect(await silence.isSilent(item, 2_500, 1_000), name).toBe(false);
      for (const mode of ["ORIGINAL_STEREO", "ENHANCED_STEREO", "VIRTUAL_SURROUND_5_1"] as const) {
        const { cacheKey } = await preview.create({
          assetId: item.id,
          startMs: 500,
          durationMs: 3_500,
          options: { ...DEFAULT_AUDIO_PROCESSING_OPTIONS, mode },
        });
        const [beep] = await beeps(await preview.resolveExisting(cacheKey));
        expect(Math.abs(beep - 2.5) * 1000, `${name} ${mode}`).toBeLessThan(80);
      }
    }
    // A part that lies wholly before the sound is silent, not an unreadable file.
    expect(await silence.isSilent(asset("late.mp4"), 0, 1_000)).toBe(true);
    const early = await extract(asset("late.mp4"), 0, 1_000);
    expect(await beeps(early)).toEqual([]);
    expect((await new MediaProbe().probe(early)).durationMs).toBeGreaterThan(900);
  }, 180_000);
});

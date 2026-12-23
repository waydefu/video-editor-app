import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildConcatFilterGraph,
  buildInputArguments,
  ConcatRenderService,
  pictureBaseRenderSignature,
  type ConcatInput,
} from "../src/main/services/concat-render";
import { MediaProbe } from "../src/main/services/media-probe";
import { runProcess } from "../src/main/services/process-runner";
import { ProjectStore } from "../src/main/services/project-store";
import { SourceService } from "../src/main/services/source-service";
import type { ConcatRenderRequest, IntroSuggestion, ShortsFraming } from "../src/shared/domain";
import { DEFAULT_SHORTS_FRAMING } from "../src/shared/shorts-framing";

const ffmpeg = (...args: string[]) => runProcess("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args]);
const COLORS = { red: 0xff0000, green: 0x00ff00, blue: 0x0000ff, cyan: 0x00ffff, magenta: 0xff00ff, yellow: 0xffff00 };
type ColorName = keyof typeof COLORS;

/** A still made of coloured cells, so a frame's position and size can be read back from its pixels. */
const grid = (width: number, height: number, rows: ColorName[][]) =>
  [
    `color=c=black:s=${width}x${height}:r=30000/1001`,
    ...rows.flatMap((row, y) =>
      row.map((name, x) => {
        const cell = [x * (width / row.length), y * (height / rows.length), width / row.length, height / rows.length];
        return `drawbox=${cell.join(":")}:color=0x${COLORS[name].toString(16).padStart(6, "0")}:t=fill`;
      }),
    ),
  ].join(",");

const LANDSCAPE: ColorName[][] = [
  ["red", "green", "blue"],
  ["cyan", "magenta", "yellow"],
];
const PORTRAIT: ColorName[][] = [
  ["red", "green"],
  ["cyan", "magenta"],
  ["blue", "yellow"],
];

let root = "";
let landscape = "";
let rotated = "";
let photo = "";

/** The colour names in the middle of the four quarters of the first frame at `atSeconds`. */
async function quarters(file: string, width: number, height: number, atSeconds = 0): Promise<string[]> {
  const raw = path.join(root, "frame.rgb");
  await ffmpeg(
    ...(atSeconds ? ["-ss", String(atSeconds)] : []),
    ...["-i", file, "-vf", `scale=${width}:${height}`, "-frames:v", "1"],
    ...["-f", "rawvideo", "-pix_fmt", "rgb24", raw],
  );
  const pixels = await readFile(raw);
  expect(pixels).toHaveLength(width * height * 3);
  return [
    [0.25, 0.25],
    [0.75, 0.25],
    [0.25, 0.75],
    [0.75, 0.75],
  ].map(([x, y]) => colorAt(pixels, width, Math.round(x * width), Math.round(y * height)));
}

function colorAt(pixels: Buffer, width: number, x: number, y: number): string {
  const channels = [...pixels.subarray((y * width + x) * 3, (y * width + x) * 3 + 3)];
  const match = Object.entries(COLORS).find(([, value]) =>
    channels.every((channel, index) => Math.abs(channel - ((value >> (16 - 8 * index)) & 255)) < 60),
  );
  return match?.[0] ?? channels.join(",");
}

/** Marks a JPEG as "turn 90° clockwise to view", the way phones store upright photos. */
async function tagSidewaysPhoto(file: string): Promise<void> {
  const jpeg = await readFile(file);
  const segment = "ffe1 0022 457869660000 49492a0008000000 0100 1201 0300 01000000 06000000 00000000";
  const exif = Buffer.from(segment.replaceAll(" ", ""), "hex");
  expect(exif.readUInt16BE(2)).toBe(exif.length - 2);
  await writeFile(file, Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)]));
}

beforeAll(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), "shorts-framing-")));
  landscape = path.join(root, "landscape.mp4");
  rotated = path.join(root, "rotated.mp4");
  photo = path.join(root, "photo.jpg");
  const video = ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"];
  await ffmpeg("-f", "lavfi", "-i", grid(1280, 720, LANDSCAPE), "-t", "4", ...video, landscape);
  const base = path.join(root, "rotated-base.mp4");
  await ffmpeg("-f", "lavfi", "-i", `${grid(720, 1280, PORTRAIT)},transpose=clock`, "-t", "4", ...video, base);
  await ffmpeg("-display_rotation:v:0", "90", "-i", base, "-c", "copy", rotated);
  await ffmpeg("-f", "lavfi", "-i", `${grid(720, 1280, PORTRAIT)},transpose=cclock`, "-frames:v", "1", photo);
  await tagSidewaysPhoto(photo);
}, 60_000);

afterAll(async () => {
  if (root) await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

// Half the largest frame, centred where four cells meet: each quarter of the output shows one of them.
const onLandscape: ShortsFraming = { mode: "CROP", centerXPercent: 33.33, centerYPercent: 50, sizePercent: 50 };
const onPortrait: ShortsFraming = { mode: "CROP", centerXPercent: 50, centerYPercent: 33.33, sizePercent: 50 };
const clip = (patch: Partial<ConcatInput>): ConcatInput => ({
  sourcePath: landscape,
  durationMs: 2_000,
  hasAudio: false,
  ...patch,
});
const graph = (inputs: ConcatInput[], portrait = true, options = {}) =>
  buildConcatFilterGraph(inputs, 0.3, "1080P", [], 100, portrait, undefined, options).filterGraph;

describe("Shorts frame in the filter graph", () => {
  it("cuts the frame instead of drawing the blurred background, after turning and before the local zoom", () => {
    const zoomSegments = [
      { id: "z", startMs: 0, endMs: 1_500, centerXPercent: 50, centerYPercent: 50, zoomPercent: 200 },
    ];
    const result = graph([clip({ shortsFraming: onLandscape, orientationRotationDegrees: 90, zoomSegments })]);
    expect(result).not.toContain("boxblur");
    const order = ["transpose=cclock", "crop=w=", "scale=1080:1920", "zoompan"].map((part) => result.indexOf(part));
    expect(order.every((position) => position >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((left, right) => left - right));
  });

  it("leaves the default look, landscape films and finished stages untouched", () => {
    const plain = graph([clip({})]);
    expect(plain).toContain("boxblur");
    expect(graph([clip({ shortsFraming: { ...onLandscape, mode: "FIT_BLUR" } })])).toBe(plain);
    expect(graph([clip({ shortsFraming: onLandscape })], false)).toBe(graph([clip({})], false));
    expect(graph([clip({ shortsFraming: onLandscape })], true, { inputsAreNormalized: true })).not.toContain("crop=");
  });

  it("keeps the frame grid of single-pass segments", () => {
    const options = { streams: "VIDEO", fpsStartTimeZero: true };
    expect(graph([clip({ shortsFraming: onLandscape })], true, options)).toContain(
      "fps=30000/1001:start_time=0,crop=w=",
    );
  });
});

describe("Shorts frame in real pictures", () => {
  it("shows the same part of the picture as the editor for landscape, rotated and EXIF-turned sources", async () => {
    const cases: Array<[string, ConcatInput]> = [
      ["landscape", clip({ shortsFraming: onLandscape })],
      [
        "rotated",
        clip({
          sourcePath: rotated,
          isPortrait: true,
          orientationRotationDegrees: 90,
          shortsFraming: onPortrait,
        }),
      ],
      ["photo", clip({ sourcePath: photo, isImage: true, isPortrait: true, shortsFraming: onPortrait })],
    ];
    // What a player shows for the turned files, so the expected colours do not depend on this app's own turning.
    for (const file of [rotated, photo])
      expect(await quarters(file, 720, 1280), file).toEqual(["red", "green", "blue", "yellow"]);
    for (const [name, input] of cases) {
      const plan = buildConcatFilterGraph([input], 0.3, "1080P", [], 100, true, undefined, { streams: "VIDEO" });
      // A film, as the app writes: FFmpeg 9.1 labels a PNG as still to be turned, although the graph turned it.
      const output = path.join(root, `shown-${name}.mp4`);
      await ffmpeg(
        ...buildInputArguments([input], undefined, []),
        ...["-filter_complex", plan.filterGraph, "-map", `[${plan.videoOutputLabel}]`],
        ...["-frames:v", "1", "-c:v", "libx264", "-pix_fmt", "yuv420p", output],
      );
      expect(await quarters(output, 1080, 1920), name).toEqual(["red", "green", "cyan", "magenta"]);
    }
  }, 60_000);
});

describe("Shorts output", () => {
  it("renders the saved v0.91 frame in one command, in stages and in segments, without a length limit", async () => {
    const store = new ProjectStore(path.join(root, "app-data"));
    await store.initialize();
    const sources = new SourceService(store, new MediaProbe());
    await sources.importSelected([landscape, rotated, photo]);
    await Promise.all(store.getProject().sources.map((asset) => sources.ensureMetadata(asset.id)));
    const segments = [landscape, rotated, photo, landscape].map((file, index): IntroSuggestion => {
      const asset = store.getProject().sources.find((item) => item.sourcePath === file)!;
      return {
        id: `intro-${index}`,
        assetId: asset.id,
        fileName: asset.fileName,
        inMs: 0,
        outMs: 3_000,
        score: 0,
        reasons: [],
      };
    });
    const project = await store.setIntroSegments(segments);
    const framing: ShortsFraming = { mode: "CROP", centerXPercent: 50, centerYPercent: 25, sizePercent: 25 };
    const request = (): ConcatRenderRequest => ({
      outputToken: "shorts",
      orderedAssetIds: project.introSegments.map((item) => item.assetId),
      clipSelections: project.introSegments.map((item) => ({
        assetId: item.assetId,
        inMs: item.inMs,
        outMs: item.outMs,
        introSegmentId: item.id,
      })),
      transitionSeconds: 0.3,
      resolution: "360P",
      videoCodec: "H264",
      purpose: "SHORTS",
      shortsSource: "INTRO",
      shortsPortrait: true,
      shortsFraming: framing,
      includeWatermark: false,
      includeBgm: false,
      renderTemporaryFolder: path.join(root, "temp"),
      runtimePolicy: {
        mode: "NORMAL",
        maxVisualInputsPerStage: 2,
        initialParallelJobs: 1,
        maximumParallelJobs: 1,
        filterComplexThreads: 1,
        encoderThreads: 2,
        systemSafetyReserveBytes: 1024 ** 3,
        renderRamBudgetBytes: 1024 ** 3,
        pauseNewStageBelowAvailableBytes: 1024 ** 2,
      },
    });
    const wide = { runtimePolicy: { ...request().runtimePolicy!, maxVisualInputsPerStage: 8 } };
    const ways: Array<[string, Partial<ConcatRenderRequest>]> = [
      ["one command", wide],
      ["stages", { segmentedSinglePass: false }],
      ["segments", { segmentedSinglePass: true }],
    ];
    const recordPath = path.join(store.getRenderStateRoot(), `${project.id}.video-base-master.json`);
    for (const [name, change] of ways) {
      await rm(recordPath, { force: true });
      const output = path.join(root, `shorts-${name}.mp4`);
      const result = await new ConcatRenderService(store, sources).render({ ...request(), ...change }, output);
      expect(result.purpose).toBe("SHORTS");
      // Landscape: 101×180 around (640, 180) is all green. Portrait: 180×320 around (360, 320) is red | green.
      expect(await quarters(output, 360, 640, 1), name).toEqual(["green", "green", "green", "green"]);
      for (const at of [4, 6.7])
        expect(await quarters(output, 360, 640, at), `${name} at ${at}`).toEqual(["red", "green", "red", "green"]);
      expect(await quarters(output, 360, 640, 9.5), name).toEqual(["green", "green", "green", "green"]);
    }

    await rm(recordPath, { force: true });
    const blurred = path.join(root, "shorts-blur.mp4");
    const plain = { ...request(), ...wide, shortsFraming: { ...framing, mode: "FIT_BLUR" as const } };
    await new ConcatRenderService(store, sources).render(plain, blurred);
    expect(plain).not.toHaveProperty("shortsFraming");
    expect(await quarters(blurred, 360, 640, 1)).not.toEqual(["green", "green", "green", "green"]);
  }, 240_000);

  it("keeps the finished main film when only the Shorts frame changes", () => {
    const project = {
      id: "project",
      sources: [],
      mediaInsertions: [],
      introSegments: [],
      bgmTracks: [],
    } as unknown as Parameters<typeof pictureBaseRenderSignature>[0];
    const film = { orderedAssetIds: [], transitionSeconds: 0.3, resolution: "1080P" } as unknown as ConcatRenderRequest;
    const moved = { ...project, shortsFraming: onLandscape };
    expect(pictureBaseRenderSignature(moved, film)).toBe(pictureBaseRenderSignature(project, film));
    expect(pictureBaseRenderSignature(project, { ...film, shortsFraming: onLandscape })).not.toBe(
      pictureBaseRenderSignature(project, film),
    );
  });
});

describe("Shorts frame in the project file", () => {
  it("reads a v0.91 project, keeps the frame through edits and reports a change", async () => {
    const dataRoot = path.join(root, "saved");
    const manifest = path.join(dataRoot, "projects", "default", "project.source-manifest.json");
    const store = new ProjectStore(dataRoot);
    expect(await store.initialize()).not.toHaveProperty("shortsFraming.mode");
    const saved = JSON.parse(await readFile(manifest, "utf8")) as Record<string, unknown>;
    expect(saved).not.toHaveProperty("shortsFraming");

    const from91 = { mode: "CROP", centerXPercent: 41.123456, centerYPercent: 60, sizePercent: 73.5 };
    await writeFile(manifest, JSON.stringify({ ...saved, shortsFraming: from91 }));
    const reopened = new ProjectStore(dataRoot);
    expect((await reopened.initialize()).shortsFraming).toEqual({ ...from91, centerXPercent: 41.12 });
    await reopened.setTimelineTransitionSeconds(0.5);
    const events: string[][] = [];
    reopened.subscribe((event) => events.push(event.changedSections));
    const revision = reopened.getProject().timelineRevision;
    const updated = await reopened.setShortsFraming({ ...onLandscape, sizePercent: 5 });
    expect(updated.shortsFraming).toEqual({ ...onLandscape, sizePercent: 20 });
    expect(updated.timelineRevision).toBe(revision);
    expect(events).toEqual([["SETTINGS"]]);
    expect((await new ProjectStore(dataRoot).initialize()).shortsFraming).toEqual(updated.shortsFraming);

    await writeFile(manifest, JSON.stringify({ ...saved, shortsFraming: "broken" }));
    expect((await new ProjectStore(dataRoot).initialize()).shortsFraming).toEqual(DEFAULT_SHORTS_FRAMING);
  });
});

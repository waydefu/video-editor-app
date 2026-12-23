import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildConcatFilterGraph, buildInputArguments, type ConcatInput } from "../src/main/services/concat-render";
import { MediaProbe } from "../src/main/services/media-probe";
import { runProcess } from "../src/main/services/process-runner";
import { readColorSpace } from "../src/main/services/source-color";
import { soundAt } from "../src/main/services/source-sound";
import { escapeFfmpegFilterPath } from "../src/main/services/subtitle-burn-in";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let root = "";
const file = (name: string) => path.join(root, name);
const ffmpeg = (...args: string[]) =>
  runProcess("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], undefined);

beforeAll(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "picture-range-"));
});
afterAll(() => rm(root, { recursive: true, force: true }));

describe("levels of every clip in the film", () => {
  // The same dark, middle and bright grey in a JPG, a normal video and a full-range video.
  const GREYS = [16, 128, 240];
  const columns = "nullsrc=s=720x360:r=30:d=1,format=gray,geq=lum='if(lt(X,240),16,if(lt(X,480),128,240))'";
  const clip = (name: string, isImage = false): ConcatInput => ({
    sourcePath: file(name),
    durationMs: 1_000,
    hasAudio: false,
    isImage,
  });

  beforeAll(async () => {
    await ffmpeg("-f", "lavfi", "-i", columns, "-frames:v", "1", "-q:v", "1", file("photo.jpg"));
    for (const [name, range] of [
      ["normal.mp4", "tv"],
      ["full.mp4", "pc"],
    ])
      await ffmpeg(
        ...["-f", "lavfi", "-i", columns, "-vf", `scale=in_range=pc:out_range=${range},format=yuv420p`],
        ...["-color_range", range, "-c:v", "libx264", "-crf", "1", file(name)],
      );
  });

  it.each([
    ["landscape", false, undefined],
    ["Shorts with blurred sides", true, undefined],
    ["cropped Shorts", true, { mode: "CROP", centerXPercent: 50, centerYPercent: 50, sizePercent: 100 }],
  ] as const)("is the same for photos and videos in %s", async (_name, portrait, shortsFraming) => {
    const lumas: number[][] = [];
    for (const input of [clip("photo.jpg", true), clip("normal.mp4"), clip("full.mp4")]) {
      const graph = buildConcatFilterGraph(
        [{ ...input, ...(shortsFraming ? { shortsFraming } : {}) }],
        0.5,
        "360P",
        [],
        100,
        portrait,
        undefined,
        { streams: "VIDEO" },
      );
      const output = file("out.mp4");
      await ffmpeg(
        ...buildInputArguments([input], undefined, []),
        ...["-filter_complex", graph.filterGraph, "-map", `[${graph.videoOutputLabel}]`],
        ...["-frames:v", "5", "-c:v", "libx264", "-crf", "1", output],
      );
      const info = await runProcess("ffprobe", ["-v", "error", "-show_entries", "stream=color_range,pix_fmt", output]);
      expect(info.stdout).toContain("pix_fmt=yuv420p");
      expect(info.stdout).not.toContain("color_range=pc");
      await ffmpeg("-i", output, "-frames:v", "1", "-vf", "extractplanes=y", "-f", "rawvideo", file("out.gray"));
      const plane = await readFile(file("out.gray"));
      const [width, height] = portrait ? [360, 640] : [640, 360];
      expect(plane.length).toBe(width * height);
      const y = Math.round(height / 2);
      lumas.push((shortsFraming ? [0.5] : [0.15, 0.5, 0.85]).map((x) => plane[y * width + Math.round(width * x)]));
    }
    const expected = (shortsFraming ? [GREYS[1]] : GREYS).map((grey) => 16 + (grey * 219) / 255);
    for (const luma of lumas)
      luma.forEach((value, index) => expect(Math.abs(value - expected[index])).toBeLessThanOrEqual(3));
  });
});

describe("colours of every clip in the film", () => {
  // The same red in each file. The videos store it in BT.709 unless their name says otherwise.
  const RED = [91, 101, 186];
  const red = "color=c=0xC04020:s=640x360:r=30:d=1";
  const FILES = {
    "unnamed.mp4": ["bt709", "unknown"],
    "named.mp4": ["bt709", "bt709"],
    "old.mp4": ["bt601", "smpte170m"],
  } as const;

  beforeAll(async () => {
    await ffmpeg("-f", "lavfi", "-i", red, "-frames:v", "1", "-q:v", "1", file("red.jpg"));
    for (const [name, [matrix, tag]] of Object.entries(FILES))
      await ffmpeg(
        ...["-f", "lavfi", "-i", red, "-c:v", "libx264", "-crf", "1", "-vf"],
        `format=gbrp,scale=out_color_matrix=${matrix}:out_range=tv,format=yuv420p,setparams=colorspace=${tag}`,
        file(name),
      );
    // The file names its colour space, the pictures in it do not.
    await ffmpeg(
      ...["-i", file("unnamed.mp4"), "-c:v", "libx265", "-x265-params", "log-level=error:crf=1", file("bare.mp4")],
    );
    await ffmpeg(
      "-i",
      file("bare.mp4"),
      "-c",
      "copy",
      ...["-colorspace", "-color_primaries", "-color_trc"].flatMap((o) => [o, "bt709"]),
      file("outside.mp4"),
    );
    await ffmpeg("-f", "lavfi", "-i", red, "-c:v", "qtrle", "-pix_fmt", "rgb24", file("rgb.mov"));
  });

  it("are read from the picture, or else from the file", async () => {
    const names = ["unnamed.mp4", "named.mp4", "old.mp4", "outside.mp4", "rgb.mov"];
    const spaces = await Promise.all(names.map((name) => readColorSpace(file(name))));
    expect(spaces).toEqual([undefined, "bt709", "smpte170m", "bt709", "gbr"]);
  });

  it.each([
    [["outside.mp4"]],
    [["rgb.mov", "unnamed.mp4"]],
    [["unnamed.mp4"]],
    [["old.mp4"]],
    [["unnamed.mp4", "red.jpg"]],
    [["red.jpg", "unnamed.mp4", "old.mp4"]],
    [["named.mp4", "unnamed.mp4", "red.jpg"]],
    [["unnamed.mp4", "named.mp4"]],
    [["old.mp4 zoomed", "unnamed.mp4"]],
    [["unnamed.mp4 zoomed", "red.jpg"]],
  ])("do not depend on the clips beside it: %j", async (names) => {
    const probe = new MediaProbe();
    const inputs: ConcatInput[] = [];
    for (const entry of names) {
      const [name, zoomed] = entry.split(" ");
      inputs.push({
        sourcePath: file(name),
        durationMs: 1_000,
        hasAudio: false,
        isImage: name.endsWith(".jpg"),
        colorSpace: name.endsWith(".jpg") ? undefined : await readColorSpace(file(name)),
        ...(zoomed
          ? {
              zoomSegments: [
                { id: "z", startMs: 0, endMs: 1_000, zoomPercent: 150, centerXPercent: 50, centerYPercent: 50 },
              ],
            }
          : {}),
      });
    }
    const graph = buildConcatFilterGraph(inputs, 0.3, "360P", [], 100, false, undefined, { streams: "VIDEO" });
    const output = file("joined.mp4");
    await ffmpeg(
      ...buildInputArguments(inputs, undefined, []),
      ...["-filter_complex", graph.filterGraph, "-map", `[${graph.videoOutputLabel}]`],
      ...["-c:v", "libx264", "-crf", "1", "-pix_fmt", "yuv420p", output],
    );
    expect(await probe.probe(output)).toMatchObject({ pixelFormat: "yuv420p", colorRange: "tv" });
    expect(await readColorSpace(output)).toBe("bt709");
    for (let index = 0; index < names.length; index += 1) {
      const raw = file("frame.yuv");
      await ffmpeg("-ss", String(index * 0.7 + 0.45), "-i", output, "-frames:v", "1", "-f", "rawvideo", raw);
      const frame = await readFile(raw);
      const chroma = 640 * 360 + 90 * 320 + 160;
      const stored = [frame[180 * 640 + 320], frame[chroma], frame[chroma + 320 * 180]];
      stored.forEach((value, plane) => expect(Math.abs(value - RED[plane])).toBeLessThanOrEqual(3));
    }
  });
});

describe("sound of a .mts clip read with its picture", () => {
  const graphFrom = (startMs: number) =>
    buildConcatFilterGraph(
      [{ sourcePath: "clip.mts", startMs, durationMs: 5_000, hasAudio: true }],
      0.5,
      "360P",
      [],
      100,
      false,
      undefined,
      { streams: "VIDEO" },
    ).filterGraph;

  it("is left out once the clip starts after its first picture, where it could only fill the memory", () => {
    expect(graphFrom(0)).toContain("anullsink");
    expect(graphFrom(4_000)).not.toContain("anullsink");
  });
});

describe("a very short photo sound", () => {
  it("plays at its photos and not at the start of the film", async () => {
    const click = file("click.flac");
    await ffmpeg("-f", "lavfi", "-i", "sine=f=1000:r=48000:d=0.08", "-ac", "2", click);
    const starts = [2_800, 6_300];
    const filters = starts.flatMap((start, index) =>
      soundAt(
        `[${index}:a:0]aresample=48000,aformat=sample_rates=48000:channel_layouts=stereo`,
        start,
        `apad,atrim=duration=8[s${index}]`,
        `s${index}`,
      ),
    );
    const output = file("mix.raw");
    await ffmpeg(
      ...["-i", click, "-i", click, "-filter_complex"],
      `${filters.join(";")};[s0][s1]amix=inputs=2:duration=first:normalize=0[out]`,
      ...["-map", "[out]", "-ac", "1", "-f", "s16le", output],
    );
    const raw = await readFile(output);
    const heard: number[] = [];
    for (let ms = 0; ms < 8_000; ms += 1) {
      const loud = Array.from({ length: 48 }, (_, i) => Math.abs(raw.readInt16LE((ms * 48 + i) * 2))).some(
        (value) => value > 1_000,
      );
      if (loud && (heard.length === 0 || ms - heard.at(-1)! > 500)) heard.push(ms);
    }
    expect(heard).toHaveLength(starts.length);
    heard.forEach((ms, index) => expect(Math.abs(ms - starts[index])).toBeLessThanOrEqual(2));
  });
});

describe("filter files in a folder with an apostrophe", () => {
  it("are found by FFmpeg", async () => {
    const folder = file("It's here");
    await mkdir(folder);
    const card = path.join(folder, "It's a card.ass");
    await writeFile(
      card,
      "[Script Info]\nPlayResX: 640\nPlayResY: 360\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize\nStyle: Default,Arial,40\n[Events]\nFormat: Layer, Start, End, Style, Text\nDialogue: 0,0:00:00.00,0:00:05.00,Default,Hello\n",
    );
    await ffmpeg(
      ...["-f", "lavfi", "-i", "color=c=black:s=640x360:d=1", "-filter_complex"],
      `[0:v]ass=filename='${escapeFfmpegFilterPath(card)}'[v]`,
      ...["-map", "[v]", "-frames:v", "1", "-f", "null", "-"],
    );
  });
});

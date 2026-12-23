import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  buildInputArguments,
  buildSegmentFilterGraph,
  hardwareDecodeIndexes,
  planSegmentedRender,
  segmentRenderInputs,
  type ConcatInput,
} from "../src/main/services/concat-render";
import { runProcess } from "../src/main/services/process-runner";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const FRAME_MS = 1001 / 30;
let root = "";
let hardware = true;
const ffmpeg = (...args: string[]) => runProcess("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args]);

beforeAll(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "decode-timing-"));
  // Every frame is one grey for each third of the picture: the three digits of its number in base 6.
  const digits = "floor(mod(N/pow(6,floor(X/214)),6))";
  const numbered = `nullsrc=s=640x360:r=30000/1001:d=7,format=gray,geq=lum='30+36*${digits}',format=yuv420p`;
  for (const [name, codec] of [
    ["a.mp4", ["-c:v", "libx264", "-g", "250"]],
    ["b.mp4", ["-c:v", "libx265", "-x265-params", "log-level=error:keyint=30", "-tag:v", "hvc1"]],
  ] as const)
    await ffmpeg("-f", "lavfi", "-i", numbered, ...codec, "-preset", "veryfast", path.join(root, name));
  hardware = await ffmpeg(
    "-hwaccel",
    "d3d11va",
    "-i",
    path.join(root, "a.mp4"),
    "-frames:v",
    "1",
    "-f",
    "null",
    "-",
  ).then(
    () => true,
    () => false,
  );
});
afterAll(() => rm(root, { recursive: true, force: true }));

describe("clips decoded by the graphics chip", () => {
  it("show every frame at its own time, also from an IN point and after a segment cut", async (context) => {
    if (!hardware) return context.skip("no D3D11 video decoder on this computer");
    const IN_FRAMES = [10, 47];
    const inputs: ConcatInput[] = ["a.mp4", "b.mp4"].map((name, index) => ({
      sourcePath: path.join(root, name),
      sourceVideoCodec: index ? "hevc" : "h264",
      startMs: IN_FRAMES[index] * FRAME_MS,
      durationMs: 4_500,
      hasAudio: false,
    }));
    const plan = planSegmentedRender(inputs, 0.3, 2, 50);
    expect(plan.segments.some((segment) => segment.seekFrames > 0)).toBe(true);
    for (const segment of plan.segments) {
      const members = segmentRenderInputs(inputs, plan, segment);
      const decoded = hardwareDecodeIndexes(members, true);
      expect(decoded.size).toBe(members.length);
      const graph = buildSegmentFilterGraph(members, segment, 0.3, "360P", false, [], decoded);
      const output = path.join(root, "frames.gray");
      await ffmpeg(
        ...buildInputArguments(members, undefined, [], [], decoded),
        ...[
          "-filter_complex",
          `${graph.filterGraph};[${graph.videoOutputLabel}]format=yuv420p,extractplanes=y,scale=30:1:flags=area[digits]`,
        ],
        ...["-map", "[digits]", "-f", "rawvideo", output],
      );
      const rows = await readFile(output);
      const shown = Array.from({ length: rows.length / 30 }, (_, row) =>
        [4, 14, 24]
          .map((middle) => Math.round((rows[row * 30 + middle] - 30) / 36))
          .reduce((number, digit, place) => number + digit * 6 ** place, 0),
      );
      expect(shown).toHaveLength(segment.endFrame - segment.startFrame);
      const wrong = shown.flatMap((number, index) => {
        const frame = segment.startFrame + index;
        const clip = frame >= plan.clipStartFrames[1] ? 1 : 0;
        const fading = clip > 0 && frame < plan.clipStartFrames[clip] + 11;
        const expected = IN_FRAMES[clip] + frame - plan.clipStartFrames[clip];
        return fading || Math.abs(number - expected) <= 1 ? [] : [`frame ${frame}: ${number}, not ${expected}`];
      });
      expect(wrong).toEqual([]);
    }
  });
});

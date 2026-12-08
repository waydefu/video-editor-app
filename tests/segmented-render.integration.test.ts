import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildInputArguments,
  buildSegmentFilterGraph,
  planSegmentedRender,
  segmentRenderInputs,
  type ConcatInput,
} from "../src/main/services/concat-render";
import { runProcess } from "../src/main/services/process-runner";
import { OUTPUT_FRAME_SECONDS, type RenderSegment } from "../src/shared/segmented-render-plan";

// A time-dependent overlay (blinks every second) that needs no fonts, standing in for subtitles/watermark.
const OVERLAY = "drawbox=x=0:y=0:w=80:h=80:color=red:t=fill:enable='lt(mod(t,2),1)'";

let root = "";
const inputs: ConcatInput[] = [];

async function ffmpeg(args: string[]): Promise<string> {
  const result = await runProcess("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], undefined, {
    maxStdoutBytes: 64 * 1024 * 1024,
  });
  return result.stdout;
}

async function frameHashes(members: ConcatInput[], segment: RenderSegment): Promise<string[]> {
  const graph = buildSegmentFilterGraph(members, segment, 0.5, "360P", false, [OVERLAY]);
  const stdout = await ffmpeg([
    ...buildInputArguments(members, undefined, []),
    "-filter_complex",
    graph.filterGraph,
    "-map",
    `[${graph.videoOutputLabel}]`,
    "-f",
    "framemd5",
    "-",
  ]);
  return stdout
    .split("\n")
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => line.split(",").at(-1)!.trim());
}

beforeAll(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "segmented-render-"));
  for (let index = 0; index < 9; index += 1) {
    if (index === 4) {
      const image = path.join(root, "photo.png");
      await ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=800x600:d=1", "-frames:v", "1", image]);
      inputs.push({ sourcePath: image, durationMs: 2_500, hasAudio: false, isImage: true });
      continue;
    }
    const portrait = index === 6;
    const size = portrait ? "360x640" : index % 3 === 0 ? "1280x720" : "640x480";
    const file = path.join(root, `clip${index}.mp4`);
    await ffmpeg([
      "-f",
      "lavfi",
      "-i",
      `testsrc2=s=${size}:r=${index % 2 ? 25 : 60}:d=9`,
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-g",
      "48",
      "-pix_fmt",
      "yuv420p",
      file,
    ]);
    inputs.push({
      sourcePath: file,
      startMs: 400 + 37 * index,
      durationMs: 3_000 + (index % 3) * 900 + 13 * index,
      hasAudio: false,
      isPortrait: portrait,
    });
  }
}, 180_000);

afterAll(async () => {
  if (root) await rm(root, { recursive: true, force: true });
});

describe("segmented single-pass render", () => {
  it("renders every frame of the timeline once, matching a single graph", async () => {
    const plan = planSegmentedRender(inputs, 0.5, 3);
    expect(plan.segments.length).toBeGreaterThan(2);
    const whole: RenderSegment = {
      startFrame: 0,
      endFrame: plan.totalFrames,
      firstClip: 0,
      lastClip: inputs.length - 1,
      seekFrames: 0,
      prerollFrames: 0,
      firstClipLagSeconds: 0,
    };
    const reference = await frameHashes(inputs, whole);
    const segmented = (
      await Promise.all(
        plan.segments.map((segment) => frameHashes(segmentRenderInputs(inputs, plan, segment), segment)),
      )
    ).flat();
    expect(reference).toHaveLength(plan.totalFrames);
    expect(segmented).toHaveLength(reference.length);
    const mismatched = reference.flatMap((hash, index) => (hash === segmented[index] ? [] : [index]));
    // Transition blends may differ by one rounding step (xfade progress comes from
    // microsecond timestamps); every other frame must be bit-identical, so any
    // misplaced clip or cut fails here.
    const transitionFrames = Math.ceil(0.5 / OUTPUT_FRAME_SECONDS) + 1;
    const inTransition = (frame: number) =>
      plan.clipStartFrames.some((start, clip) => clip > 0 && frame >= start && frame < start + transitionFrames);
    expect(mismatched.filter((frame) => !inTransition(frame))).toEqual([]);
    expect(mismatched.length).toBeLessThanOrEqual(Math.ceil(reference.length / 100));
  }, 300_000);
});

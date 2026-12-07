import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { buildConcatFilterGraph, type ConcatInput } from "../src/main/services/concat-render";

const run = promisify(execFile);
const base: ConcatInput = { sourcePath: "clip.mp4", durationMs: 4_000, hasAudio: false };

describe("Shorts framing in the filter graph", () => {
  it("keeps the original centred fit when no framing is set", () => {
    const plan = buildConcatFilterGraph([base], 0.3, "1080P", [], 100, true);
    expect(plan.filterGraph).toContain("force_original_aspect_ratio=decrease:force_divisible_by=2[front0]");
    expect(plan.filterGraph).toContain("overlay=(W-w)/2:(H-h)/2");
  });

  it("ignores framing for landscape output", () => {
    const plan = buildConcatFilterGraph(
      [{ ...base, shortsFraming: { scalePercent: 150, offsetXPercent: 10, offsetYPercent: 0 } }],
      0.3,
      "1080P",
    );
    expect(plan.filterGraph).not.toContain("overlay=x=");
  });

  it("scales and offsets the foreground in a single resampling step", () => {
    const plan = buildConcatFilterGraph(
      [{ ...base, shortsFraming: { scalePercent: 150, offsetXPercent: 10, offsetYPercent: -5 } }],
      0.3,
      "1080P",
      [],
      100,
      true,
    );
    expect(plan.filterGraph).toContain("min(1080/iw,1920/ih)*iw*1.5");
    expect(plan.filterGraph).toContain("overlay=x='(W-w)/2+(0.1)*W':y='(H-h)/2+(-0.05)*H'");
  });

  it("places the framed video where the editor shows it (real FFmpeg)", async () => {
    // Left third red, middle green, right blue, so position and size can be read back from pixels.
    const plan = buildConcatFilterGraph(
      [{ ...base, shortsFraming: { scalePercent: 50, offsetXPercent: 25, offsetYPercent: 25 } }],
      0.3,
      "1080P",
      [],
      100,
      true,
    );
    const source =
      "color=c=red:s=214x360:r=30000/1001:d=1[r];color=c=0x00ff00:s=213x360:r=30000/1001:d=1[g];color=c=blue:s=213x360:r=30000/1001:d=1[b];[r][g][b]hstack=inputs=3[src]";
    const graph = `${source};[src]split=1[in0];${plan.filterGraph.replace("[0:v:0]", "[in0]")}`;
    const { stdout } = await run(
      "ffmpeg",
      [
        "-v",
        "error",
        "-filter_complex",
        graph.replace(/;anullsrc[^[]*\[a0\];\[a0\][^;]*\[aout\]/, ""),
        "-map",
        `[${plan.videoOutputLabel}]`,
        "-frames:v",
        "1",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-",
      ],
      { encoding: "buffer", maxBuffer: 1080 * 1920 * 3 + 1024 },
    );
    const frame = stdout as unknown as Buffer;
    expect(frame.length).toBe(1080 * 1920 * 3);
    const pixel = (x: number, y: number) => {
      const offset = (y * 1080 + x) * 3;
      return [frame[offset], frame[offset + 1], frame[offset + 2]];
    };
    const isRed = ([r, g, b]: number[]) => r > 200 && g < 60 && b < 60;
    const isGreen = ([r, g, b]: number[]) => g > 200 && r < 60 && b < 60;
    const isBlue = ([r, g, b]: number[]) => b > 200 && r < 60 && g < 60;
    // 50 % of the 1080x607 fit, centred at (810, 1440): x 540..1080, y ~1288..1592.
    expect(isRed(pixel(600, 1440))).toBe(true);
    expect(isGreen(pixel(810, 1440))).toBe(true);
    expect(isBlue(pixel(1040, 1440))).toBe(true);
    // Outside the framed band only the blurred background (mostly the green middle) remains.
    expect(isRed(pixel(600, 960))).toBe(false);
    expect(isRed(pixel(100, 1440))).toBe(false);
  });
});

describe("main start card text size in the filter graph", () => {
  const card = {
    durationSeconds: 3,
    line1: "大屯山 主峰連峰步道",
    line2: "鞍部登山口 旅程開始 Let's Go !",
    line1FontSize1080p: 114,
    line2FontSize1080p: 90,
    lineGap1080p: 122,
    overlayOpacityPercent: 62,
    transitionStyle: "DISSOLVE" as const,
    sourceDurationMs: 4_000,
    line1TextFilePath: "one.txt",
    line2TextFilePath: "two.txt",
    fontFilePath: "font.ttc",
  };
  const sizes = (line2: string, resolution: "1080P" | "1440P" = "1080P", portrait = false) => {
    const plan = buildConcatFilterGraph(
      [{ ...base, durationMs: 3_000, mainStartCard: { ...card, line2 } }],
      0.3,
      resolution,
      [],
      100,
      portrait,
    );
    return [...plan.filterGraph.matchAll(/fontsize=(\d+)/g)].map((match) => Number(match[1]));
  };

  it("keeps the requested size when the text fits", () => {
    expect(sizes("開始")).toEqual([114, 90]);
  });

  it("shrinks only the line that would run past the left and right edges", () => {
    const [line1, line2] = sizes("鞍部登山口 旅程開始 Let's Go ! 鞍部登山口 旅程開始 Let's Go !");
    expect(line1).toBe(114);
    expect(line2).toBeLessThan(90);
  });

  it("scales with the output resolution", () => {
    const [, line1080] = sizes("鞍部登山口 旅程開始 Let's Go ! 鞍部登山口 旅程開始 Let's Go !");
    const [, line1440] = sizes("鞍部登山口 旅程開始 Let's Go ! 鞍部登山口 旅程開始 Let's Go !", "1440P");
    expect(line1440).toBeGreaterThan(line1080);
  });
});

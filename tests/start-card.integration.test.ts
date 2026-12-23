import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildConcatFilterGraph } from "../src/main/services/concat-render";
import { runProcess } from "../src/main/services/process-runner";
import { buildStartCardAss, renderStartCardLayer, writeStartCardAss } from "../src/main/services/start-card";
import type { MainStartCardOptions, PreviewResolution } from "../src/shared/domain";
import { DEFAULT_MAIN_START_CARD_OPTIONS } from "../src/shared/domain";
import { requiresWindowsFonts } from "./helpers/platform";

let root: string;

beforeAll(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "start card 提示頁-"));
});
afterAll(() => rm(root, { recursive: true, force: true }));

interface Picture {
  width: number;
  height: number;
  /** Brightness by pixel. */
  pixels: Float64Array;
}

let sequence = 0;
async function decode(input: string[], filter: string, format: string): Promise<Buffer> {
  const target = path.join(root, `${(sequence += 1)}.raw`);
  await runProcess("ffmpeg", [
    ...["-hide_banner", "-loglevel", "error", ...input, "-vf", filter, "-frames:v", "1"],
    ...["-f", "rawvideo", "-pix_fmt", format, target],
  ]);
  return readFile(target);
}

/** The card as the output draws it over plain grey footage. */
async function outputPicture(card: MainStartCardOptions, resolution: PreviewResolution): Promise<Picture> {
  const id = (sequence += 1);
  const assFilePath = path.join(root, `輸出 ${id}.ass`);
  const { content } = buildStartCardAss(card);
  await writeStartCardAss(assFilePath, content);
  const plan = buildConcatFilterGraph(
    [
      {
        sourcePath: "unused",
        durationMs: 3_000,
        hasAudio: false,
        mainStartCard: { ...card, sourceDurationMs: 1_000, assFilePath, assText: content },
      },
    ],
    0.3,
    resolution,
  );
  const script = path.join(root, `${id}.filtergraph.txt`);
  const video = path.join(root, `輸出 ${id}.png`);
  // Only the picture chain of the graph; the sound is not part of this comparison.
  await writeFile(
    script,
    plan.filterGraph
      .split(";")
      .filter((chain) => chain.includes("[vbase0]"))
      .join(";"),
  );
  await runProcess("ffmpeg", [
    ...["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-t", "1"],
    ...["-i", "color=c=0x808080:s=1920x1080:r=30000/1001", "-/filter_complex", script.replaceAll("\\", "/")],
    ...["-map", "[v0]", "-ss", "1", "-frames:v", "1", video],
  ]);
  const raw = await decode(["-i", video], "null", "gray");
  return { width: plan.width, height: plan.height, pixels: Float64Array.from(raw) };
}

/** The transparent text picture of the window over the same shaded footage. */
async function previewPicture(
  card: MainStartCardOptions,
  { width, height, pixels: behind }: Picture,
): Promise<Picture> {
  const { url } = await renderStartCardLayer(card);
  const layer = path.join(root, `預覽 ${(sequence += 1)}.png`);
  await writeFile(layer, Buffer.from(url.split(",")[1], "base64"));
  const raw = await decode(["-i", layer], `scale=${width}:${height}`, "rgba");
  const pixels = Float64Array.from({ length: width * height }, (_, index) => {
    const alpha = raw[index * 4 + 3] / 255;
    return raw[index * 4 + 1] * alpha + behind[0] * (1 - alpha);
  });
  return { width, height, pixels };
}

/** Bounds of the white text, one box for each separate line. */
function inkBoxes({ width, height, pixels }: Picture) {
  const boxes: { left: number; right: number; top: number; bottom: number }[] = [];
  let previous = -2;
  for (let y = 0; y < height; y += 1) {
    let left = -1;
    let right = -1;
    for (let x = 0; x < width; x += 1)
      if (pixels[y * width + x] > 150) {
        if (left < 0) left = x;
        right = x;
      }
    if (left < 0) continue;
    const box = y - previous > height / 60 ? undefined : boxes.at(-1);
    previous = y;
    if (box) {
      box.left = Math.min(box.left, left);
      box.right = Math.max(box.right, right);
      box.bottom = y;
    } else boxes.push({ left, right, top: y, bottom: y });
  }
  return boxes;
}

const FOUR_LINES: MainStartCardOptions = {
  ...DEFAULT_MAIN_START_CARD_OPTIONS,
  line1: "漫步 Taipei 101 風光",
  line2: "Journey 旅程開始",
  line3: "第三天・Café {A}\\N 100%",
  line4: "2026 年 9 月",
  line3FontSize1080p: 72,
  lineGap1080p: 170,
  lineFonts: [
    { chinese: "KAI", english: "GEORGIA" },
    { chinese: "MING", english: "SCRIPT" },
    { chinese: "JHENGHEI", english: "TIMES" },
    { english: "ARIAL" },
  ],
};
const LONG_LINE = "從漫步沙丘到海岸線的旅程開始 The long way home ".repeat(2).slice(0, 80);

describe.runIf(requiresWindowsFonts)("the start card looks the same in the preview and the output", () => {
  it.each<[string, MainStartCardOptions, PreviewResolution, number]>([
    ["the default card", DEFAULT_MAIN_START_CARD_OPTIONS, "720P", 2],
    ["four lines with their own fonts", FOUR_LINES, "720P", 4],
    ["four lines at another output size", FOUR_LINES, "1080P", 4],
    ["a line that is too long", { ...DEFAULT_MAIN_START_CARD_OPTIONS, line1: LONG_LINE }, "720P", 2],
  ])(
    "%s",
    async (_name, card, resolution, lineCount) => {
      const output = await outputPicture(card, resolution);
      const preview = await previewPicture(card, output);
      const drawn = inkBoxes(output);
      const shown = inkBoxes(preview);
      expect(drawn).toHaveLength(lineCount);
      expect(shown).toHaveLength(lineCount);
      drawn.forEach((box, index) => {
        for (const side of ["left", "right", "top", "bottom"] as const)
          expect(Math.abs(box[side] - shown[index][side]), `line ${index + 1} ${side}`).toBeLessThanOrEqual(2);
        // Inside the middle 90%, and centred.
        expect(box.left).toBeGreaterThanOrEqual(output.width * 0.05 - 2);
        expect(box.right).toBeLessThanOrEqual(output.width * 0.95 + 2);
        expect(Math.abs((box.left + box.right) / 2 - output.width / 2)).toBeLessThan(output.width * 0.02);
      });
      const difference = output.pixels.reduce((sum, value, index) => sum + Math.abs(value - preview.pixels[index]), 0);
      expect(difference / output.pixels.length).toBeLessThan(resolution === "720P" ? 0.3 : 1.5);
    },
    60_000,
  );

  it("draws the default card where v0.92 drew it", async () => {
    // drawtext put the middle of each line's ink at the middle of the page, 61 px up or down.
    const boxes = inkBoxes(await outputPicture(DEFAULT_MAIN_START_CARD_OPTIONS, "1080P"));
    expect(Math.abs((boxes[0].top + boxes[0].bottom) / 2 - (540 - 61))).toBeLessThanOrEqual(4);
    expect(Math.abs((boxes[1].top + boxes[1].bottom) / 2 - (540 + 61))).toBeLessThanOrEqual(4);
  }, 60_000);
});

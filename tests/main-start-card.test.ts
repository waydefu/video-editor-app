import { describe, expect, it } from "vitest";
import { buildStartCardAss } from "../src/main/services/start-card";
import { DEFAULT_MAIN_START_CARD_OPTIONS, type MainStartCardOptions } from "../src/shared/domain";
import {
  cleanMainStartLineFonts,
  layoutStartCardLines,
  mainStartCardLines,
  splitStartCardRuns,
  startCardShrinkNotes,
  startCardWidthEm,
} from "../src/shared/main-start-card";

const card = (update: Partial<MainStartCardOptions> = {}): MainStartCardOptions => ({
  ...DEFAULT_MAIN_START_CARD_OPTIONS,
  ...update,
});
const layout = (options: MainStartCardOptions) =>
  layoutStartCardLines(mainStartCardLines(options), options.lineGap1080p);

describe("start card lines", () => {
  it("keeps two lines where they have always been and gives them the default fonts", () => {
    expect(layout(card())).toMatchObject([
      { number: 1, size: 114, centerY: 540 - 61, chinese: "JHENGHEI_BOLD", english: "SEGOE_UI" },
      { number: 2, size: 90, centerY: 540 + 61 },
    ]);
  });

  it("leaves empty lines out and centres the rest", () => {
    const lines = layout(card({ line3: "  ", line4: "第四行", lineGap1080p: 100 }));
    expect(lines.map(({ number, centerY, size }) => [number, centerY, size])).toEqual([
      [1, 440, 114],
      [2, 540, 90],
      [4, 640, 64],
    ]);
  });

  it("splits Chinese from Latin letters, digits and spaces", () => {
    const runs = (text: string) => splitStartCardRuns(text).map((run) => [run.text, run.english]);
    expect(runs("漫步 Café 101，風光")).toEqual([
      ["漫步", false],
      [" Café 101", true],
      ["，風光", false],
    ]);
    expect(runs("It’s 他’的")).toEqual([
      ["It’s ", true],
      ["他’的", false],
    ]);
    expect(runs("🏜️出發")).toEqual([["🏜️出發", false]]);
    expect(runs("Đà Nẵng 峴港")).toEqual([
      ["Đà Nẵng ", true],
      ["峴港", false],
    ]);
  });

  it("joins a separate accent to its letter, so both come from one font", () => {
    const [line] = mainStartCardLines(card({ line1: "Cafe\u0301" }));
    expect(splitStartCardRuns(line.text)).toEqual([{ text: "Caf\u00e9", english: true }]);
  });

  it("shrinks a line that is wider than the middle 90%, and says so", () => {
    const long = card({ line1: "從沙丘到海岸線的三天兩夜旅程 The long way" });
    const [line] = layout(long);
    expect(line.size).toBeLessThan(114);
    expect(line.size * startCardWidthEm(line.text, line.english)).toBeLessThanOrEqual(1728);
    expect(startCardShrinkNotes(long)).toEqual([`第一行太長，已自動縮小 114 → ${line.size}。`]);
    expect(startCardShrinkNotes(card())).toEqual([]);
  });

  it("measures accented letters like plain ones and emoji generously", () => {
    expect(startCardWidthEm("é", "ARIAL")).toBe(startCardWidthEm("e", "ARIAL"));
    expect(startCardWidthEm("漫", "ARIAL")).toBe(1);
    expect(startCardWidthEm("🏜️", "ARIAL")).toBe(1.4);
  });

  it("keeps only known font choices that differ from the default", () => {
    expect(cleanMainStartLineFonts([{ chinese: "KAI", english: "COMIC" }, null, { english: "SEGOE_UI" }])).toEqual([
      { chinese: "KAI" },
      {},
      {},
    ]);
    expect(cleanMainStartLineFonts([{ chinese: "JHENGHEI_BOLD" }])).toBeUndefined();
    expect(cleanMainStartLineFonts("KAI")).toBeUndefined();
  });
});

describe("start card subtitle file", () => {
  const all = () => true;

  it("gives every run its own font and sizes it by the font's own height", () => {
    const { content, substituted } = buildStartCardAss(
      card({ line1: "漫步 Taipei", lineFonts: [{ chinese: "KAI", english: "TIMES" }] }),
      all,
    );
    expect(substituted).toEqual([]);
    expect(content).toContain("{\\fnDFKai-SB\\b0\\fs114.000}漫步{\\fnTimes New Roman\\b1\\fs126.246} Taipei");
    expect(content).toContain("{\\fnMicrosoft JhengHei\\b1\\fs119.707}旅程開始");
    expect(content.match(/^Dialogue:/gm)).toHaveLength(2);
  });

  it("keeps braces and backslashes as text", () => {
    const { content } = buildStartCardAss(card({ line1: "{\\b0}A\\N" }), all);
    expect(content).toContain("}\\{\\\u2060b0\\}A\\\u2060N\n");
  });

  it("replaces a font this computer does not have and says which", () => {
    const options = card({ lineFonts: [{ chinese: "KAI" }, { chinese: "MING" }] });
    const without = (...files: string[]) => buildStartCardAss(options, (file) => !files.includes(file));
    const first = without("kaiu.ttf", "mingliu.ttc");
    expect(first.substituted).toEqual(["這台電腦沒有標楷體，改用正黑體（粗）。", "這台電腦沒有新細明體，改用宋體。"]);
    expect(first.content).toContain("\\fnSimSun\\b0");
    expect(first.content).not.toMatch(/DFKai|PMingLiU/);
    expect(without("mingliu.ttc", "simsun.ttc").content).not.toMatch(/SimSun|PMingLiU/);
    expect(() => buildStartCardAss(options, () => false)).toThrow(/標題字型/);
    // A font that is chosen but draws nothing is not worth a note.
    expect(
      buildStartCardAss(card({ line1: "Dunes", lineFonts: [{ chinese: "KAI" }] }), (file) => file !== "kaiu.ttf")
        .substituted,
    ).toEqual([]);
  });
});

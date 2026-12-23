import type { MainStartCardOptions, MainStartChineseFont, MainStartEnglishFont } from "./domain";

/** Fonts the output falls back to when a chosen one is not installed; never offered in the dialog. */
export type StartCardFallbackFont = "SIMSUN" | "YAHEI_BOLD" | "YAHEI";
export type StartCardFont = MainStartChineseFont | MainStartEnglishFont | StartCardFallbackFont;

interface FontFacts {
  label: string;
  /** Family name as libass and the browser know it. */
  family: string;
  bold: boolean;
  /** File in the Windows font folder. */
  file: string;
  /** Units per em and the ascent/descent that libass scales `\fs` by (OS/2 table). */
  unitsPerEm: number;
  winAscent: number;
  winDescent: number;
  /** Middle of a line above its baseline, in em. Chinese fonts only: they decide it for the whole line. */
  centerEm?: number;
  /** Advance of U+0020–U+007F in 1/1000 em. English fonts only. */
  widths?: readonly number[];
}

/** Read from the font files' own tables, so both processes measure without opening a font. */
export const MAIN_START_FONTS: Readonly<Record<StartCardFont, FontFacts>> = {
  JHENGHEI_BOLD: {
    label: "正黑體（粗）",
    family: "Microsoft JhengHei",
    bold: true,
    file: "msjhbd.ttc",
    unitsPerEm: 2048,
    winAscent: 2203,
    winDescent: 521,
    centerEm: 0.39,
  },
  JHENGHEI: {
    label: "正黑體",
    family: "Microsoft JhengHei",
    bold: false,
    file: "msjh.ttc",
    unitsPerEm: 2048,
    winAscent: 2203,
    winDescent: 521,
    centerEm: 0.39,
  },
  KAI: {
    label: "標楷體",
    family: "DFKai-SB",
    bold: false,
    file: "kaiu.ttf",
    unitsPerEm: 1024,
    winAscent: 820,
    winDescent: 204,
    centerEm: 0.3,
  },
  MING: {
    label: "新細明體",
    family: "PMingLiU",
    bold: false,
    file: "mingliu.ttc",
    unitsPerEm: 1024,
    winAscent: 820,
    winDescent: 204,
    centerEm: 0.3,
  },
  SIMSUN: {
    label: "宋體",
    family: "SimSun",
    bold: false,
    file: "simsun.ttc",
    unitsPerEm: 256,
    winAscent: 220,
    winDescent: 36,
    centerEm: 0.36,
  },
  YAHEI_BOLD: {
    label: "微軟雅黑（粗）",
    family: "Microsoft YaHei",
    bold: true,
    file: "msyhbd.ttc",
    unitsPerEm: 2048,
    winAscent: 2167,
    winDescent: 536,
    centerEm: 0.28,
  },
  YAHEI: {
    label: "微軟雅黑",
    family: "Microsoft YaHei",
    bold: false,
    file: "msyh.ttc",
    unitsPerEm: 2048,
    winAscent: 2167,
    winDescent: 536,
    centerEm: 0.28,
  },
  // prettier-ignore
  SEGOE_UI: {
    label: "Segoe UI", family: "Segoe UI", bold: true, file: "segoeuib.ttf",
    unitsPerEm: 2048, winAscent: 2210, winDescent: 514,
    widths: [276,327,493,592,575,867,850,293,369,369,455,707,271,404,271,443,575,575,575,575,575,575,575,575,575,575,271,271,707,707,707,438,954,703,641,624,737,532,520,711,766,317,445,649,511,957,790,758,614,758,653,561,586,723,667,1005,655,607,607,369,436,369,707,415,314,538,620,480,619,541,383,619,602,284,284,559,284,916,605,611,620,619,398,440,389,605,542,797,552,538,479,369,326,369,707],
  },
  // prettier-ignore
  ARIAL: {
    label: "Arial", family: "Arial", bold: true, file: "arialbd.ttf",
    unitsPerEm: 2048, winAscent: 1854, winDescent: 434,
    widths: [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584],
  },
  // prettier-ignore
  GEORGIA: {
    label: "Georgia", family: "Georgia", bold: true, file: "georgiab.ttf",
    unitsPerEm: 2048, winAscent: 1878, winDescent: 449,
    widths: [254,376,510,703,641,879,799,269,447,447,482,703,328,379,328,472,701,490,626,625,649,599,648,554,676,648,367,367,703,703,703,548,967,758,757,715,834,721,671,807,913,446,595,817,686,1023,839,820,701,820,797,649,684,833,762,1126,809,732,689,447,472,447,703,703,500,596,646,531,663,572,393,577,680,354,346,632,344,1016,690,636,658,648,520,513,397,677,567,863,588,562,525,500,388,500,703],
  },
  // prettier-ignore
  TIMES: {
    label: "Times New Roman", family: "Times New Roman", bold: true, file: "timesbd.ttf",
    unitsPerEm: 2048, winAscent: 1825, winDescent: 443,
    widths: [250,333,555,500,500,1000,833,278,333,333,500,570,250,333,250,278,500,500,500,500,500,500,500,500,500,500,333,333,570,570,570,500,930,722,667,722,722,667,611,778,778,389,500,778,667,944,722,778,611,778,722,556,667,722,722,1000,722,722,667,333,278,333,581,500,333,500,556,444,556,444,333,500,556,278,333,556,278,833,556,500,556,556,444,389,333,556,500,722,500,500,444,394,220,394,520],
  },
  // prettier-ignore
  SCRIPT: {
    label: "Segoe Script（手寫）", family: "Segoe Script", bold: true, file: "segoescb.ttf",
    unitsPerEm: 2048, winAscent: 2230, winDescent: 1014,
    widths: [400,324,404,797,549,730,924,231,402,364,514,571,342,641,251,575,730,730,730,730,730,730,730,730,730,730,298,330,536,626,573,515,823,837,755,737,868,750,583,803,824,311,613,781,677,1005,837,804,781,831,876,612,701,772,730,1013,734,681,848,406,549,419,575,417,314,656,678,525,707,526,398,488,797,466,304,684,444,1018,758,578,672,650,512,417,373,764,583,897,677,629,604,423,323,403,778],
  },
};

export const MAIN_START_CHINESE_FONTS: readonly MainStartChineseFont[] = ["JHENGHEI_BOLD", "JHENGHEI", "KAI", "MING"];
export const MAIN_START_ENGLISH_FONTS: readonly MainStartEnglishFont[] = [
  "SEGOE_UI",
  "ARIAL",
  "GEORGIA",
  "TIMES",
  "SCRIPT",
];
export const DEFAULT_MAIN_START_CHINESE_FONT: MainStartChineseFont = "JHENGHEI_BOLD";
export const DEFAULT_MAIN_START_ENGLISH_FONT: MainStartEnglishFont = "SEGOE_UI";
export const MAIN_START_LINE_COUNT = 4;
export const MAIN_START_LINE_MAX_CHARS = 80;
export const MAIN_START_EXTRA_LINE_SIZE = { minimum: 24, maximum: 160, fallback: 64 } as const;

const DEFAULT_LINE_SIZES = [114, 90, MAIN_START_EXTRA_LINE_SIZE.fallback, MAIN_START_EXTRA_LINE_SIZE.fallback];
const DEFAULT_LINE_GAP = 122;
const LINE_NAMES = ["第一行", "第二行", "第三行", "第四行"];

/** Every size of the card is given on this canvas; libass scales it to the output. */
export const START_CARD_CANVAS = { width: 1920, height: 1080 } as const;
const SAFE_WIDTH = START_CARD_CANVAS.width * 0.9;
const MINIMUM_SIZE = 18;

export interface StartCardLine {
  /** Which input it came from, 1–4. */
  number: number;
  text: string;
  size: number;
  chinese: StartCardFont;
  english: StartCardFont;
}

type LineFonts = NonNullable<MainStartCardOptions["lineFonts"]>;

/** Known, non-default font choices; undefined when nothing is left, so an untouched card stays as it was. */
export function cleanMainStartLineFonts(value: unknown): LineFonts | undefined {
  if (!Array.isArray(value)) return undefined;
  const fonts = value.slice(0, MAIN_START_LINE_COUNT).map((item: unknown) => {
    const { chinese, english } = (item ?? {}) as LineFonts[number];
    return {
      ...(chinese !== DEFAULT_MAIN_START_CHINESE_FONT && MAIN_START_CHINESE_FONTS.includes(chinese!) && { chinese }),
      ...(english !== DEFAULT_MAIN_START_ENGLISH_FONT && MAIN_START_ENGLISH_FONTS.includes(english!) && { english }),
    };
  });
  return fonts.some((item) => Object.keys(item).length) ? fonts : undefined;
}

/** The lines that are drawn: empty ones are left out and missing settings get their defaults. */
export function mainStartCardLines(card: MainStartCardOptions): StartCardLine[] {
  const texts = [card.line1, card.line2, card.line3, card.line4];
  const sizes = [card.line1FontSize1080p, card.line2FontSize1080p, card.line3FontSize1080p, card.line4FontSize1080p];
  return texts.flatMap((raw, index) => {
    // Composed: a separate accent (text copied from a Mac) would be drawn from another font than its letter.
    const text = (raw ?? "")
      .replace(/[\0-\x1f\x7f]+/g, " ")
      .trim()
      .normalize("NFC");
    if (!text) return [];
    return [
      {
        number: index + 1,
        text,
        size: sizes[index] ?? DEFAULT_LINE_SIZES[index],
        chinese: card.lineFonts?.[index]?.chinese ?? DEFAULT_MAIN_START_CHINESE_FONT,
        english: card.lineFonts?.[index]?.english ?? DEFAULT_MAIN_START_ENGLISH_FONT,
      },
    ];
  });
}

export interface StartCardRun {
  text: string;
  english: boolean;
}

/** Latin letters (also the Vietnamese ones), digits and spaces use the English font, everything else the Chinese one. */
export function splitStartCardRuns(text: string): StartCardRun[] {
  // The curly apostrophe of "It’s" belongs to the word; elsewhere it is Chinese punctuation.
  const runs =
    /(?:[\0-\u024f\u1e00-\u1eff]|(?<=[A-Za-z])’)+|[^\0-\u024f\u1e00-\u1eff]+?(?=[\0-\u024f\u1e00-\u1eff]|$)/gu;
  return (text.match(runs) ?? []).map((run) => ({ text: run, english: /^[\0-\u024f\u1e00-\u1eff]/.test(run) }));
}

function characterWidth(character: string, english: StartCardFont): number {
  if (/[\u200d\ufe0e\ufe0f]/u.test(character)) return 0;
  const code = character.normalize("NFD").codePointAt(0)!;
  if (code >= 0x20 && code <= 0x7f) return (MAIN_START_FONTS[english].widths?.[code - 0x20] ?? 1000) / 1000;
  return /\p{Extended_Pictographic}/u.test(character) ? 1.4 : 1;
}

/** Widest the text can become at 1 px; kerning only makes it narrower. */
export function startCardWidthEm(text: string, english: StartCardFont): number {
  return [...text].reduce((sum, character) => sum + characterWidth(character, english), 0);
}

export interface StartCardLayoutLine extends StartCardLine {
  /** Requested size; `size` is smaller when the line would not fit. */
  requestedSize: number;
  /** Middle of the line on the 1920x1080 canvas. */
  centerY: number;
}

export function layoutStartCardLines(
  lines: readonly StartCardLine[],
  lineGap: number = DEFAULT_LINE_GAP,
): StartCardLayoutLine[] {
  return lines.map((line, index) => ({
    ...line,
    requestedSize: line.size,
    size: Math.max(
      MINIMUM_SIZE,
      Math.min(line.size, Math.floor(SAFE_WIDTH / startCardWidthEm(line.text, line.english))),
    ),
    centerY: START_CARD_CANVAS.height / 2 + (index - (lines.length - 1) / 2) * lineGap,
  }));
}

/** 「第一行太長，已自動縮小 114 → 96」 for every line that does not fit at the chosen size. */
export function startCardShrinkNotes(card: MainStartCardOptions): string[] {
  return layoutStartCardLines(mainStartCardLines(card), card.lineGap1080p)
    .filter((line) => line.size < line.requestedSize)
    .map((line) => `${LINE_NAMES[line.number - 1]}太長，已自動縮小 ${line.requestedSize} → ${line.size}。`);
}

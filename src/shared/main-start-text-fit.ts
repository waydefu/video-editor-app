/**
 * The 「正片即將開始」 card is drawn by FFmpeg `drawtext`, which never wraps or shrinks text.
 * Long lines therefore run past the left/right edges of the frame while the dialog preview
 * (HTML) used to hide that. This module is the single source of truth for the font size that
 * actually fits, used by both the renderer preview and the FFmpeg filter graph.
 */

/** Share of the frame width a line may occupy. */
export const MAIN_START_TEXT_MAX_WIDTH_RATIO = 0.88;
/** Frame width the 1080p font sizes are defined against (16:9 landscape). */
export const MAIN_START_REFERENCE_WIDTH_1080P = 1920;

const WIDE_RANGES: Array<[number, number]> = [
  [0x1100, 0x115f], // Hangul Jamo
  [0x2e80, 0x303e], // CJK radicals, punctuation
  [0x3041, 0x33ff], // kana, CJK symbols
  [0x3400, 0x4dbf],
  [0x4e00, 0x9fff], // CJK unified ideographs
  [0xa000, 0xa4cf],
  [0xac00, 0xd7a3], // Hangul syllables
  [0xf900, 0xfaff],
  [0xfe30, 0xfe6f],
  [0xff00, 0xff60], // full-width forms
  [0xffe0, 0xffe6],
  [0x1f300, 0x1faff], // emoji
  [0x20000, 0x3fffd],
];

function isWide(code: number): boolean {
  return WIDE_RANGES.some(([from, to]) => code >= from && code <= to);
}

/** Conservative width of one character in em (slightly above typical CJK/Latin sans metrics). */
function characterWidthEm(character: string): number {
  const code = character.codePointAt(0) ?? 0;
  if (isWide(code)) return 1.02;
  if (character === " ") return 0.34;
  if (/[A-Z]/.test(character)) return 0.74;
  if (/[a-z]/.test(character)) return 0.6;
  if (/[0-9]/.test(character)) return 0.6;
  if (/[iljtfI.,:;'|!]/.test(character)) return 0.36;
  if (/[mwMW@%]/.test(character)) return 0.92;
  return 0.62;
}

export function estimateTextWidthEm(text: string): number {
  let total = 0;
  for (const character of text) total += characterWidthEm(character);
  return total;
}

export interface FitMainStartFontSizeOptions {
  text: string;
  /** Font size in 1080p units as chosen by the user. */
  fontSize1080p: number;
  /** Frame width expressed in 1080p units (1920 for 16:9 landscape). */
  frameWidth1080p?: number;
  minimumFontSize1080p?: number;
}

/** Returns the requested size, reduced just enough that the line stays inside the frame. */
export function fitMainStartFontSize({
  text,
  fontSize1080p,
  frameWidth1080p = MAIN_START_REFERENCE_WIDTH_1080P,
  minimumFontSize1080p = 12,
}: FitMainStartFontSizeOptions): number {
  const widthEm = estimateTextWidthEm(text.trim());
  if (widthEm <= 0) return fontSize1080p;
  const maximumSize = (frameWidth1080p * MAIN_START_TEXT_MAX_WIDTH_RATIO) / widthEm;
  return Math.max(minimumFontSize1080p, Math.min(fontSize1080p, Math.floor(maximumSize * 10) / 10));
}

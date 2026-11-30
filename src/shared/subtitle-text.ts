/**
 * Shared subtitle text helpers. The renderer preview overlay and the Main
 * ASS burn-in both use these so the preview shows exactly how cues wrap
 * in the finished file.
 */

/** Reference canvas width the subtitle-page preview is defined against. */
export const SUBTITLE_WRAP_REFERENCE_WIDTH = 854;
/** Lower bound of the automatic width-derived wrap. */
export const SUBTITLE_WRAP_AUTO_MIN = 8;
/** Bounds of the manual per-line override (same in UI, sanitize and burn-in). */
export const SUBTITLE_WRAP_MANUAL_MIN = 6;
export const SUBTITLE_WRAP_MANUAL_MAX = 60;
/** Safe canonical canvas bounds for cue-specific subtitle placement. */
export const SUBTITLE_CUE_POSITION_MIN_PERCENT = 5;
export const SUBTITLE_CUE_POSITION_MAX_PERCENT = 95;
export const SUBTITLE_CUE_POSITION_NUDGE_PERCENT = 1;
export const SUBTITLE_CUE_POSITION_LARGE_NUDGE_PERCENT = 5;
export const SUBTITLE_WRAP_CHINESE_DEFAULT = 12;
export const SUBTITLE_WRAP_ENGLISH_MIXED_DEFAULT = 20;

const glyphSegmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function glyphs(text: string): string[] {
  return Array.from(glyphSegmenter.segment(text), ({ segment }) => segment);
}

export function splitLongToken(token: string, maxLength: number): string[] {
  const limit = Number.isFinite(maxLength) ? Math.max(1, Math.floor(maxLength)) : SUBTITLE_WRAP_CHINESE_DEFAULT;
  const characters = glyphs(token);
  const parts: string[] = [];
  for (let index = 0; index < characters.length; index += limit)
    parts.push(characters.slice(index, index + limit).join(""));
  return parts;
}

/**
 * Display weights in integer hundredths of a full-width (CJK) advance, so
 * width comparisons never suffer float drift. Latin glyphs use the same ~0.58
 * ratio documented on `isCjkText` / `resolveSubtitleWrapLimit`.
 */
const FULL_WIDTH_WEIGHT = 100;
const HALF_WIDTH_WEIGHT = 58;

/** Full-width: CJK, kana, hangul, CJK/fullwidth punctuation, ideographic space, emoji, ellipsis/dash. */
const FULL_WIDTH_GLYPH =
  /^(?:[ᄀ-ᇿ⺀-㏿㐀-䶿一-鿿ꥠ-꥿가-퟿豈-﫿︰-﹏！-｠￠-￦—―…\u{20000}-\u{3FFFF}]|\p{Extended_Pictographic}|\p{Regional_Indicator})/u;

/** Kinsoku: closing punctuation that must not start a line. */
const NO_LINE_START = new Set(Array.from("，。、！？；：）」』】〉》〕］｝…‥．,.!?;:)]}”’"));
/** Kinsoku: opening brackets that must not end a line. */
const NO_LINE_END = new Set(Array.from("（「『【〈《〔［｛([{“‘"));

function isFullWidthGlyph(glyph: string): boolean {
  return FULL_WIDTH_GLYPH.test(glyph);
}

function glyphWeight(glyph: string): number {
  return isFullWidthGlyph(glyph) ? FULL_WIDTH_WEIGHT : HALF_WIDTH_WEIGHT;
}

function textWeight(parts: string[]): number {
  return parts.reduce((sum, glyph) => sum + glyphWeight(glyph), 0);
}

/**
 * True when full-width glyphs make up at least half of the weighted width of
 * the non-space glyphs. Pure CJK is always true, pure Latin always false.
 */
export function isCjkDominantText(text: string): boolean {
  let full = 0;
  let half = 0;
  for (const glyph of glyphs(text)) {
    if (isFullWidthGlyph(glyph)) full += FULL_WIDTH_WEIGHT;
    else if (!/^\s/.test(glyph)) half += HALF_WIDTH_WEIGHT;
  }
  return full > 0 && full >= half;
}

interface WrapAtom {
  text: string;
  width: number;
  first: string;
  last: string;
}

function makeAtom(parts: string[]): WrapAtom {
  return { text: parts.join(""), width: textWeight(parts), first: parts[0], last: parts[parts.length - 1] };
}

/**
 * Smallest unbreakable pieces of a word: every full-width glyph on its own,
 * and each run of consecutive half-width glyphs (iPhone, 2026, "word,") as
 * one atom. A run wider than the line is split by capacity as a last resort.
 */
function atomizeWord(word: string[], capacity: number): WrapAtom[] {
  const atoms: WrapAtom[] = [];
  let run: string[] = [];
  const flushRun = () => {
    if (!run.length) return;
    let chunk: string[] = [];
    let chunkWidth = 0;
    for (const glyph of run) {
      const width = glyphWeight(glyph);
      if (chunk.length && chunkWidth + width > capacity) {
        atoms.push(makeAtom(chunk));
        chunk = [];
        chunkWidth = 0;
      }
      chunk.push(glyph);
      chunkWidth += width;
    }
    atoms.push(makeAtom(chunk));
    run = [];
  };
  for (const glyph of word) {
    if (isFullWidthGlyph(glyph)) {
      flushRun();
      atoms.push(makeAtom([glyph]));
    } else run.push(glyph);
  }
  flushRun();
  return atoms;
}

/**
 * Break one over-long word into lines of weighted width <= capacity.
 * Kinsoku rule (pull-down only, never exceeds the limit): when the break
 * would put a no-start glyph at the next line start, or leave a no-end
 * opening bracket at this line end, the previous atom(s) move down to the
 * next line together with it. Only if the line holds a single atom (nothing
 * to pull) does a no-start glyph stay on the line, overflowing by that glyph.
 */
function breakWord(word: string[], capacity: number): string[] {
  const atoms = atomizeWord(word, capacity);
  const lines: string[] = [];
  let start = 0;
  while (start < atoms.length) {
    let width = 0;
    let end = start;
    while (end < atoms.length && width + atoms[end].width <= capacity) width += atoms[end++].width;
    if (end === start) end += 1;
    if (end < atoms.length) {
      const bad = (at: number) => NO_LINE_START.has(atoms[at].first) || NO_LINE_END.has(atoms[at - 1].last);
      let candidate = end;
      while (candidate > start + 1 && bad(candidate)) candidate -= 1;
      if (!bad(candidate)) end = candidate;
      else if (NO_LINE_START.has(atoms[end].first)) end += 1;
    }
    lines.push(
      atoms
        .slice(start, end)
        .map((atom) => atom.text)
        .join(""),
    );
    start = end;
  }
  return lines;
}

/**
 * Wrap by weighted display width. `maxCharacters` is in units of the cue's
 * dominant script: one full-width advance for CJK-dominant text, one Latin
 * advance otherwise (so pure CJK and pure Latin text wrap by plain glyph
 * count exactly as before). Mixed text is measured with real weights.
 * Only ASCII space/tab runs collapse to one space; U+3000 is preserved.
 */
export function wrapSubtitleText(text: string, maxCharacters: number): string[] {
  const limit = Number.isFinite(maxCharacters) ? Math.max(4, Math.floor(maxCharacters)) : SUBTITLE_WRAP_CHINESE_DEFAULT;
  const unit = isCjkDominantText(text) ? FULL_WIDTH_WEIGHT : HALF_WIDTH_WEIGHT;
  const capacity = limit * unit;
  const explicit = text.replace(/\r/g, "").split("\n");
  const result: string[] = [];
  for (const paragraph of explicit) {
    if (!paragraph) {
      result.push("");
      continue;
    }
    const tokens: string[] = [];
    for (const word of paragraph.split(/[ \t\f\v]+/)) {
      if (!word) continue;
      const wordGlyphs = glyphs(word);
      if (textWeight(wordGlyphs) <= capacity) tokens.push(word);
      else tokens.push(...breakWord(wordGlyphs, capacity));
    }
    let line = "";
    let lineWidth = 0;
    for (const token of tokens) {
      const tokenWidth = textWeight(glyphs(token));
      if (line && lineWidth + unit + tokenWidth <= capacity) {
        line = `${line} ${token}`;
        lineWidth += unit + tokenWidth;
      } else {
        if (line) result.push(line);
        line = token;
        lineWidth = tokenWidth;
      }
    }
    if (line) result.push(line);
  }
  return result.length ? result : [""];
}

/** CJK glyphs are full-width; latin glyphs average ~0.58 of a CJK advance. */
export function isCjkText(text: string): boolean {
  return /[぀-ヿ㐀-䶿一-鿿豈-﫿]/.test(text);
}

/** CJK-dominant cues (by weighted width) use 12; Latin-dominant cues use 20. */
export function defaultSubtitleLineWidth(text: string): number {
  return isCjkDominantText(text) ? SUBTITLE_WRAP_CHINESE_DEFAULT : SUBTITLE_WRAP_ENGLISH_MIXED_DEFAULT;
}

/**
 * Cue-specific width wins, then the optional global bulk override. Otherwise
 * use the explicit v0.60 text-language defaults rather than frame heuristics.
 */
export function resolveCueSubtitleWrapLimit(
  cueOverride: number | undefined,
  globalOverride: number | undefined,
  text: string,
): number {
  const candidate = cueOverride ?? globalOverride ?? defaultSubtitleLineWidth(text);
  return Math.max(SUBTITLE_WRAP_MANUAL_MIN, Math.min(SUBTITLE_WRAP_MANUAL_MAX, Math.floor(candidate)));
}

/**
 * Preview overlay anchor matching the burned ASS anchor for the same
 * vertical position: TOP grows down, BOTTOM grows up, MIDDLE stays centered.
 * Thresholds mirror the burn-in position mapping so multi-line blocks drift
 * the same way on screen and in the file.
 */
export function overlayAnchorForPosition(verticalPositionPercent: number): "TOP" | "MIDDLE" | "BOTTOM" {
  if (verticalPositionPercent < 38) return "TOP";
  if (verticalPositionPercent > 64) return "BOTTOM";
  return "MIDDLE";
}

/** Subtitle style values are authored on the same 854x480 canvas used by the UI. */
export function subtitleFrameFontSize(fontSizePx: number, frameHeight: number): number {
  return Math.max(12, Math.round((fontSizePx * frameHeight) / 480));
}

export function subtitleFrameOutlineWidth(outlineWidthPx: number, frameHeight: number): number {
  return Math.max(0, Math.round((outlineWidthPx * frameHeight) / 480));
}

export function subtitleFrameShadowSize(fontSizePx: number, frameHeight: number): number {
  return Math.max(1, Math.round(subtitleFrameFontSize(fontSizePx, frameHeight) * 0.035));
}

export interface ResolvedSubtitleCuePosition {
  xPercent: number;
  yPercent: number;
  xPx: number;
  yPx: number;
  anchor: "TOP" | "MIDDLE" | "BOTTOM";
}

/**
 * Single position resolver used by both the responsive preview and final ASS.
 * Missing cue coordinates are deliberately identical to the pre-v0.71 output.
 */
export function resolveSubtitleCuePosition(
  cuePosition: { xPercent: number; yPercent: number } | undefined,
  globalVerticalPositionPercent: number,
  frameWidth: number,
  frameHeight: number,
): ResolvedSubtitleCuePosition {
  const clamp = (value: number) =>
    Math.max(SUBTITLE_CUE_POSITION_MIN_PERCENT, Math.min(SUBTITLE_CUE_POSITION_MAX_PERCENT, value));
  const xPercent = cuePosition ? clamp(cuePosition.xPercent) : 50;
  const yPercent = cuePosition ? clamp(cuePosition.yPercent) : clamp(globalVerticalPositionPercent);
  return {
    xPercent,
    yPercent,
    xPx: Math.round((xPercent / 100) * frameWidth),
    yPx: Math.round((yPercent / 100) * frameHeight),
    anchor: overlayAnchorForPosition(yPercent),
  };
}

export type SubtitleCueNudgeDirection = "UP" | "DOWN" | "LEFT" | "RIGHT";

export function nudgeSubtitleCuePosition(
  cuePosition: { xPercent: number; yPercent: number } | undefined,
  globalVerticalPositionPercent: number,
  direction: SubtitleCueNudgeDirection,
  largeStep = false,
): { xPercent: number; yPercent: number } {
  const current = resolveSubtitleCuePosition(cuePosition, globalVerticalPositionPercent, 100, 100);
  const step = largeStep ? SUBTITLE_CUE_POSITION_LARGE_NUDGE_PERCENT : SUBTITLE_CUE_POSITION_NUDGE_PERCENT;
  const xPercent = current.xPercent + (direction === "LEFT" ? -step : direction === "RIGHT" ? step : 0);
  const yPercent = current.yPercent + (direction === "UP" ? -step : direction === "DOWN" ? step : 0);
  return {
    xPercent: Math.max(SUBTITLE_CUE_POSITION_MIN_PERCENT, Math.min(SUBTITLE_CUE_POSITION_MAX_PERCENT, xPercent)),
    yPercent: Math.max(SUBTITLE_CUE_POSITION_MIN_PERCENT, Math.min(SUBTITLE_CUE_POSITION_MAX_PERCENT, yPercent)),
  };
}

/**
 * Effective per-line character limit. A manual override (already clamped to
 * 6–60 by UI/sanitize) wins; otherwise derive from the frame width and font
 * size exactly as before, so older styles render identically.
 */
export function resolveSubtitleWrapLimit(
  maxCharactersPerLine: number | undefined,
  width: number,
  fontSize: number,
  cjk: boolean,
): number {
  if (maxCharactersPerLine !== undefined) {
    const manual = Math.floor(maxCharactersPerLine);
    if (Number.isFinite(manual)) return Math.max(SUBTITLE_WRAP_MANUAL_MIN, Math.min(SUBTITLE_WRAP_MANUAL_MAX, manual));
  }
  return Math.max(SUBTITLE_WRAP_AUTO_MIN, Math.floor((width * 0.82) / (fontSize * (cjk ? 1 : 0.58))));
}

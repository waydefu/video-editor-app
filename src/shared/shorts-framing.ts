import type { ShortsFraming } from "./domain";

export const SHORTS_FRAMING_MIN_SCALE_PERCENT = 25;
export const SHORTS_FRAMING_MAX_SCALE_PERCENT = 400;
/** Offsets are fractions of the canvas size, so the frame can never be pushed fully off-screen. */
export const SHORTS_FRAMING_MAX_OFFSET_PERCENT = 100;

export const DEFAULT_SHORTS_FRAMING: ShortsFraming = { scalePercent: 100, offsetXPercent: 0, offsetYPercent: 0 };

function finite(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function round(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function clampShortsFraming(raw: Partial<ShortsFraming> | undefined): ShortsFraming {
  const scale = Math.min(
    SHORTS_FRAMING_MAX_SCALE_PERCENT,
    Math.max(SHORTS_FRAMING_MIN_SCALE_PERCENT, finite(raw?.scalePercent, 100)),
  );
  const limit = SHORTS_FRAMING_MAX_OFFSET_PERCENT;
  return {
    scalePercent: round(scale),
    offsetXPercent: round(Math.min(limit, Math.max(-limit, finite(raw?.offsetXPercent, 0)))),
    offsetYPercent: round(Math.min(limit, Math.max(-limit, finite(raw?.offsetYPercent, 0)))),
  };
}

export function isDefaultShortsFraming(framing: ShortsFraming | undefined): boolean {
  if (!framing) return true;
  const clamped = clampShortsFraming(framing);
  return clamped.scalePercent === 100 && clamped.offsetXPercent === 0 && clamped.offsetYPercent === 0;
}

/** Normalised framing to send to the renderer; undefined means "keep the default fit". */
export function normalizeShortsFraming(raw: unknown): ShortsFraming | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const clamped = clampShortsFraming(raw as Partial<ShortsFraming>);
  return isDefaultShortsFraming(clamped) ? undefined : clamped;
}

export interface FramingSize {
  width: number;
  height: number;
}

export interface FramingRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Size of the source when fitted inside the canvas (the default, 100 %). */
export function fittedSourceSize(source: FramingSize, canvas: FramingSize): FramingSize {
  const factor = Math.min(canvas.width / source.width, canvas.height / source.height);
  return { width: source.width * factor, height: source.height * factor };
}

/** Where the foreground video sits inside the canvas, in canvas units (may exceed the canvas). */
export function framingRect(source: FramingSize, canvas: FramingSize, framing: ShortsFraming): FramingRect {
  const value = clampShortsFraming(framing);
  const fitted = fittedSourceSize(source, canvas);
  const width = fitted.width * (value.scalePercent / 100);
  const height = fitted.height * (value.scalePercent / 100);
  const centerX = canvas.width / 2 + (value.offsetXPercent / 100) * canvas.width;
  const centerY = canvas.height / 2 + (value.offsetYPercent / 100) * canvas.height;
  return { left: centerX - width / 2, top: centerY - height / 2, width, height };
}

export type FramingCorner = "nw" | "ne" | "sw" | "se";

/**
 * Dragging a corner scales the video uniformly around the opposite corner, which stays put.
 * The aspect ratio of the source is always preserved.
 */
export function framingFromCornerDrag(
  source: FramingSize,
  canvas: FramingSize,
  start: ShortsFraming,
  corner: FramingCorner,
  pointer: { x: number; y: number },
): ShortsFraming {
  const rect = framingRect(source, canvas, start);
  const fitted = fittedSourceSize(source, canvas);
  const anchorX = corner === "nw" || corner === "sw" ? rect.left + rect.width : rect.left;
  const anchorY = corner === "nw" || corner === "ne" ? rect.top + rect.height : rect.top;
  const signX = corner === "nw" || corner === "sw" ? -1 : 1;
  const signY = corner === "nw" || corner === "ne" ? -1 : 1;
  const reachX = Math.max(0, (pointer.x - anchorX) * signX);
  const reachY = Math.max(0, (pointer.y - anchorY) * signY);
  const scale = Math.min(
    SHORTS_FRAMING_MAX_SCALE_PERCENT / 100,
    Math.max(SHORTS_FRAMING_MIN_SCALE_PERCENT / 100, Math.max(reachX / fitted.width, reachY / fitted.height)),
  );
  const width = fitted.width * scale;
  const height = fitted.height * scale;
  const centerX = anchorX + (signX * width) / 2;
  const centerY = anchorY + (signY * height) / 2;
  return clampShortsFraming({
    scalePercent: scale * 100,
    offsetXPercent: ((centerX - canvas.width / 2) / canvas.width) * 100,
    offsetYPercent: ((centerY - canvas.height / 2) / canvas.height) * 100,
  });
}

/** Moves the whole frame by a pointer delta given in canvas units. */
export function framingFromMove(
  canvas: FramingSize,
  start: ShortsFraming,
  delta: { x: number; y: number },
): ShortsFraming {
  return clampShortsFraming({
    scalePercent: start.scalePercent,
    offsetXPercent: start.offsetXPercent + (delta.x / canvas.width) * 100,
    offsetYPercent: start.offsetYPercent + (delta.y / canvas.height) * 100,
  });
}

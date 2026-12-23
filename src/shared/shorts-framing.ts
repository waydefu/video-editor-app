import type { ShortsFraming } from "./domain";

export const SHORTS_FRAME_MIN_SIZE_PERCENT = 20;

export const DEFAULT_SHORTS_FRAMING: ShortsFraming = {
  mode: "FIT_BLUR",
  centerXPercent: 50,
  centerYPercent: 50,
  sizePercent: 100,
};

/** Accepts any stored or received value; whatever is missing or invalid falls back to the default. */
export function normalizeShortsFraming(value: unknown): ShortsFraming {
  const raw = (value ?? {}) as Partial<ShortsFraming>;
  const clamp = (input: unknown, min: number, max: number, fallback: number) =>
    typeof input === "number" && Number.isFinite(input)
      ? Math.round(Math.min(max, Math.max(min, input)) * 100) / 100
      : fallback;
  return {
    mode: raw.mode === "CROP" ? "CROP" : "FIT_BLUR",
    centerXPercent: clamp(raw.centerXPercent, 0, 100, 50),
    centerYPercent: clamp(raw.centerYPercent, 0, 100, 50),
    sizePercent: clamp(raw.sizePercent, SHORTS_FRAME_MIN_SIZE_PERCENT, 100, 100),
  };
}

export interface ShortsCropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type ShortsFrameHandle = "move" | "nw" | "ne" | "sw" | "se";

/** Width of the largest 9:16 rectangle inside the picture. */
const fullFrameWidth = (sourceWidth: number, sourceHeight: number) => Math.min(sourceWidth, (sourceHeight * 9) / 16);

const clampTo = (value: number, max: number) => Math.max(0, Math.min(max, value));

/** The frame in pixels of a picture of this size; the FFmpeg crop cuts the same rectangle. */
export function shortsCropRect(framing: ShortsFraming, sourceWidth: number, sourceHeight: number): ShortsCropRect {
  const w = fullFrameWidth(sourceWidth, sourceHeight) * (framing.sizePercent / 100);
  const h = (w * 16) / 9;
  return {
    x: clampTo((sourceWidth * framing.centerXPercent) / 100 - w / 2, sourceWidth - w),
    y: clampTo((sourceHeight * framing.centerYPercent) / 100 - h / 2, sourceHeight - h),
    w,
    h,
  };
}

function framingFromRect(rect: ShortsCropRect, sourceWidth: number, sourceHeight: number): ShortsFraming {
  return normalizeShortsFraming({
    mode: "CROP",
    centerXPercent: ((rect.x + rect.w / 2) / sourceWidth) * 100,
    centerYPercent: ((rect.y + rect.h / 2) / sourceHeight) * 100,
    sizePercent: (rect.w / fullFrameWidth(sourceWidth, sourceHeight)) * 100,
  });
}

/**
 * The frame after dragging `handle` by (dx, dy) source pixels. "move" keeps the size; a corner keeps 9:16 and
 * the opposite corner, and follows whichever direction the pointer moved further.
 */
export function dragShortsFrame(
  start: ShortsCropRect,
  handle: ShortsFrameHandle,
  dx: number,
  dy: number,
  sourceWidth: number,
  sourceHeight: number,
): ShortsFraming {
  if (handle === "move") {
    const moved = {
      ...start,
      x: clampTo(start.x + dx, sourceWidth - start.w),
      y: clampTo(start.y + dy, sourceHeight - start.h),
    };
    return framingFromRect(moved, sourceWidth, sourceHeight);
  }
  const left = handle === "nw" || handle === "sw";
  const top = handle === "nw" || handle === "ne";
  const anchorX = left ? start.x + start.w : start.x;
  const anchorY = top ? start.y + start.h : start.y;
  const full = fullFrameWidth(sourceWidth, sourceHeight);
  const maxW = Math.min(
    full,
    left ? anchorX : sourceWidth - anchorX,
    ((top ? anchorY : sourceHeight - anchorY) * 9) / 16,
  );
  const growX = left ? -dx : dx;
  const growY = ((top ? -dy : dy) * 9) / 16;
  const wanted = start.w + (Math.abs(growX) >= Math.abs(growY) ? growX : growY);
  const w = Math.max((full * SHORTS_FRAME_MIN_SIZE_PERCENT) / 100, Math.min(maxW, wanted));
  const h = (w * 16) / 9;
  return framingFromRect(
    { x: left ? anchorX - w : anchorX, y: top ? anchorY - h : anchorY, w, h },
    sourceWidth,
    sourceHeight,
  );
}

/**
 * `next`, keeping the saved centre on an axis where this picture shows no difference. A frame that fills an upright
 * clip cannot move sideways there, but its centre still places the frame in the landscape clips.
 */
export function keepUnseenCentre(
  next: ShortsFraming,
  saved: ShortsFraming,
  sourceWidth: number,
  sourceHeight: number,
): ShortsFraming {
  const wanted = shortsCropRect(next, sourceWidth, sourceHeight);
  const kept = shortsCropRect({ ...saved, sizePercent: next.sizePercent }, sourceWidth, sourceHeight);
  // Percentages are saved with two decimals, so smaller differences are rounding.
  const same = (left: number, right: number, whole: number) => Math.abs(left - right) <= whole * 0.0001;
  return {
    ...next,
    centerXPercent: same(wanted.x, kept.x, sourceWidth) ? saved.centerXPercent : next.centerXPercent,
    centerYPercent: same(wanted.y, kept.y, sourceHeight) ? saved.centerYPercent : next.centerYPercent,
  };
}

/** The frame made larger or smaller around its own centre, for the keyboard. */
export function resizeShortsFrame(
  framing: ShortsFraming,
  deltaPercent: number,
  sourceWidth: number,
  sourceHeight: number,
): ShortsFraming {
  const next = normalizeShortsFraming({ ...framing, sizePercent: framing.sizePercent + deltaPercent });
  return framingFromRect(shortsCropRect(next, sourceWidth, sourceHeight), sourceWidth, sourceHeight);
}

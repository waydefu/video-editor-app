import { describe, expect, it } from "vitest";
import {
  clampShortsFraming,
  DEFAULT_SHORTS_FRAMING,
  fittedSourceSize,
  framingFromCornerDrag,
  framingFromMove,
  framingRect,
  isDefaultShortsFraming,
  normalizeShortsFraming,
} from "../../src/shared/shorts-framing";

const canvas = { width: 180, height: 320 };
const source = { width: 1920, height: 1080 };

describe("Shorts framing", () => {
  it("treats the default fit and junk input as 'no framing'", () => {
    expect(normalizeShortsFraming(undefined)).toBeUndefined();
    expect(normalizeShortsFraming("x")).toBeUndefined();
    expect(normalizeShortsFraming({ ...DEFAULT_SHORTS_FRAMING })).toBeUndefined();
    expect(normalizeShortsFraming({ scalePercent: Number.NaN, offsetXPercent: "a" })).toBeUndefined();
    expect(isDefaultShortsFraming(undefined)).toBe(true);
  });

  it("clamps scale and offsets to safe limits", () => {
    expect(clampShortsFraming({ scalePercent: 9999, offsetXPercent: 500, offsetYPercent: -500 })).toEqual({
      scalePercent: 400,
      offsetXPercent: 100,
      offsetYPercent: -100,
    });
    expect(clampShortsFraming({ scalePercent: 1 }).scalePercent).toBe(25);
  });

  it("fits a landscape source to the canvas width by default", () => {
    const fitted = fittedSourceSize(source, canvas);
    expect(fitted.width).toBeCloseTo(180);
    expect(fitted.height).toBeCloseTo(101.25);
    const rect = framingRect(source, canvas, DEFAULT_SHORTS_FRAMING);
    expect(rect.left).toBeCloseTo(0);
    expect(rect.top).toBeCloseTo((320 - 101.25) / 2);
  });

  it("moves by canvas-relative deltas", () => {
    const moved = framingFromMove(canvas, DEFAULT_SHORTS_FRAMING, { x: 18, y: -32 });
    expect(moved.offsetXPercent).toBeCloseTo(10);
    expect(moved.offsetYPercent).toBeCloseTo(-10);
  });

  it("scales uniformly around the opposite corner when a corner is dragged", () => {
    const start = DEFAULT_SHORTS_FRAMING;
    const before = framingRect(source, canvas, start);
    // Drag the south-east corner outwards so the width becomes 1.5x; the north-west corner must stay put.
    const next = framingFromCornerDrag(source, canvas, start, "se", {
      x: before.left + before.width * 1.5,
      y: before.top + before.height * 1.5,
    });
    const after = framingRect(source, canvas, next);
    expect(next.scalePercent).toBeCloseTo(150);
    expect(after.left).toBeCloseTo(before.left);
    expect(after.top).toBeCloseTo(before.top);
    expect(after.width / after.height).toBeCloseTo(source.width / source.height);
  });

  it("keeps the south-east corner fixed when dragging the north-west corner", () => {
    const start = clampShortsFraming({ scalePercent: 100, offsetXPercent: 0, offsetYPercent: 0 });
    const before = framingRect(source, canvas, start);
    const next = framingFromCornerDrag(source, canvas, start, "nw", {
      x: before.left + before.width - before.width * 0.5,
      y: before.top + before.height - before.height * 0.5,
    });
    const after = framingRect(source, canvas, next);
    expect(next.scalePercent).toBeCloseTo(50);
    expect(after.left + after.width).toBeCloseTo(before.left + before.width);
    expect(after.top + after.height).toBeCloseTo(before.top + before.height);
  });

  it("never lets a corner drag invert or exceed the scale limits", () => {
    const tiny = framingFromCornerDrag(source, canvas, DEFAULT_SHORTS_FRAMING, "se", { x: -500, y: -500 });
    expect(tiny.scalePercent).toBe(25);
    const huge = framingFromCornerDrag(source, canvas, DEFAULT_SHORTS_FRAMING, "se", { x: 99999, y: 99999 });
    expect(huge.scalePercent).toBe(400);
  });
});

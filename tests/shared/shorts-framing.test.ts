import { describe, expect, it } from "vitest";
import type { ShortsFraming } from "../../src/shared/domain";
import {
  DEFAULT_SHORTS_FRAMING,
  dragShortsFrame,
  keepUnseenCentre,
  normalizeShortsFraming,
  resizeShortsFrame,
  shortsCropRect,
} from "../../src/shared/shorts-framing";

const crop = (patch: Partial<ShortsFraming> = {}): ShortsFraming => ({
  ...DEFAULT_SHORTS_FRAMING,
  mode: "CROP",
  ...patch,
});

describe("Shorts framing", () => {
  it("turns invalid stored values into usable ones", () => {
    for (const invalid of [undefined, null, "CROP", 3, [], {}])
      expect(normalizeShortsFraming(invalid)).toEqual(DEFAULT_SHORTS_FRAMING);
    expect(normalizeShortsFraming({ mode: "X", sizePercent: 5, centerXPercent: 200, centerYPercent: "a" })).toEqual({
      mode: "FIT_BLUR",
      centerXPercent: 100,
      centerYPercent: 50,
      sizePercent: 20,
    });
    expect(normalizeShortsFraming(crop({ centerXPercent: 33.33333, sizePercent: NaN }))).toEqual(
      crop({ centerXPercent: 33.33 }),
    );
  });

  it("keeps the frame 9:16 and inside any source shape", () => {
    for (const [width, height] of [
      [1920, 1080],
      [1080, 1920],
      [1440, 1080],
      [900, 2000],
    ])
      for (const centre of [0, 50, 100]) {
        const rect = shortsCropRect(
          crop({ centerXPercent: centre, centerYPercent: centre, sizePercent: 80 }),
          width,
          height,
        );
        expect(rect.w / rect.h).toBeCloseTo(9 / 16);
        expect(Math.min(rect.x, rect.y)).toBeGreaterThanOrEqual(0);
        expect(rect.x + rect.w).toBeLessThanOrEqual(width + 0.001);
        expect(rect.y + rect.h).toBeLessThanOrEqual(height + 0.001);
      }
    expect(shortsCropRect(crop(), 1080, 1920)).toEqual({ x: 0, y: 0, w: 1080, h: 1920 });
  });

  it("moves the frame and stops at the edges", () => {
    const start = shortsCropRect(crop(), 1920, 1080);
    expect(dragShortsFrame(start, "move", 192, 50, 1920, 1080)).toEqual(crop({ centerXPercent: 60 }));
    const atEdge = shortsCropRect(dragShortsFrame(start, "move", 9_999, 0, 1920, 1080), 1920, 1080);
    expect(atEdge.x + atEdge.w).toBeCloseTo(1920, 0);
  });

  it.each([
    ["nw", 1, 1],
    ["ne", -1, 1],
    ["sw", 1, -1],
    ["se", -1, -1],
  ] as const)("resizes from the %s corner around the opposite one, by either direction", (handle, inX, inY) => {
    const start = shortsCropRect(crop(), 1920, 1080);
    for (const [dx, dy] of [
      [inX * 121.5, 0],
      [0, inY * 216],
    ]) {
      const next = shortsCropRect(dragShortsFrame(start, handle, dx, dy, 1920, 1080), 1920, 1080);
      expect(next.w).toBeCloseTo(start.w * 0.8, 0);
      expect(inX > 0 ? next.x + next.w : next.x).toBeCloseTo(inX > 0 ? start.x + start.w : start.x, 0);
      expect(inY > 0 ? next.y + next.h : next.y).toBeCloseTo(inY > 0 ? start.y + start.h : start.y, 0);
    }
    expect(dragShortsFrame(start, handle, inX * 5_000, inY * 5_000, 1920, 1080).sizePercent).toBe(20);
    expect(dragShortsFrame(start, handle, inX * -5_000, inY * -5_000, 1920, 1080).sizePercent).toBe(100);
  });

  it("keeps the saved centre only where the picture shows no difference", () => {
    const saved = crop({ centerXPercent: 70, centerYPercent: 30 });
    expect(keepUnseenCentre(crop(), saved, 1080, 1920)).toEqual(saved);
    expect(keepUnseenCentre(crop({ centerXPercent: 60 }), saved, 1920, 1080)).toEqual(
      crop({ centerXPercent: 60, centerYPercent: 30 }),
    );
    const smaller = crop({ centerXPercent: 45, centerYPercent: 55, sizePercent: 50 });
    expect(keepUnseenCentre(smaller, saved, 1080, 1920)).toEqual(smaller);
  });

  it("resizes around the centre from the keyboard", () => {
    const framing = crop({ centerXPercent: 40, sizePercent: 60 });
    expect(resizeShortsFrame(framing, -2, 1920, 1080)).toEqual({ ...framing, sizePercent: 58 });
    expect(resizeShortsFrame(crop({ centerXPercent: 2, sizePercent: 20 }), 100, 1920, 1080)).toEqual(
      crop({ centerXPercent: 15.82 }),
    );
  });
});

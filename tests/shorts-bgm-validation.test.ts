import { describe, expect, it } from "vitest";
import { validateShortsBgm } from "../src/shared/shorts-bgm";

const project = { bgmTracks: [{ id: "t1" }] } as Parameters<typeof validateShortsBgm>[1];
const shorts = (shortsBgm: unknown) => ({ purpose: "SHORTS", shortsBgm }) as Parameters<typeof validateShortsBgm>[0];

describe("Shorts BGM request validation", () => {
  it("accepts absence and a valid choice (volume rounded)", () => {
    expect(validateShortsBgm({ purpose: "SHORTS" }, project)).toBeUndefined();
    expect(validateShortsBgm(shorts({ trackId: "t1", volumePercent: 33.6 }), project)).toEqual({
      trackId: "t1",
      volumePercent: 34,
    });
    expect(validateShortsBgm(shorts({ trackId: "t1", volumePercent: 0 }), project)?.volumePercent).toBe(0);
  });

  it("rejects an unknown track with a Traditional Chinese error", () => {
    expect(() => validateShortsBgm(shorts({ trackId: "nope", volumePercent: 30 }), project)).toThrow(
      "找不到 Shorts 指定的背景配樂",
    );
    expect(() => validateShortsBgm(shorts({ trackId: "", volumePercent: 30 }), project)).toThrow("曲目無效");
    expect(() => validateShortsBgm(shorts({ trackId: 5, volumePercent: 30 }), project)).toThrow("曲目無效");
  });

  it("rejects bad volumes and malformed values", () => {
    for (const volumePercent of [-1, 301, Number.NaN, Infinity, "30", undefined])
      expect(() => validateShortsBgm(shorts({ trackId: "t1", volumePercent }), project)).toThrow("音量無效");
    for (const bad of [null, "t1", [], 3]) expect(() => validateShortsBgm(shorts(bad), project)).toThrow("格式無效");
  });

  it("is only allowed for SHORTS", () => {
    expect(() =>
      validateShortsBgm({ purpose: "CONCAT", shortsBgm: { trackId: "t1", volumePercent: 30 } }, project),
    ).toThrow("只有 Shorts");
  });
});

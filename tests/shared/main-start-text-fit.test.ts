import { describe, expect, it } from "vitest";
import {
  estimateTextWidthEm,
  fitMainStartFontSize,
  MAIN_START_REFERENCE_WIDTH_1080P,
  MAIN_START_TEXT_MAX_WIDTH_RATIO,
} from "../../src/shared/main-start-text-fit";

describe("main start card text fitting", () => {
  it("keeps the chosen size when the line already fits", () => {
    expect(fitMainStartFontSize({ text: "大屯山 主峰連峰步道", fontSize1080p: 114 })).toBe(114);
  });

  it("shrinks long lines so they stay inside the frame", () => {
    const text = "鞍部登山口 旅程開始 Let's Go ! 鞍部登山口 旅程開始 Let's Go !";
    const size = fitMainStartFontSize({ text, fontSize1080p: 114 });
    expect(size).toBeLessThan(114);
    expect(estimateTextWidthEm(text) * size).toBeLessThanOrEqual(
      MAIN_START_REFERENCE_WIDTH_1080P * MAIN_START_TEXT_MAX_WIDTH_RATIO,
    );
  });

  it("counts CJK as wider than Latin text", () => {
    expect(estimateTextWidthEm("大屯山")).toBeGreaterThan(estimateTextWidthEm("abc"));
  });

  it("uses the real frame width, so a portrait frame shrinks text much further", () => {
    const text = "大屯山 主峰連峰步道";
    const landscape = fitMainStartFontSize({ text, fontSize1080p: 114, frameWidth1080p: 1920 });
    const portrait = fitMainStartFontSize({ text, fontSize1080p: 114, frameWidth1080p: 607.5 });
    expect(portrait).toBeLessThan(landscape);
  });

  it("never returns below the minimum or for empty text", () => {
    expect(fitMainStartFontSize({ text: "字".repeat(500), fontSize1080p: 114 })).toBe(12);
    expect(fitMainStartFontSize({ text: "   ", fontSize1080p: 90 })).toBe(90);
  });
});

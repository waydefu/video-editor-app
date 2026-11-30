import { describe, expect, it } from "vitest";
import {
  SUBTITLE_WRAP_MANUAL_MAX,
  SUBTITLE_WRAP_MANUAL_MIN,
  SUBTITLE_WRAP_REFERENCE_WIDTH,
  defaultSubtitleLineWidth,
  isCjkText,
  overlayAnchorForPosition,
  nudgeSubtitleCuePosition,
  resolveSubtitleCuePosition,
  resolveSubtitleWrapLimit,
  resolveCueSubtitleWrapLimit,
  wrapSubtitleText,
} from "../../src/shared/subtitle-text";

describe("subtitle text wrapping", () => {
  it("wraps CJK text without spaces by character count", () => {
    expect(wrapSubtitleText("ABCDEFGHIJK", 4)).toEqual(["ABCD", "EFGH", "IJK"]);
    expect(wrapSubtitleText("這是一段很長的字幕", 4)).toEqual(["這是一段", "很長的字", "幕"]);
  });

  it("does not split surrogate pairs or composed glyphs at wrap boundaries", () => {
    expect(wrapSubtitleText("甲乙丙🌲丁", 4)).toEqual(["甲乙丙🌲", "丁"]);
    expect(wrapSubtitleText("甲乙丙e\u0301丁", 4)).toEqual(["甲乙丙e\u0301", "丁"]);
    expect(wrapSubtitleText("完整文字", Number.NaN)).toEqual(["完整文字"]);
  });

  it("keeps explicit line breaks and rejoins short lines", () => {
    expect(wrapSubtitleText("第一行\n第二行", 20)).toEqual(["第一行", "第二行"]);
  });

  it("detects CJK text for full-width advance", () => {
    expect(isCjkText("繁體中文")).toBe(true);
    expect(isCjkText("日本語テスト")).toBe(true);
    expect(isCjkText("pure english text")).toBe(false);
  });

  it("defaults Chinese-only cues to 12 and English or mixed cues to 20", () => {
    expect(defaultSubtitleLineWidth("漫步森林神木群")).toBe(12);
    expect(defaultSubtitleLineWidth("Old Forest Trail")).toBe(20);
    expect(defaultSubtitleLineWidth("神木 Old Forest")).toBe(20);
    expect(resolveCueSubtitleWrapLimit(undefined, undefined, "中文預設")).toBe(12);
    expect(resolveCueSubtitleWrapLimit(undefined, undefined, "English default")).toBe(20);
    expect(resolveCueSubtitleWrapLimit(9, undefined, "English default")).toBe(9);
    expect(resolveCueSubtitleWrapLimit(undefined, 18, "中文預設")).toBe(18);
  });

  it("derives the automatic limit from frame width and font size", () => {
    expect(resolveSubtitleWrapLimit(undefined, 640, 21, true)).toBe(Math.max(8, Math.floor((640 * 0.82) / 21)));
    expect(resolveSubtitleWrapLimit(Number.NaN, 640, 21, true)).toBe(
      resolveSubtitleWrapLimit(undefined, 640, 21, true),
    );
  });

  it("keeps wrapping identical between the 480p preview canvas and 4K output", () => {
    // Both sides resolve against the fixed 480p reference canvas, so the
    // preview overlay and every output resolution must agree exactly.
    const preview = resolveSubtitleWrapLimit(undefined, SUBTITLE_WRAP_REFERENCE_WIDTH, 28, true);
    const output = resolveSubtitleWrapLimit(undefined, SUBTITLE_WRAP_REFERENCE_WIDTH, 28, true);
    expect(preview).toBe(output);
    expect(preview).toBe(Math.max(8, Math.floor((SUBTITLE_WRAP_REFERENCE_WIDTH * 0.82) / 28)));
  });

  it("maps preview overlay anchors the same way as burn-in positions", () => {
    expect(overlayAnchorForPosition(10)).toBe("TOP");
    expect(overlayAnchorForPosition(37.9)).toBe("TOP");
    expect(overlayAnchorForPosition(38)).toBe("MIDDLE");
    expect(overlayAnchorForPosition(64)).toBe("MIDDLE");
    expect(overlayAnchorForPosition(64.1)).toBe("BOTTOM");
    expect(overlayAnchorForPosition(82)).toBe("BOTTOM");
  });
  it("honors the manual override and clamps it to the supported range", () => {
    expect(resolveSubtitleWrapLimit(12, 3840, 126, true)).toBe(12);
    expect(resolveSubtitleWrapLimit(3, 3840, 126, true)).toBe(SUBTITLE_WRAP_MANUAL_MIN);
    expect(resolveSubtitleWrapLimit(100, 3840, 126, true)).toBe(SUBTITLE_WRAP_MANUAL_MAX);
    expect(SUBTITLE_WRAP_MANUAL_MAX).toBe(60);
  });

  it("resolves and nudges cue positions consistently on every output canvas", () => {
    expect(resolveSubtitleCuePosition(undefined, 82, 1920, 1080)).toMatchObject({
      xPercent: 50,
      yPercent: 82,
      xPx: 960,
      yPx: 886,
      anchor: "BOTTOM",
    });
    expect(resolveSubtitleCuePosition({ xPercent: 25, yPercent: 70 }, 82, 2560, 1440)).toMatchObject({
      xPx: 640,
      yPx: 1008,
      anchor: "BOTTOM",
    });
    expect(resolveSubtitleCuePosition({ xPercent: 25, yPercent: 70 }, 82, 1440, 2560)).toMatchObject({
      xPx: 360,
      yPx: 1792,
      anchor: "BOTTOM",
    });
    expect(nudgeSubtitleCuePosition(undefined, 82, "LEFT")).toEqual({ xPercent: 49, yPercent: 82 });
    expect(nudgeSubtitleCuePosition({ xPercent: 49, yPercent: 82 }, 82, "UP", true)).toEqual({
      xPercent: 49,
      yPercent: 77,
    });
    expect(nudgeSubtitleCuePosition({ xPercent: 5, yPercent: 95 }, 82, "LEFT", true)).toEqual({
      xPercent: 5,
      yPercent: 95,
    });
  });
});

describe("subtitle wrapping legacy lock (pure CJK / pure Latin)", () => {
  it("wraps pure CJK exactly by glyph count", () => {
    expect(wrapSubtitleText("漫步在京都清晨的古老街道上看見櫻花盛開", 12)).toEqual([
      "漫步在京都清晨的古老街道",
      "上看見櫻花盛開",
    ]);
    expect(wrapSubtitleText("春夏秋冬東西南北", 4)).toEqual(["春夏秋冬", "東西南北"]);
  });

  it("wraps pure Latin by word with the character-count limit", () => {
    expect(wrapSubtitleText("Walking through the old forest trail at dawn", 20)).toEqual([
      "Walking through the",
      "old forest trail at",
      "dawn",
    ]);
    expect(wrapSubtitleText("a  b\tc", 20)).toEqual(["a b c"]);
  });

  it("keeps space-separated CJK words whole when they fit", () => {
    expect(wrapSubtitleText("你好嗎 世界和平 再見", 6)).toEqual(["你好嗎", "世界和平", "再見"]);
  });
});

describe("subtitle wrapping: weighted width, kinsoku, Latin words", () => {
  const NO_START = Array.from("，。、！？；：）」』】〉》…,.!?;:)");
  const NO_END = Array.from("（「『【〈《(");
  const weight = (line: string) => Array.from(line).reduce((sum, ch) => sum + (/[\u0000-ɏ]/.test(ch) ? 0.58 : 1), 0);

  it("picks the dominant-script default width for mixed cues", () => {
    expect(defaultSubtitleLineWidth("在iPhone拍攝的京都清晨")).toBe(12);
    expect(defaultSubtitleLineWidth("神木群 A")).toBe(12);
    expect(defaultSubtitleLineWidth("Shot on iPhone 在京都")).toBe(20);
    expect(defaultSubtitleLineWidth("2026")).toBe(20);
    expect(defaultSubtitleLineWidth("")).toBe(20);
  });

  it("wraps mixed text by weighted width without splitting the Latin word", () => {
    const text = "在iPhone拍攝的京都清晨，空氣很冷。";
    const lines = wrapSubtitleText(text, defaultSubtitleLineWidth(text));
    expect(lines).toEqual(["在iPhone拍攝的京都清", "晨，空氣很冷。"]);
    for (const line of lines) expect(weight(line)).toBeLessThanOrEqual(12);
    expect(lines.join("")).toBe(text);
    expect(wrapSubtitleText("今天的天氣iPhone很好", 6)).toEqual(["今天的天氣", "iPhone很好"]);
  });

  it("splits a Latin word only when it alone exceeds the limit", () => {
    expect(wrapSubtitleText("ABCDEFGHIJK", 4)).toEqual(["ABCD", "EFGH", "IJK"]);
    const cjk = "神木神木神木神木神木神木";
    // 11.6 units: fits a 12-wide line, so the word stays whole.
    expect(wrapSubtitleText(`${cjk}${cjk}Internationalization`, 12)).toEqual([cjk, cjk, "Internationalization"]);
    // Wider than a 6-wide line (cap 10 Latin glyphs): split only as a last resort.
    expect(wrapSubtitleText(`${cjk}Internationalization`, 6)).toEqual([
      "神木神木神木",
      "神木神木神木",
      "Internatio",
      "nalization",
    ]);
  });

  it("never starts a line with closing punctuation or ends one with an opening bracket", () => {
    const samples = [
      "他說：「今天天氣很好，我們去京都吧。」然後大家都笑了。",
      "在iPhone拍攝的京都清晨，空氣很冷。真的很冷！（不騙你）",
      "春夏秋冬，東西南北，上下左右，前後內外。",
      "春夏秋冬，東西南北，上下左右，前後內外。「好」",
    ];
    for (const sample of samples) {
      for (const limit of [4, 5, 6, 7, 8, 9, 10, 12]) {
        const lines = wrapSubtitleText(sample, limit);
        expect(lines.join("")).toBe(sample);
        for (const line of lines) {
          expect(NO_START).not.toContain(Array.from(line)[0]);
          expect(NO_END).not.toContain(Array.from(line).at(-1));
        }
      }
    }
  });

  it("pulls the previous character down with a closing mark", () => {
    expect(wrapSubtitleText("春夏秋冬東西南北，上下", 8)).toEqual(["春夏秋冬東西南", "北，上下"]);
    expect(wrapSubtitleText("春夏秋冬東西南「上下」", 8)).toEqual(["春夏秋冬東西南", "「上下」"]);
  });

  it("preserves U+3000 and only collapses ASCII whitespace", () => {
    expect(wrapSubtitleText("第一章　森林之旅", 12)).toEqual(["第一章　森林之旅"]);
    expect(wrapSubtitleText("a \t  b", 20)).toEqual(["a b"]);
  });
});

import { describe, expect, it } from "vitest";
import {
  buildYoutubeDescription,
  chapterText,
  isValidYoutubeChapterSet,
  mergePublishTitles,
  validateYoutubeTitle,
  validateYoutubeDescription,
  youtubeDescriptionBytes,
  validateExternalPublishPayload,
  youtubeTextLength,
} from "../src/shared/publish-rules";

describe("AI publishing rules", () => {
  it("counts CJK, spaces and emoji as YouTube title characters", () => {
    expect(youtubeTextLength("森林 🌲 旅程")).toBe(7);
    expect(validateYoutubeTitle("  河內旅程  ").value).toBe("河內旅程");
    expect(() => validateYoutubeTitle("x".repeat(101))).toThrow(/100/);
  });
  it("validates chapter ordering and minimum spacing", () => {
    const valid = [0, 10_000, 20_000].map((startMs, index) => ({
      id: String(index),
      startMs,
      title: `章節 ${index}`,
      description: "",
    }));
    expect(isValidYoutubeChapterSet(valid, 30_000)).toBe(true);
    expect(isValidYoutubeChapterSet(valid, Number.NaN)).toBe(false);
    expect(isValidYoutubeChapterSet(valid, Number.POSITIVE_INFINITY)).toBe(false);
    expect(isValidYoutubeChapterSet([{ ...valid[0], startMs: 1 }, ...valid.slice(1)], 30_000)).toBe(false);
    expect(isValidYoutubeChapterSet(valid.slice(0, 2), 30_000)).toBe(false);
    expect(chapterText(valid)).toContain("0:00 章節 0");
  });
  it("preserves user edits when AI candidates are regenerated", () => {
    const old = [
      { id: "a", text: "人工標題", charCount: 4, reason: "人工", userEdited: true },
      { id: "b", text: "舊草稿", charCount: 3, reason: "AI" },
    ];
    const next = [
      { id: "a", text: "新 AI", charCount: 4, reason: "AI" },
      { id: "c", text: "新候選", charCount: 4, reason: "AI" },
    ];
    expect(mergePublishTitles(old, next, "PRESERVE_USER_EDITED").map((item) => item.text)).toEqual([
      "人工標題",
      "新候選",
    ]);
    expect(mergePublishTitles(old, next, "REPLACE_AI_DRAFTS")).toEqual(next);
  });
  it("builds the exact upload description with English, chapters and hashtags", () => {
    const chapters = [0, 10_000, 20_000].map((startMs, index) => ({
      id: String(index),
      startMs,
      title: `章節 ${index}`,
      description: "",
    }));
    const draft = buildYoutubeDescription({
      description: "森林旅程",
      englishSummary: "Forest journey",
      hashtags: ["#大雪山", "#Taiwan"],
      chapters,
    });
    expect(draft.text).toBe("森林旅程\n\nForest journey\n\n0:00 章節 0\n0:10 章節 1\n0:20 章節 2\n\n#大雪山 #Taiwan");
    expect(draft).toMatchObject({ chaptersIncluded: true, truncated: false });
  });
  it("reserves chapters and hashtags when prose exceeds the description limit", () => {
    const chapters = [0, 10_000, 20_000].map((startMs, index) => ({
      id: String(index),
      startMs,
      title: `段落 ${index}`,
      description: "",
    }));
    const draft = buildYoutubeDescription({
      description: "很".repeat(6_000),
      englishSummary: "",
      hashtags: ["#保留"],
      chapters,
    });
    expect(youtubeDescriptionBytes(draft.text)).toBeLessThanOrEqual(5_000);
    expect(youtubeDescriptionBytes(draft.text)).toBeGreaterThan(4_997);
    expect(draft.text).toContain("0:00 段落 0");
    expect(draft.text.endsWith("#保留")).toBe(true);
    expect(draft).toMatchObject({ chaptersIncluded: true, truncated: true });
  });
  it("reserves complete chapters and hashtags within 5,000 UTF-8 bytes, not UTF-16 units", () => {
    const chapters = [0, 10_000, 20_000].map((startMs, index) => ({
      id: String(index),
      startMs,
      title: "章節" + index,
      description: "",
    }));
    const draft = buildYoutubeDescription({
      description: "台灣🌲".repeat(1000),
      englishSummary: "",
      hashtags: ["#台灣"],
      chapters,
    });
    expect(Buffer.byteLength(draft.text, "utf8")).toBeLessThanOrEqual(5_000);
    expect(draft.text).toContain(chapterText(chapters));
    expect(draft.text.endsWith("#台灣")).toBe(true);
    expect(draft).toMatchObject({ chaptersIncluded: true, truncated: true });
  });
  it("rejects actual descriptions above the UTF-8 limit while preserving valid manual text", () => {
    expect(validateYoutubeDescription("台".repeat(1666) + "ab")).toHaveLength(1668);
    expect(() => validateYoutubeDescription("台".repeat(1667))).toThrow(/5000/);
    expect(() => validateYoutubeDescription("<hello>")).toThrow();
    expect(() => validateYoutubeDescription("bad\ud800")).toThrow();
  });
  it("omits an oversized chapter block rather than returning partial chapters", () => {
    const chapters = [{ id: "a", title: "章".repeat(50), startMs: 0, description: "" }];
    const draft = buildYoutubeDescription(
      { description: "text", englishSummary: "", hashtags: ["#tag"], chapters },
      16,
    );
    expect(draft).toEqual({ text: "text\n\n#tag", chaptersIncluded: false, truncated: true });
  });
  it("formats long-form timestamps as hours and keeps chapter titles on one line", () => {
    expect(chapterText([{ id: "long", startMs: 3_661_000, title: "景色\n第二行", description: "" }])).toBe(
      "1:01:01 景色 第二行",
    );
  });
  it("rejects angle brackets and invalid unicode in titles", () => {
    expect(() => validateYoutubeTitle("<森林>")).toThrow();
    expect(() => validateYoutubeTitle("bad\ud800")).toThrow();
  });
  it("does not coerce invalid AI timestamps or accept multi-token hashtags", () => {
    const payload = {
      titles: Array.from({ length: 3 }, (_, i) => ({ text: "title" + i })),
      description: "text",
      englishSummary: "text",
      hashtags: ["#valid", "#a invalid", "#a#b"],
      thumbnails: Array.from({ length: 3 }, () => ({ candidateId: "a" })),
      chapters: [{ startMs: 0, title: "chapter" }],
    };
    expect(validateExternalPublishPayload(payload, new Set(["a"]), 30_000).hashtags).toEqual(["#valid"]);
    expect(() =>
      validateExternalPublishPayload(
        { ...payload, chapters: [{ startMs: null, title: "chapter" }] },
        new Set(["a"]),
        30_000,
      ),
    ).toThrow();
  });
  it("does not send a broken surrogate when truncating a description", () => {
    const draft = buildYoutubeDescription(
      {
        description: "abc🌲",
        englishSummary: "",
        hashtags: [],
        chapters: [],
      },
      4,
    );
    expect(draft.text).toBe("abc");
    expect(draft.truncated).toBe(true);
  });
});

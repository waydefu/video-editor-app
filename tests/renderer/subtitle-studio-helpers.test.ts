import { describe, expect, it } from "vitest";
import {
  buildOverlayStyle,
  mergeVisualDraftCues,
  nextSelectedCueIds,
  splitVisualDraftCue,
  swapCuePlacements,
} from "../../src/renderer/components/subtitle-studio/cue-operations";
import {
  cueOrigin,
  formatCueDuration,
  formatExactCueTime,
  overlappingCueIds,
  phaseLabel,
  reviewCueList,
  scopeNeedsReview,
  statusLabel,
} from "../../src/renderer/components/subtitle-studio/helpers";
import type { ProjectManifest, SubtitleCue } from "../../src/shared/domain";

function cue(id: string, startMs: number, endMs: number, overrides: Partial<SubtitleCue> = {}): SubtitleCue {
  return {
    id,
    startMs,
    endMs,
    text: id,
    timelineScope: "MAIN",
    origin: "AI_VISUAL",
    reviewStatus: "DRAFT",
    ...overrides,
  };
}

describe("subtitle-studio helpers", () => {
  it("formats exact cue times and durations defensively", () => {
    expect(formatExactCueTime(3_723_004)).toBe("01:02:03.004");
    expect(formatExactCueTime(-5)).toBe("00:00:00.000");
    expect(formatExactCueTime(Number.NaN)).toBe("00:00:00.000");
    expect(formatCueDuration(1_000, 3_500)).toBe("2.500s");
    expect(formatCueDuration(3_000, 1_000)).toBe("0.000s");
  });

  it("maps review status, origin and analysis phase to their labels", () => {
    expect(statusLabel("DRAFT")).toBe("待確認");
    expect(statusLabel("REJECTED")).toBe("已排除");
    expect(statusLabel(undefined)).toBe("已確認");
    expect(cueOrigin(cue("a", 0, 1, { origin: "IMPORTED_SRT" }))).toBe("匯入 SRT");
    expect(cueOrigin(cue("a", 0, 1, { origin: "MANUAL" }))).toBe("人工字幕");
    expect(phaseLabel(undefined)).toBe("正在準備所選片頭／正片時間線…");
    expect(phaseLabel({ phase: "TRANSCRIBING", processed: 0, total: 1 })).toBe("正在辨識說話內容與時間…");
    expect(phaseLabel({ phase: "SAVING", processed: 0, total: 1 } as never)).toBe("正在保存字幕…");
  });

  it("flags only overlapping, non-rejected cues in the same scope", () => {
    const ids = overlappingCueIds([
      cue("a", 0, 2_000),
      cue("b", 1_500, 3_000),
      cue("c", 3_000, 4_000),
      cue("d", 0, 5_000, { reviewStatus: "REJECTED" }),
      cue("e", 0, 5_000, { timelineScope: "INTRO" }),
    ]);
    expect([...ids].sort()).toEqual(["a", "b"]);
  });

  it("re-reviews only scopes whose revision moved and never revives rejected cues", () => {
    const project = {
      timelineRevision: 3,
      subtitleTimelineRevision: 3,
      introTimelineRevision: 4,
      introSubtitleReviewRevision: 3,
      mainTimelineRevision: 3,
      mainSubtitleReviewRevision: 3,
      subtitleCues: [
        cue("intro", 0, 1_000, { timelineScope: "INTRO", reviewStatus: "CONFIRMED" }),
        cue("intro-rejected", 0, 1_000, { timelineScope: "INTRO", reviewStatus: "REJECTED" }),
        cue("main", 0, 1_000, { reviewStatus: "CONFIRMED" }),
      ],
    } as unknown as ProjectManifest;
    expect(scopeNeedsReview(project, "INTRO")).toBe(true);
    expect(scopeNeedsReview(project, "MAIN")).toBe(false);
    const result = reviewCueList(project);
    expect(result.map((item) => item.reviewStatus)).toEqual(["DRAFT", "REJECTED", "CONFIRMED"]);
    expect(result[0]).not.toBe(project.subtitleCues[0]);
  });
});

describe("subtitle-studio cue operations", () => {
  it("merges two draft cues in time order, joining text and de-duplicating tags", () => {
    const later = cue("later", 2_000, 4_000, { text: "第二句", peopleSummary: ["甲", "乙"], visualSummary: "遠景" });
    const earlier = cue("earlier", 0, 2_000, { text: " 第一句 ", peopleSummary: ["甲"], eventSummary: "出發" });
    const { first, second, merged } = mergeVisualDraftCues(later, earlier);
    expect(first.id).toBe("earlier");
    expect(second.id).toBe("later");
    expect(merged).toMatchObject({
      id: "earlier",
      startMs: 0,
      endMs: 4_000,
      text: "第一句\n第二句",
      visualSummary: "遠景",
      eventSummary: "出發",
      peopleSummary: ["甲", "乙"],
      reviewStatus: "DRAFT",
      userEdited: true,
    });
  });

  it("splits at the whitespace nearest the middle and at the time midpoint", () => {
    const ids = ["new-id"];
    const result = splitVisualDraftCue(cue("a", 1_000, 5_000, { text: "一二 三四五六七八" }), () => ids.pop()!);
    expect(result?.firstCue).toMatchObject({ id: "a", startMs: 1_000, endMs: 3_000, text: "一二" });
    expect(result?.secondCue).toMatchObject({ id: "new-id", startMs: 3_000, endMs: 5_000, text: "三四五六七八" });
  });

  it("splits without whitespace at the character midpoint and refuses unsplittable cues without allocating ids", () => {
    const newId = () => {
      throw new Error("id must not be requested");
    };
    expect(splitVisualDraftCue(cue("a", 0, 1, { text: "一二三四" }), newId)).toBeUndefined();
    expect(splitVisualDraftCue(cue("a", 0, 1_000, { text: "字" }), newId)).toBeUndefined();
    expect(splitVisualDraftCue(cue("a", 0, 1_000, { text: "   " }), newId)).toBeUndefined();
    const split = splitVisualDraftCue(cue("a", 0, 1_000, { text: "一二三四" }), () => "b");
    expect([split?.firstCue.text, split?.secondCue.text]).toEqual(["一二", "三四"]);
  });

  it("swaps placement of two cues and marks both as pending user edits", () => {
    const a = cue("a", 0, 1_000, { reviewStatus: "CONFIRMED", sourceAssetId: "x", sourceInMs: 0, sourceOutMs: 1_000 });
    const b = cue("b", 2_000, 3_000, { reviewStatus: "CONFIRMED", sourceAssetId: "y", sourceInMs: 5, sourceOutMs: 6 });
    const c = cue("c", 4_000, 5_000, { reviewStatus: "CONFIRMED" });
    const [nextA, nextB, nextC] = swapCuePlacements([a, b, c], a, b);
    expect(nextA).toMatchObject({
      id: "a",
      startMs: 2_000,
      endMs: 3_000,
      sourceAssetId: "y",
      reviewStatus: "DRAFT",
      userEdited: true,
    });
    expect(nextB).toMatchObject({
      id: "b",
      startMs: 0,
      endMs: 1_000,
      sourceAssetId: "x",
      reviewStatus: "DRAFT",
      userEdited: true,
    });
    expect(nextC).toBe(c);
  });

  it("selects a single cue, or the visible range from the anchor on Shift", () => {
    const list = [cue("a", 0, 1), cue("b", 1, 2), cue("c", 2, 3), cue("d", 3, 4)];
    expect([...nextSelectedCueIds(list, "b", list[3], false)]).toEqual(["d"]);
    expect([...nextSelectedCueIds(list, "b", list[3], true)]).toEqual(["b", "c", "d"]);
    expect([...nextSelectedCueIds(list, "c", list[0], true)]).toEqual(["a", "b", "c"]);
    expect([...nextSelectedCueIds(list, undefined, list[2], true)]).toEqual(["c"]);
    expect([...nextSelectedCueIds(list, "missing", list[2], true)]).toEqual(["c"]);
  });

  it("builds an overlay style whose transform follows the anchor and respects the shadow toggle", () => {
    const style = {
      verticalPositionPercent: 82,
      fontSizePx: 28,
      textColor: "#FFFFFF",
      shadowEnabled: true,
      outlineWidthPx: 2,
    };
    const position = (anchor: "TOP" | "BOTTOM" | "CENTER") => ({ xPercent: 50, yPercent: 80, anchor }) as never;
    expect(buildOverlayStyle(position("BOTTOM"), style, 100 / 480)).toMatchObject({
      left: "50%",
      top: "80%",
      transform: "translate(-50%, -100%)",
      color: "#FFFFFF",
    });
    expect(buildOverlayStyle(position("TOP"), style, 100 / 480).transform).toBe("translate(-50%, 0)");
    expect(buildOverlayStyle(position("CENTER"), style, 100 / 480).transform).toBe("translate(-50%, -50%)");
    expect(buildOverlayStyle(position("BOTTOM"), { ...style, shadowEnabled: false }, 1).textShadow).toBe("none");
    expect(buildOverlayStyle(position("BOTTOM"), style, 1).textShadow).toMatch(/cqh .*cqh 0 #000$/);
  });
});

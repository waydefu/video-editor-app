import { describe, expect, it } from "vitest";
import {
  introThumbnailSignature,
  manualSuggestion,
  phaseLabel,
  reorderForDrag,
  swapSuggestions,
} from "../../src/renderer/components/intro-studio/helpers";
import type { IntroSuggestion, SourceAsset } from "../../src/shared/domain";

function seg(id: string): IntroSuggestion {
  return {
    id,
    assetId: "a",
    fileName: "a.mp4",
    inMs: 0,
    outMs: 3_000,
    score: 0,
    reasons: [],
    origin: "MANUAL",
    analysisMode: "LOCAL_SIGNAL_ONLY",
  };
}
const ids = (list: IntroSuggestion[] | undefined) => list?.map((item) => item.id);

describe("intro-studio helpers", () => {
  it("builds a rounded thumbnail signature that changes with the range", () => {
    expect(introThumbnailSignature({ ...seg("s"), inMs: 1_000.4, outMs: 2_000.6 })).toBe("a:1000:2001");
  });

  it("labels analysis phases", () => {
    expect(phaseLabel(undefined)).toBe("準備影片資訊與有效快取…");
    expect(phaseLabel({ phase: "RANKING", processed: 1, total: 2 })).toBe("正在排序並避免重複片段…");
    expect(phaseLabel({ phase: "ANALYZING", processed: 1, total: 2, currentName: "x.mp4" })).toBe("正在抽樣 x.mp4…");
    expect(phaseLabel({ phase: "ANALYZING", processed: 1, total: 2 })).toBe("正在抽樣 影片…");
  });

  it("creates manual video segments of at most 5s inside the preview range and respects the maximum", () => {
    const video = { id: "v", kind: "VIDEO", fileName: "v.mp4", mediaInfo: { durationMs: 20_000 } } as SourceAsset;
    expect(manualSuggestion(video, 15_000)).toMatchObject({
      inMs: 0,
      outMs: 5_000,
      origin: "MANUAL",
      reasons: ["手動加入影片"],
    });
    expect(manualSuggestion(video, 4_000).outMs).toBe(4_000);
    const ranged = { ...video, previewRange: { inMs: 2_000, outMs: 9_000 } } as SourceAsset;
    expect(manualSuggestion(ranged, 15_000)).toMatchObject({ inMs: 2_000, outMs: 7_000 });
  });

  it("rejects video ranges shorter than the intro minimum", () => {
    const short = { id: "v", kind: "VIDEO", fileName: "short.mp4", mediaInfo: { durationMs: 2_000 } } as SourceAsset;
    expect(() => manualSuggestion(short, 15_000)).toThrow("「short.mp4」可用範圍少於 3 秒，不能加入片頭。");
  });

  it("creates photo segments clamped to the image duration limits", () => {
    const photo = { id: "p", kind: "IMAGE", fileName: "p.jpg", imageDurationMs: 4_000 } as SourceAsset;
    expect(manualSuggestion(photo, 15_000)).toMatchObject({ inMs: 0, outMs: 4_000, reasons: ["手動加入照片"] });
    expect(manualSuggestion(photo, 1_000).outMs).toBeGreaterThanOrEqual(1_000);
  });

  it("swaps neighbours without mutating the input and rejects out-of-range moves", () => {
    const list = [seg("a"), seg("b"), seg("c")];
    expect(ids(swapSuggestions(list, 0, 1))).toEqual(["b", "a", "c"]);
    expect(ids(swapSuggestions(list, 2, -1))).toEqual(["a", "c", "b"]);
    expect(swapSuggestions(list, 0, -1)).toBeUndefined();
    expect(swapSuggestions(list, 2, 1)).toBeUndefined();
    expect(ids(list)).toEqual(["a", "b", "c"]);
  });

  it("reorders for drag by moving the dragged item into the hovered slot", () => {
    const list = [seg("a"), seg("b"), seg("c")];
    expect(ids(reorderForDrag(list, "a", "c"))).toEqual(["b", "c", "a"]);
    expect(ids(reorderForDrag(list, "c", "a"))).toEqual(["c", "a", "b"]);
    expect(reorderForDrag(list, "a", "a")).toBeUndefined();
    expect(reorderForDrag(list, "a", "missing")).toBeUndefined();
    expect(reorderForDrag(list, "missing", "a")).toBeUndefined();
    expect(ids(list)).toEqual(["a", "b", "c"]);
  });
});

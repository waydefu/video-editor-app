import type { IntroAnalysisProgress, IntroSuggestion, SourceAsset } from "../../../shared/domain";
import type { ManualAddResult } from "./types";
import {
  DEFAULT_IMAGE_DURATION_MS,
  INTRO_MAX_SEGMENT_MS,
  INTRO_MIN_SEGMENT_MS,
  MAX_IMAGE_DURATION_MS,
  MIN_IMAGE_DURATION_MS,
} from "../../../shared/domain";

export function introThumbnailSignature(item: IntroSuggestion): string {
  return `${item.assetId}:${Math.round(item.inMs)}:${Math.round(item.outMs)}`;
}

export function phaseLabel(progress?: IntroAnalysisProgress): string {
  if (!progress || progress.phase === "PREPARING") return "準備影片資訊與有效快取…";
  if (progress.phase === "RANKING") return "正在排序並避免重複片段…";
  return `正在抽樣 ${progress.currentName ?? "影片"}…`;
}

export function manualSuggestion(asset: SourceAsset, maxSegmentDurationMs: number): IntroSuggestion {
  if (asset.kind === "IMAGE") {
    const durationMs = Math.max(
      MIN_IMAGE_DURATION_MS,
      Math.min(MAX_IMAGE_DURATION_MS, maxSegmentDurationMs, asset.imageDurationMs ?? DEFAULT_IMAGE_DURATION_MS),
    );
    return {
      id: crypto.randomUUID(),
      assetId: asset.id,
      fileName: asset.fileName,
      inMs: 0,
      outMs: durationMs,
      score: 0,
      reasons: ["手動加入照片"],
      origin: "MANUAL",
      analysisMode: "LOCAL_SIGNAL_ONLY",
    };
  }
  const fullDurationMs = asset.mediaInfo?.durationMs ?? 0;
  const sourceRange = asset.previewRange ?? { inMs: 0, outMs: fullDurationMs };
  if (sourceRange.outMs - sourceRange.inMs < INTRO_MIN_SEGMENT_MS)
    throw new Error(`「${asset.fileName}」可用範圍少於 3 秒，不能加入片頭。`);
  const durationMs = Math.min(5_000, INTRO_MAX_SEGMENT_MS, maxSegmentDurationMs, sourceRange.outMs - sourceRange.inMs);
  return {
    id: crypto.randomUUID(),
    assetId: asset.id,
    fileName: asset.fileName,
    inMs: sourceRange.inMs,
    outMs: sourceRange.inMs + durationMs,
    score: 0,
    reasons: ["手動加入影片"],
    origin: "MANUAL",
    analysisMode: "LOCAL_SIGNAL_ONLY",
  };
}

/** "已加入 N 個片段。" plus one line per file that was left out. */
export function manualAddSummary(addedCount: number, skipped: string[], newFileCount: number): ManualAddResult {
  const lines = [
    addedCount
      ? `已加入 ${addedCount} 個片段，原有片段沒有變動。${newFileCount ? "新檔案也放在專案的待決定區。" : ""}`
      : "沒有加入片段。",
    ...skipped.slice(0, 5),
    ...(skipped.length > 5 ? [`另外還有 ${skipped.length - 5} 個檔案沒有加入。`] : []),
  ];
  return { tone: !addedCount ? "error" : skipped.length ? "warning" : "success", text: lines.join("\n") };
}

/** Swaps the segment at `index` with its neighbour; undefined when the target is out of range. */
export function swapSuggestions(list: IntroSuggestion[], index: number, offset: -1 | 1): IntroSuggestion[] | undefined {
  const target = index + offset;
  if (target < 0 || target >= list.length) return undefined;
  const next = [...list];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

/** Moves the dragged segment to the hovered segment's slot; undefined when either id is unknown or identical. */
export function reorderForDrag(
  list: IntroSuggestion[],
  draggedId: string,
  targetId: string,
): IntroSuggestion[] | undefined {
  if (draggedId === targetId) return undefined;
  const fromIndex = list.findIndex((item) => item.id === draggedId);
  const targetIndex = list.findIndex((item) => item.id === targetId);
  if (fromIndex < 0 || targetIndex < 0) return undefined;
  const next = [...list];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(targetIndex, 0, moved);
  return next;
}

/** m:ss.t clock for source positions. */
export function formatClockTenths(ms: number): string {
  const tenths = Math.round(Math.max(0, ms) / 100);
  const seconds = Math.floor(tenths / 10);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}.${tenths % 10}`;
}

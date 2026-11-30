import type {
  ConcatRenderProgress,
  PreviewRenderPurpose,
  RenderDiskEstimateBreakdown,
  RenderTempLocationConfig,
  RenderTempLocationStatus,
  ResumeCompatibilityReport,
} from "../../../shared/domain";
import { GIB } from "./constants";

export function defaultTempReserveBytes(location: Pick<RenderTempLocationConfig, "path">): number {
  return location.path.toUpperCase().startsWith("C:") ? 2 * GIB : GIB;
}

export function largestDiskContributors(
  breakdown: RenderDiskEstimateBreakdown,
): Array<{ label: string; bytes: number }> {
  return [
    { label: "Final-ready 中繼片段", bytes: breakdown.remainingIntermediatePeakBytes },
    { label: "平行工作 partial", bytes: breakdown.concurrentPartialPeakBytes },
    { label: "畫面／Base Audio Master", bytes: breakdown.reusableBaseMasterBytes ?? 0 },
    { label: "最終成品", bytes: breakdown.estimatedFinalOutputBytes },
    { label: "音訊 TEMP", bytes: breakdown.audioTemporaryBytes },
    { label: "Mux 暫存與容器開銷", bytes: breakdown.muxOverheadBytes },
  ]
    .filter((item) => item.bytes > 0)
    .sort((left, right) => right.bytes - left.bytes)
    .slice(0, 3);
}

export function combinedTempCapacity(statuses: readonly RenderTempLocationStatus[]): number {
  const byVolume = new Map<string, number>();
  for (const item of statuses) {
    if (!item.available) continue;
    byVolume.set(item.volume, Math.max(byVolume.get(item.volume) ?? 0, item.schedulableBytes));
  }
  return [...byVolume.values()].reduce((sum, bytes) => sum + bytes, 0);
}

export function suggestedFileName(purpose: PreviewRenderPurpose): string {
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
    "_",
    String(now.getHours()).padStart(2, "0"),
    String(now.getMinutes()).padStart(2, "0"),
  ].join("");
  return `SceneryWalker_${purpose === "INTRO" ? "intro" : purpose === "CLIP" ? "4K_clip" : "preview"}_${stamp}.mp4`;
}

export function progressLabel(progress?: ConcatRenderProgress): string {
  if (!progress || progress.phase === "PREPARING") return "正在檢查來源與媒體資訊…";
  if (progress.phase === "TRANSLATING_SUBTITLES") return "正在翻譯並排版已確認字幕…";
  if (progress.phase === "WAITING_FOR_MEMORY") return "可用記憶體偏低，暫停送入下一個片段…";
  if (progress.phase === "FINALIZING") return "正在驗證並完成 MP4…";
  return "正在編碼串連預覽…";
}

export function compatibilityStatusLabel(domain: ResumeCompatibilityReport["video"], name: string): string {
  const changed = domain.status === "CHANGED" || (domain.status === "IGNORED" && domain.oldValue !== domain.newValue);
  const value =
    domain.status === "SAME"
      ? "相同"
      : domain.status === "UNKNOWN"
        ? "待確認"
        : domain.renderAffecting
          ? "已變更"
          : changed
            ? "已變更，不影響轉檔"
            : "不影響轉檔";
  return `${name}：${value}`;
}

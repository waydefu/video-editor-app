import type {
  AiAnalysisProgress,
  ConcatRenderProgress,
  ProjectManifest,
  SubtitleCue,
  SubtitleCueReviewStatus,
  SubtitleGenerationScope,
  SubtitlePreviewStyle,
  SubtitleTimelineScope,
} from "../../../shared/domain";

export const DEFAULT_SCOPE: SubtitleGenerationScope = { intro: false, main: true };

export const DEFAULT_STYLE: SubtitlePreviewStyle = {
  verticalPositionPercent: 82,
  fontSizePx: 28,
  textColor: "#FFFFFF",
  shadowEnabled: true,
  outlineWidthPx: 2,
};

export function formatExactCueTime(timeMs: number): string {
  const safeMs = Math.max(0, Math.round(Number.isFinite(timeMs) ? timeMs : 0));
  const hours = Math.floor(safeMs / 3_600_000);
  const minutes = Math.floor((safeMs % 3_600_000) / 60_000);
  const seconds = Math.floor((safeMs % 60_000) / 1_000);
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(safeMs % 1_000).padStart(3, "0")}`;
}

/** Compact "mm:ss.d" used by the one-line cue rows and the timeline ruler. */
export function formatRowTime(timeMs: number): string {
  const tenths = Math.max(0, Math.round(timeMs / 100));
  const minutes = Math.floor(tenths / 600);
  const seconds = Math.floor((tenths % 600) / 10);
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${tenths % 10}`;
}

export function formatCueDuration(startMs: number, endMs: number): string {
  return `${(Math.max(0, endMs - startMs) / 1_000).toFixed(3)}s`;
}

export function fileName(scopes: SubtitleTimelineScope[]) {
  const date = new Date();
  const label = scopes.length === 2 ? "intro_main" : (scopes[0]?.toLowerCase() ?? "main");
  return `SceneryWalker_${label}_subtitles_${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, "0")}${String(date.getDate()).padStart(2, "0")}.srt`;
}

export function statusLabel(status?: SubtitleCueReviewStatus): string {
  if (status === "DRAFT") return "待確認";
  if (status === "REJECTED") return "已排除";
  return "已確認";
}

export function phaseLabel(progress?: AiAnalysisProgress): string {
  if (!progress || progress.phase === "PREPARING") return "正在準備所選片頭／正片時間線…";
  if (progress.phase === "EXTRACTING_AUDIO") return "正在建立短音訊衍生檔…";
  if (progress.phase === "TRANSCRIBING") return "正在辨識說話內容與時間…";
  if (progress.phase === "SAMPLING_FRAMES") return "正在建立低解析畫面故事板…";
  if (progress.phase === "MATCHING_STORY") return "正在比對人物、事件、地點與主題…";
  return "正在保存字幕…";
}

export function previewPhaseLabel(progress?: ConcatRenderProgress): string {
  if (!progress || progress.phase === "PREPARING") return "正在準備 480P 片頭字幕預覽…";
  if (progress.phase === "FINALIZING") return "正在完成可播放 MP4 代理…";
  return "正在產生 480P 片頭字幕代理…";
}

export function cueOrigin(cue: SubtitleCue): string {
  if (cue.origin === "AI_SPEECH") return "AI 語音＋畫面";
  if (cue.origin === "AI_VISUAL") return "AI 畫面情境";
  if (cue.origin === "IMPORTED_SRT") return "匯入 SRT";
  return "人工字幕";
}

export function cueScope(cue: SubtitleCue): SubtitleTimelineScope {
  return cue.timelineScope ?? "MAIN";
}

export function isTextEditingTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    Boolean(target.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])"))
  );
}

export function scopeNeedsReview(project: ProjectManifest, scope: SubtitleTimelineScope): boolean {
  const timelineRevision =
    scope === "INTRO"
      ? (project.introTimelineRevision ?? project.timelineRevision)
      : (project.mainTimelineRevision ?? project.timelineRevision);
  const reviewedRevision =
    scope === "INTRO"
      ? (project.introSubtitleReviewRevision ?? project.subtitleTimelineRevision)
      : (project.mainSubtitleReviewRevision ?? project.subtitleTimelineRevision);
  return timelineRevision !== reviewedRevision;
}

/** Re-review only cues whose own timeline changed. Intro and Main have independent revisions. */
export function reviewCueList(project: ProjectManifest): SubtitleCue[] {
  return structuredClone(project.subtitleCues).map((cue) =>
    scopeNeedsReview(project, cueScope(cue)) && cue.reviewStatus !== "REJECTED"
      ? { ...cue, reviewStatus: "DRAFT" as const }
      : cue,
  );
}

/**
 * Cues whose time range strictly overlaps another non-rejected cue in the same
 * scope (adjacent end == start is not an overlap; empty or inverted ranges never
 * overlap). Sweep-line: after sorting by start, cue i overlaps an earlier cue iff
 * the largest earlier end is after its start, and overlaps a later cue iff the
 * next cue in order starts before its end. O(n log n) even when every cue overlaps.
 */
export function overlappingCueIds(cues: SubtitleCue[]): Set<string> {
  const result = new Set<string>();
  for (const timelineScope of ["INTRO", "MAIN"] as const) {
    const scoped = cues
      .filter((cue) => cueScope(cue) === timelineScope && cue.reviewStatus !== "REJECTED" && cue.startMs < cue.endMs)
      .sort((left, right) => left.startMs - right.startMs || left.endMs - right.endMs);
    let maxEarlierEnd = Number.NEGATIVE_INFINITY;
    for (let index = 0; index < scoped.length; index += 1) {
      const cue = scoped[index];
      const next = scoped[index + 1];
      if (maxEarlierEnd > cue.startMs || (next !== undefined && next.startMs < cue.endMs)) {
        result.add(cue.id);
      }
      if (cue.endMs > maxEarlierEnd) maxEarlierEnd = cue.endMs;
    }
  }
  return result;
}

import type { MainStartCardOptions, ProjectManifest, RenderClipSelection, SourceAsset } from "./domain";
import { mainRenderSelections } from "./editing-rules";

/** Canonical, deterministic output timeline used by estimates, subtitles and BGM mapping. */
export interface TimelinePlanClip extends RenderClipSelection {
  scope: "MAIN" | "INTRO";
  /** Stable identity for an Intro item, including repeated ranges from one source. */
  segmentId?: string;
  outputStartMs: number;
  outputEndMs: number;
}

export interface TimelinePlan {
  clips: TimelinePlanClip[];
  durationMs: number;
  transitionMs: number;
}

export interface TimelinePlanOptions {
  includeIntro?: boolean;
  transitionSeconds?: number;
}

export interface MainTimelineGroup {
  /** Top-level grid asset that owns this rendered sequence. */
  anchorAssetId: string;
  outputStartMs: number;
  outputEndMs: number;
  /** Sum before transition overlap; includes every inserted video/photo. */
  sourceDurationMs: number;
  insertedDurationMs: number;
  clipCount: number;
}

export function buildTimelinePlan(project: ProjectManifest, options: TimelinePlanOptions = {}): TimelinePlan {
  const transitionMs = Math.max(
    0,
    Math.round((options.transitionSeconds ?? project.timelineTransitionSeconds ?? 0.3) * 1000),
  );
  const source: TimelinePlanClip[] = [];
  if (options.includeIntro) {
    for (const clip of project.introSegments)
      source.push({ ...clip, segmentId: clip.id, scope: "INTRO", outputStartMs: 0, outputEndMs: 0 });
  }
  for (const clip of mainRenderSelections(project))
    source.push({ ...clip, scope: "MAIN", outputStartMs: 0, outputEndMs: 0 });
  let cursor = 0;
  let previousSpan = 0;
  source.forEach((clip, index) => {
    const span = Math.max(0, clip.outMs - clip.inMs);
    // Never overlap by more than either neighbour lasts, or a clip would start before its predecessor.
    const overlap = index ? Math.min(transitionMs, span, previousSpan) : 0;
    previousSpan = span;
    const start = Math.max(0, cursor - overlap);
    clip.outputStartMs = start;
    clip.outputEndMs = start + span;
    cursor = clip.outputEndMs;
  });
  return { clips: source, durationMs: cursor, transitionMs };
}

/** Same margin the renderer (concat-render.ts buildConcatFilterPlan) adds to the transition. */
const TRANSITION_DURATION_MARGIN_MS = 50;

/** The renderer refuses a clip this short as soon as it has a neighbour to cross-fade with. */
export function isTooShortForTransition(durationMs: number, transitionMs: number): boolean {
  return durationMs <= Math.max(0, transitionMs) + TRANSITION_DURATION_MARGIN_MS;
}

/**
 * Main videos whose length is unknown. They have no retained range, so every plan silently leaves them out;
 * callers must refuse to output instead.
 */
function mainVideosWithoutDuration(project: ProjectManifest): SourceAsset[] {
  const byId = new Map(project.sources.map((asset) => [asset.id, asset]));
  return project.timelineOrder.flatMap((id) => {
    const asset = byId.get(id);
    return asset?.kind === "VIDEO" && !asset.mediaInfo?.durationMs ? [asset] : [];
  });
}

/** Where 「正片即將開始」 is in the finished film, and when the main film starts after it. */
export function placeMainStartCard(
  introEndMs: number,
  transitionMs: number,
  card: Pick<MainStartCardOptions, "durationSeconds" | "transitionStyle">,
): { startMs: number; endMs: number; mainStartMs: number } {
  const overlapMs = card.transitionStyle === "HARD_CUT" ? 0 : transitionMs;
  const startMs = Math.max(0, introEndMs - overlapMs);
  const endMs = startMs + Math.round(card.durationSeconds * 1000);
  return { startMs, endMs, mainStartMs: Math.max(startMs, endMs - overlapMs) };
}

/**
 * Groups the canonical Main render plan back onto its top-level grid asset.
 * Insertions remain individual render clips, but their time belongs to the
 * anchor card so preview, Timeline and final render all read one plan.
 */
export function buildMainTimelineGroups(
  project: ProjectManifest,
  options: Pick<TimelinePlanOptions, "transitionSeconds"> = {},
): MainTimelineGroup[] {
  const plan = buildTimelinePlan(project, { includeIntro: false, transitionSeconds: options.transitionSeconds });
  const anchorByInsertionId = new Map(
    (project.mediaInsertions ?? []).map((insertion) => [insertion.id, insertion.anchorVideoAssetId]),
  );
  const groups: MainTimelineGroup[] = [];
  for (const clip of plan.clips) {
    const anchorAssetId = clip.mediaInsertionId
      ? (anchorByInsertionId.get(clip.mediaInsertionId) ?? clip.assetId)
      : clip.assetId;
    const span = Math.max(0, clip.outMs - clip.inMs);
    const current = groups.at(-1);
    if (!current || current.anchorAssetId !== anchorAssetId) {
      groups.push({
        anchorAssetId,
        outputStartMs: clip.outputStartMs,
        outputEndMs: clip.outputEndMs,
        sourceDurationMs: span,
        insertedDurationMs: clip.mediaInsertionId ? span : 0,
        clipCount: 1,
      });
      continue;
    }
    current.outputEndMs = clip.outputEndMs;
    current.sourceDurationMs += span;
    if (clip.mediaInsertionId) current.insertedDurationMs += span;
    current.clipCount += 1;
  }
  return groups;
}

/** "a.mp4"、"b.mp4" 等 5 支 */
function assetNameList(names: readonly string[]): string {
  const shown = names.slice(0, 3).map((name) => `「${name}」`);
  return names.length > shown.length ? `${shown.join("、")} 等 ${names.length} 支` : shown.join("、");
}

/** Why the main videos cannot be output yet, or undefined when every one of them has a known length. */
export function missingDurationMessage(project: ProjectManifest): string | undefined {
  const missing = mainVideosWithoutDuration(project);
  if (!missing.length) return undefined;
  const failed = missing.filter((asset) => asset.metadataState === "FAILED");
  return failed.length
    ? `讀不到這些影片的內容：${assetNameList(failed.map((asset) => asset.fileName))}。請確認檔案可以播放，或先把它移出正片再輸出。`
    : `還在讀取影片資料：${assetNameList(missing.map((asset) => asset.fileName))}。讀完才能輸出，否則成品會少掉這些影片；如果一直讀不完，請確認檔案還在原來的位置。`;
}

/** Names the clip and its position so the user can find it; `transitionMs` is the chosen cross-fade. */
export function tooShortClipMessage(
  position: number,
  fileName: string,
  durationMs: number,
  transitionMs: number,
): string {
  return `第 ${position} 個片段「${fileName}」只有 ${(durationMs / 1000).toFixed(1)} 秒，不夠做 ${transitionMs / 1000} 秒的轉場。請拉長或移除這個片段，或改用較短的轉場。`;
}

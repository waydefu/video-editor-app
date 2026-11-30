import type { ProjectManifest, RenderClipSelection } from "./domain";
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

export interface ClipTooShortForTransition {
  /** Position in the plan (0-based, after optional Intro clips). */
  index: number;
  scope: "MAIN" | "INTRO";
  assetId: string;
  durationMs: number;
}

/** Same margin the renderer (concat-render.ts buildConcatFilterPlan) adds to the transition. */
export const TRANSITION_DURATION_MARGIN_MS = 50;

/**
 * Pure mirror of the render rule: with 2+ clips, every clip must be longer than
 * `transitionMs + 50 ms`, otherwise the render throws before encoding.
 */
export function findClipsTooShortForTransition(
  project: ProjectManifest,
  transitionMs: number,
  options: Pick<TimelinePlanOptions, "includeIntro"> = {},
): ClipTooShortForTransition[] {
  const plan = buildTimelinePlan(project, {
    includeIntro: options.includeIntro,
    transitionSeconds: transitionMs / 1000,
  });
  if (plan.clips.length < 2) return [];
  const limit = Math.max(0, transitionMs) + TRANSITION_DURATION_MARGIN_MS;
  const result: ClipTooShortForTransition[] = [];
  plan.clips.forEach((clip, index) => {
    const durationMs = Math.max(0, clip.outMs - clip.inMs);
    if (durationMs <= limit) result.push({ index, scope: clip.scope, assetId: clip.assetId, durationMs });
  });
  return result;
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

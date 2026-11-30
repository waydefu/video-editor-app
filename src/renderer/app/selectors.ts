import type { ProjectManifest, SourceAsset, SubtitleTimelineScope, UserPreferences } from "../../shared/domain";
import { buildMainTimelineGroups, buildTimelinePlan } from "../../shared/timeline-plan";
import type { AssetCardInsertion } from "../components/AssetCard";
import type { AssetOutputRange } from "./types";

export const NO_CARD_INSERTIONS: AssetCardInsertion[] = [];

export function projectScopeNeedsReview(project: ProjectManifest, scope: "MAIN" | "INTRO"): boolean {
  const timelineRevision =
    scope === "INTRO"
      ? (project.introTimelineRevision ?? project.timelineRevision)
      : (project.mainTimelineRevision ?? project.timelineRevision);
  const reviewRevision =
    scope === "INTRO"
      ? (project.introSubtitleReviewRevision ?? project.subtitleTimelineRevision)
      : (project.mainSubtitleReviewRevision ?? project.subtitleTimelineRevision);
  return timelineRevision !== reviewRevision;
}

export interface AssetInsertionData {
  insertions: AssetCardInsertion[];
  occurrences: number;
}

/** Per-asset insertion data computed once per project change instead of once per card per render. */
export function buildInsertionDataByAsset(
  project: ProjectManifest | undefined,
  sourceById: Map<string, SourceAsset>,
): Map<string, AssetInsertionData> {
  const data = new Map<string, AssetInsertionData>();
  if (!project) return data;
  const entry = (id: string) => {
    let value = data.get(id);
    if (!value) {
      value = { insertions: [], occurrences: 0 };
      data.set(id, value);
    }
    return value;
  };
  for (const item of project.mediaInsertions) {
    const inserted = sourceById.get(item.insertedAssetId);
    entry(item.anchorVideoAssetId).insertions.push({
      ...item,
      insertedFileName: inserted?.fileName ?? "找不到素材",
      insertedKind: inserted?.kind ?? "IMAGE",
    });
    entry(item.insertedAssetId).occurrences += 1;
  }
  for (const item of project.introSegments) entry(item.assetId).occurrences += 1;
  return data;
}

/**
 * Lead time before the first Main clip in a CONCAT render: confirmed intro
 * output plus the main-start card, following the current render defaults.
 */
export function computeGridOutputOffsetMs(
  project: ProjectManifest | undefined,
  renderDefaults: UserPreferences["renderDefaults"] | undefined,
): number {
  if (!project || !renderDefaults?.prependIntro) return 0;
  try {
    const plan = buildTimelinePlan(project, {
      includeIntro: true,
      transitionSeconds: project.timelineTransitionSeconds,
    });
    const firstMainStartMs = plan.clips.find((clip) => clip.scope === "MAIN")?.outputStartMs ?? 0;
    const cardMs = Math.max(0, Math.round((renderDefaults.mainStartCard?.durationSeconds ?? 0) * 1000));
    const transitionMs = Math.round(project.timelineTransitionSeconds * 1000);
    const cardAdjustmentMs =
      renderDefaults.mainStartCard?.transitionStyle === "HARD_CUT"
        ? cardMs + transitionMs
        : Math.max(0, cardMs - transitionMs);
    return firstMainStartMs + cardAdjustmentMs;
  } catch {
    return 0;
  }
}

/** Per-anchor output groups from the canonical Main plan, including inserted media. */
export function computeAssetOutputRanges(
  project: ProjectManifest | undefined,
  showGridOutputTimes: boolean,
  gridOutputIncludeIntro: boolean,
  gridOutputOffsetMs: number,
): Map<string, AssetOutputRange[]> {
  const ranges = new Map<string, AssetOutputRange[]>();
  if (!project || !showGridOutputTimes) return ranges;
  const groups = buildMainTimelineGroups(project, {
    transitionSeconds: project.timelineTransitionSeconds,
  });
  const offset = gridOutputIncludeIntro ? gridOutputOffsetMs : 0;
  for (const group of groups) {
    ranges.set(group.anchorAssetId, [
      {
        startMs: group.outputStartMs + offset,
        endMs: group.outputEndMs + offset,
        sourceDurationMs: group.sourceDurationMs,
        insertedDurationMs: group.insertedDurationMs,
      },
    ]);
  }
  return ranges;
}

/** Subtitle summary the concat render dialog shows for the timeline scope it will render. */
export function concatSubtitleSummary(project: ProjectManifest, purpose: "CONCAT" | "INTRO") {
  const scope: SubtitleTimelineScope = purpose === "INTRO" ? "INTRO" : "MAIN";
  return {
    confirmedSubtitleCount: project.subtitleCues.filter(
      (cue) => (cue.reviewStatus ?? "CONFIRMED") === "CONFIRMED" && (cue.timelineScope ?? "MAIN") === scope,
    ).length,
    subtitlesNeedReview:
      project.subtitleCues.some((cue) => (cue.timelineScope ?? "MAIN") === scope) &&
      projectScopeNeedsReview(project, scope),
  };
}

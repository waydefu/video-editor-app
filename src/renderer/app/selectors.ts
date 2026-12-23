import type { ProjectManifest, SourceAsset, SubtitleTimelineScope } from "../../shared/domain";
import { buildMainTimelineGroups } from "../../shared/timeline-plan";
import type { AssetCardInsertion } from "../components/AssetCard";
import type { AssetOutputRange } from "./types";
import { projectScopeNeedsReview } from "../../shared/subtitle-review-state";

export const NO_CARD_INSERTIONS: AssetCardInsertion[] = [];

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

/** Per-anchor output groups from the canonical Main plan, including inserted media. */
export function computeAssetOutputRanges(
  project: ProjectManifest | undefined,
  showGridOutputTimes: boolean,
  gridOutputIncludeIntro: boolean,
  mainStartMs: number,
): Map<string, AssetOutputRange[]> {
  const ranges = new Map<string, AssetOutputRange[]>();
  if (!project || !showGridOutputTimes) return ranges;
  const groups = buildMainTimelineGroups(project, {
    transitionSeconds: project.timelineTransitionSeconds,
  });
  const offset = gridOutputIncludeIntro ? mainStartMs : 0;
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

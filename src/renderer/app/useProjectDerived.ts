import { useMemo } from "react";
import type { ProjectManifest, SourceAsset, UserPreferences } from "../../shared/domain";
import { mainRenderSelections } from "../../shared/editing-rules";
import { buildTimelinePlan } from "../../shared/timeline-plan";
import { buildTimelineOverview } from "../film/film-model";
import { buildInsertionDataByAsset, computeAssetOutputRanges } from "./selectors";

interface DerivedOptions {
  project: ProjectManifest | undefined;
  renderDefaults: UserPreferences["renderDefaults"] | undefined;
  showGridOutputTimes: boolean;
  gridOutputIncludeIntro: boolean;
}

/** Memoized read models of the current project; each recomputes only when its inputs change. */
export function useProjectDerived({
  project,
  renderDefaults,
  showGridOutputTimes,
  gridOutputIncludeIntro,
}: DerivedOptions) {
  const sourceById = useMemo(
    () => new Map((project?.sources ?? []).map((asset) => [asset.id, asset] as const)),
    [project?.sources],
  );
  const sortedAssets = useMemo(
    () =>
      project
        ? project.timelineOrder.map((id) => sourceById.get(id)).filter((asset): asset is SourceAsset => Boolean(asset))
        : [],
    [project, sourceById],
  );
  const insertionDataByAsset = useMemo(() => buildInsertionDataByAsset(project, sourceById), [project, sourceById]);
  const pendingAssets = useMemo(
    () =>
      project
        ? project.pendingAssetIds
            .map((id) => sourceById.get(id))
            .filter((asset): asset is SourceAsset => Boolean(asset))
        : [],
    [project, sourceById],
  );
  const totalBytes = useMemo(
    () => project?.sources.reduce((sum, asset) => sum + asset.sizeBytes, 0) ?? 0,
    [project?.sources],
  );
  const sortedVideos = useMemo(() => sortedAssets.filter((asset) => asset.kind === "VIDEO"), [sortedAssets]);
  const mainClips = useMemo(() => (project ? mainRenderSelections(project) : []), [project]);
  const timelineDurationMs = useMemo(
    () =>
      project ? buildTimelinePlan(project, { transitionSeconds: project.timelineTransitionSeconds }).durationMs : 0,
    [project],
  );
  /** The film as it will be put out; the player, the timeline and the times on the clips all read this one. */
  const film = useMemo(() => project && buildTimelineOverview(project, renderDefaults), [project, renderDefaults]);
  const mainStartMs = film?.introMs ?? 0;
  const assetOutputRanges = useMemo(
    () => computeAssetOutputRanges(project, showGridOutputTimes, gridOutputIncludeIntro, mainStartMs),
    [project, showGridOutputTimes, gridOutputIncludeIntro, mainStartMs],
  );

  return {
    sortedAssets,
    insertionDataByAsset,
    pendingAssets,
    totalBytes,
    sortedVideos,
    mainClips,
    timelineDurationMs,
    film,
    assetOutputRanges,
  };
}

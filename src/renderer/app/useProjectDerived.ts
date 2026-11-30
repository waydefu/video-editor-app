import { useMemo } from "react";
import type { ProjectManifest, SourceAsset, UserPreferences } from "../../shared/domain";
import { mainRenderSelections } from "../../shared/editing-rules";
import { buildTimelinePlan } from "../../shared/timeline-plan";
import { buildInsertionDataByAsset, computeAssetOutputRanges, computeGridOutputOffsetMs } from "./selectors";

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
  const gridOutputOffsetMs = useMemo(
    () => computeGridOutputOffsetMs(project, renderDefaults),
    [project, renderDefaults],
  );
  const assetOutputRanges = useMemo(
    () => computeAssetOutputRanges(project, showGridOutputTimes, gridOutputIncludeIntro, gridOutputOffsetMs),
    [project, showGridOutputTimes, gridOutputIncludeIntro, gridOutputOffsetMs],
  );

  return {
    sortedAssets,
    insertionDataByAsset,
    pendingAssets,
    totalBytes,
    sortedVideos,
    mainClips,
    timelineDurationMs,
    assetOutputRanges,
  };
}

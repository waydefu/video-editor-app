import type {
  PlacementRequest,
  ProjectManifest,
  RenderClipSelection,
  SourceAsset,
  UserPreferences,
} from "../../shared/domain";
import { ConcatRenderModal } from "../components/ConcatRenderModal";
import { MaterialSubtitleAnalysisModal } from "../components/MaterialSubtitleAnalysisModal";
import { PlacementModal } from "../components/PlacementModal";
import { PreviewModal } from "../components/PreviewModal";
import { concatSubtitleSummary } from "./selectors";
import type { ProjectViews } from "./useProjectViews";

type ProjectUpdater = (project: ProjectManifest) => void;

/** Look the live copy up in the project so an open dialog keeps showing saved edits. */
const liveAsset = (project: ProjectManifest, asset: SourceAsset) =>
  project.sources.find((item) => item.id === asset.id) ?? asset;

interface PreviewPanelProps {
  project: ProjectManifest;
  views: ProjectViews;
  renderDefaults: UserPreferences["renderDefaults"] | undefined;
  onAssetUpdated(asset: SourceAsset): void;
  onProjectUpdated: ProjectUpdater;
}

export function PreviewPanel({ project, views, renderDefaults, onAssetUpdated, onProjectUpdated }: PreviewPanelProps) {
  const { selectedAsset, setSelectedAsset, setExternalAsset, openWorkspace } = views;
  if (!selectedAsset) return null;
  return (
    <PreviewModal
      asset={liveAsset(project, selectedAsset)}
      project={project}
      onClose={() => setSelectedAsset(undefined)}
      onAssetUpdated={onAssetUpdated}
      onProjectUpdated={onProjectUpdated}
      onOpenExternal={setExternalAsset}
      onOpenIntro={() => {
        setSelectedAsset(undefined);
        void openWorkspace("INTRO");
      }}
      outputAspect="LANDSCAPE_16_9"
      outputResolution={renderDefaults?.resolution ?? "1080P"}
    />
  );
}

interface ConcatRenderPanelProps {
  project: ProjectManifest;
  views: ProjectViews;
  mainClips: RenderClipSelection[];
  onClosed(): void;
}

export function ConcatRenderPanel({ project, views, mainClips, onClosed }: ConcatRenderPanelProps) {
  const { showConcatRender, setShowConcatRender, concatRenderPurpose, setConcatRenderPurpose } = views;
  if (!showConcatRender || mainClips.length === 0) return null;
  const { confirmedSubtitleCount, subtitlesNeedReview } = concatSubtitleSummary(project, concatRenderPurpose);
  return (
    <ConcatRenderModal
      key={concatRenderPurpose}
      project={project}
      purpose={concatRenderPurpose}
      assets={project.sources}
      mainClips={mainClips}
      introClips={project.introSegments}
      introSegmentMaxDurationMs={project.introSegmentMaxDurationMs}
      confirmedSubtitleCount={confirmedSubtitleCount}
      subtitlesNeedReview={subtitlesNeedReview}
      projectName={project.name}
      timelineRevision={project.timelineRevision}
      onPurposeChange={setConcatRenderPurpose}
      onClose={() => {
        setShowConcatRender(false);
        onClosed();
      }}
    />
  );
}

interface MaterialAnalysisPanelProps {
  project: ProjectManifest;
  views: ProjectViews;
  isCurrent(): boolean;
  setNotice(message: string): void;
  onProjectUpdated: ProjectUpdater;
}

export function MaterialAnalysisPanel({
  project,
  views,
  isCurrent,
  setNotice,
  onProjectUpdated,
}: MaterialAnalysisPanelProps) {
  const { materialAnalysisAsset, materialAnalysisScope, setMaterialAnalysisAsset, openWorkspace } = views;
  if (!materialAnalysisAsset) return null;
  return (
    <MaterialSubtitleAnalysisModal
      asset={liveAsset(project, materialAnalysisAsset)}
      project={project}
      initialScope={materialAnalysisScope}
      onProjectUpdated={onProjectUpdated}
      onNotice={(message) => {
        if (isCurrent()) setNotice(message);
      }}
      onOpenSubtitleReview={(updated) => {
        if (!isCurrent()) return;
        onProjectUpdated(updated);
        setMaterialAnalysisAsset(undefined);
        openWorkspace("SUBTITLES");
      }}
      onClose={() => setMaterialAnalysisAsset(undefined)}
    />
  );
}

interface PlacementPanelProps {
  project: ProjectManifest;
  views: ProjectViews;
  anchors: SourceAsset[];
  onDecide(assetId: string, placement: PlacementRequest): Promise<void>;
}

export function PlacementPanel({ project, views, anchors, onDecide }: PlacementPanelProps) {
  const { placementQueue, setPlacementQueue } = views;
  if (!placementQueue[0]) return null;
  const asset = project.sources.find((item) => item.id === placementQueue[0]);
  return asset ? (
    <PlacementModal
      asset={asset}
      anchors={anchors}
      onClose={() => setPlacementQueue((current) => current.slice(1))}
      onDecide={(placement) => onDecide(asset.id, placement)}
    />
  ) : null;
}

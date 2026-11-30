import type { ComponentProps } from "react";
import type {
  PlacementRequest,
  PostSuccessPowerStatus,
  ProjectManifest,
  SourceAsset,
  UserPreferences,
} from "../../shared/domain";
import { AiPublishStudio } from "../components/AiPublishStudio";
import { AiSettingsModal } from "../components/AiSettingsModal";
import { BgmStudio } from "../components/BgmStudio";
import { ConfirmMainRemovalModal } from "../components/ConfirmMainRemovalModal";
import { DisplaySettingsModal } from "../components/DisplaySettingsModal";
import { ExternalOpenModal } from "../components/ExternalOpenModal";
import { IntroStudio } from "../components/IntroStudio";
import { MediaInsertionModal } from "../components/MediaInsertionModal";
import { OutputHistoryModal } from "../components/OutputHistoryModal";
import { PlayerSettingsModal } from "../components/PlayerSettingsModal";
import { PlaylistModal } from "../components/PlaylistModal";
import { RemoteControlModal } from "../components/RemoteControlModal";
import { VolumeSegmentsModal } from "../components/VolumeSegmentsModal";
import { WatermarkSettingsModal } from "../components/WatermarkSettingsModal";
import { YoutubeSettingsModal } from "../components/YoutubeSettingsModal";
import { CloseConfirmDialog, LeaveProjectDialog } from "./AppDialogs";
import type { LeaveAction } from "./types";
import type { UiPreferences } from "./useUiPreferences";
import type { ProjectViews } from "./useProjectViews";
import {
  ConcatRenderPanel,
  MaterialAnalysisPanel,
  MaterialEditorPanel,
  PlacementPanel,
  PreviewPanel,
  SubtitlesPanel,
} from "./WorkspacePanels";

export interface ModalHostProps {
  project: ProjectManifest;
  views: ProjectViews;
  ui: UiPreferences;
  renderDefaults: UserPreferences["renderDefaults"] | undefined;
  sortedAssets: SourceAsset[];
  sortedVideos: SourceAsset[];
  mainClips: ComponentProps<typeof PlaylistModal>["clips"];
  timelineDurationMs: number;
  isCurrent(): boolean;
  setNotice(message: string): void;
  /** Epoch-guarded project replacement (late results of a previous project are dropped). */
  setProject(project: ProjectManifest): void;
  replaceProject(project: ProjectManifest): void;
  updateAsset(asset: SourceAsset): void;
  refreshRenderDefaults(): void;
  removeBusy: boolean;
  onConfirmRemove(asset: SourceAsset): void;
  onDecidePlacement(assetId: string, placement: PlacementRequest): Promise<void>;
  /** Present while the unnamed-project leave guard waits for an answer. */
  leaveGuard?: {
    action: LeaveAction;
    busy: boolean;
    onCancel(): void;
    onSaveFirst(): void;
    onDiscard(): void;
  };
  /** Present while the second close confirmation is open. */
  closeConfirm?: {
    renderInProgress: boolean;
    powerActionStatus: PostSuccessPowerStatus;
    onContinue(): void;
    onConfirmClose(): void;
  };
}

/**
 * Every dialog and full-screen workspace the shell can show, in the original
 * stacking (DOM) order. Each one is gated by a flag from `useProjectViews`.
 */
export function ModalHost({
  project,
  views,
  ui,
  renderDefaults,
  sortedAssets,
  sortedVideos,
  mainClips,
  timelineDurationMs,
  isCurrent,
  setNotice,
  setProject,
  replaceProject,
  updateAsset,
  refreshRenderDefaults,
  removeBusy,
  onConfirmRemove,
  onDecidePlacement,
  leaveGuard,
  closeConfirm,
}: ModalHostProps) {
  const {
    showPlaylist,
    setShowPlaylist,
    showIntroStudio,
    setShowIntroStudio,
    showPlayerSettings,
    setShowPlayerSettings,
    showRemoteControl,
    setShowRemoteControl,
    showDisplaySettings,
    setShowDisplaySettings,
    showYoutubeSettings,
    setShowYoutubeSettings,
    showOutputHistory,
    setShowOutputHistory,
    showAiPublish,
    setShowAiPublish,
    showWatermarkSettings,
    setShowWatermarkSettings,
    showAiSettings,
    setShowAiSettings,
    externalAsset,
    setExternalAsset,
    volumeAsset,
    setVolumeAsset,
    showBgm,
    setShowBgm,
    confirmRemoveAsset,
    setConfirmRemoveAsset,
    mediaInsertionVideo,
    setMediaInsertionVideo,
    setMaterialAnalysisScope,
    setMaterialAnalysisAsset,
  } = views;
  return (
    <>
      <PreviewPanel
        project={project}
        views={views}
        renderDefaults={renderDefaults}
        onAssetUpdated={updateAsset}
        onProjectUpdated={setProject}
      />
      <MaterialEditorPanel project={project} views={views} assets={sortedAssets} />
      {showPlaylist && mainClips.length > 0 && (
        <PlaylistModal
          assets={project.sources}
          clips={mainClips}
          project={project}
          onClose={() => setShowPlaylist(false)}
          onAssetUpdated={updateAsset}
        />
      )}
      <ConcatRenderPanel project={project} views={views} mainClips={mainClips} onClosed={refreshRenderDefaults} />
      {showIntroStudio && (
        <IntroStudio
          project={project}
          videos={sortedVideos}
          onClose={() => setShowIntroStudio(false)}
          onProjectUpdated={setProject}
          onOpenMaterialAnalysis={(asset) => {
            setMaterialAnalysisScope("INTRO");
            setMaterialAnalysisAsset(asset);
          }}
        />
      )}
      {showPlayerSettings && <PlayerSettingsModal onClose={() => setShowPlayerSettings(false)} />}
      {showRemoteControl && <RemoteControlModal onClose={() => setShowRemoteControl(false)} />}
      {showDisplaySettings && (
        <DisplaySettingsModal
          textSize={ui.uiTextSize}
          zoomPercent={ui.uiZoom}
          showGridOutputTimes={ui.showGridOutputTimes}
          gridOutputIncludeIntro={ui.gridOutputIncludeIntro}
          onTextSizeChange={ui.setUiTextSize}
          onZoomChange={ui.setUiZoom}
          onShowGridOutputTimesChange={ui.changeShowGridOutputTimes}
          onGridOutputIncludeIntroChange={ui.changeGridOutputIncludeIntro}
          onClose={() => setShowDisplaySettings(false)}
        />
      )}
      {showYoutubeSettings && <YoutubeSettingsModal onClose={() => setShowYoutubeSettings(false)} />}
      {showOutputHistory && (
        <OutputHistoryModal
          onOpenYoutubeSettings={() => setShowYoutubeSettings(true)}
          onClose={() => setShowOutputHistory(false)}
        />
      )}
      {showAiPublish && (
        <AiPublishStudio project={project} onProjectUpdated={setProject} onClose={() => setShowAiPublish(false)} />
      )}
      {showWatermarkSettings && (
        <WatermarkSettingsModal
          project={project}
          onProjectUpdated={setProject}
          onClose={() => setShowWatermarkSettings(false)}
        />
      )}
      {showAiSettings && (
        <AiSettingsModal project={project} onProjectUpdated={setProject} onClose={() => setShowAiSettings(false)} />
      )}
      {externalAsset && <ExternalOpenModal asset={externalAsset} onClose={() => setExternalAsset(undefined)} />}
      {volumeAsset && (
        <VolumeSegmentsModal
          asset={project.sources.find((asset) => asset.id === volumeAsset.id) ?? volumeAsset}
          defaultVolumePercent={project.sourceAudioVolumePercent ?? 100}
          onClose={() => setVolumeAsset(undefined)}
          onAssetUpdated={updateAsset}
        />
      )}
      <MaterialAnalysisPanel
        project={project}
        views={views}
        isCurrent={isCurrent}
        setNotice={setNotice}
        onProjectUpdated={setProject}
      />
      <PlacementPanel project={project} views={views} anchors={sortedAssets} onDecide={onDecidePlacement} />
      {showBgm && (
        <BgmStudio
          project={project}
          timelineDurationMs={timelineDurationMs}
          onProjectUpdated={setProject}
          onClose={() => setShowBgm(false)}
        />
      )}
      <SubtitlesPanel
        project={project}
        views={views}
        timelineDurationMs={timelineDurationMs}
        onProjectUpdated={setProject}
      />
      {confirmRemoveAsset && (
        <ConfirmMainRemovalModal
          asset={confirmRemoveAsset}
          project={project}
          busy={removeBusy}
          onCancel={() => setConfirmRemoveAsset(undefined)}
          onConfirm={() => onConfirmRemove(confirmRemoveAsset)}
        />
      )}
      {leaveGuard && <LeaveProjectDialog {...leaveGuard} />}
      {mediaInsertionVideo && (
        <MediaInsertionModal
          project={project}
          video={project.sources.find((asset) => asset.id === mediaInsertionVideo.id) ?? mediaInsertionVideo}
          onProjectUpdated={replaceProject}
          onClose={() => setMediaInsertionVideo(undefined)}
        />
      )}
      {closeConfirm && (
        <CloseConfirmDialog
          renderInProgress={closeConfirm.renderInProgress}
          powerActionStatus={closeConfirm.powerActionStatus}
          subtitlesUnsaved={views.showSubtitles && views.unsavedSubtitles}
          onContinue={closeConfirm.onContinue}
          onConfirmClose={closeConfirm.onConfirmClose}
        />
      )}
    </>
  );
}

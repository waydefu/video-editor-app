import type { ComponentProps } from "react";
import type {
  PlacementRequest,
  PostSuccessPowerStatus,
  ProjectManifest,
  SourceAsset,
  UserPreferences,
} from "../../shared/domain";
import { AiSettingsModal } from "../components/AiSettingsModal";
import { ConfirmMainRemovalModal } from "../components/ConfirmMainRemovalModal";
import { DisplaySettingsModal } from "../components/DisplaySettingsModal";
import { ExternalOpenModal } from "../components/ExternalOpenModal";
import { MediaInsertionModal } from "../components/MediaInsertionModal";
import { PlayerSettingsModal } from "../components/PlayerSettingsModal";
import { PlaylistModal } from "../components/PlaylistModal";
import { RemoteControlModal } from "../components/RemoteControlModal";
import { VolumeSegmentsModal } from "../components/VolumeSegmentsModal";
import { WorkspaceDialogs } from "../workspace/WorkspaceHost";
import type { WorkspaceContext } from "../workspace/types";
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
  mainClips: ComponentProps<typeof PlaylistModal>["clips"];
  /** Context handed to the registry's dialog entries (see workspace/types.ts). */
  workspace: WorkspaceContext;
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
  mainClips,
  workspace,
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
    showPlayerSettings,
    setShowPlayerSettings,
    showRemoteControl,
    setShowRemoteControl,
    showDisplaySettings,
    setShowDisplaySettings,
    showAiSettings,
    setShowAiSettings,
    externalAsset,
    setExternalAsset,
    volumeAsset,
    setVolumeAsset,
    confirmRemoveAsset,
    setConfirmRemoveAsset,
    mediaInsertionVideo,
    setMediaInsertionVideo,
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
      <WorkspaceDialogs ctx={workspace} />
      {showPlayerSettings && <PlayerSettingsModal onClose={() => setShowPlayerSettings(false)} />}
      {showRemoteControl && <RemoteControlModal onClose={() => setShowRemoteControl(false)} />}
      {showDisplaySettings && (
        <DisplaySettingsModal
          zoomPercent={ui.uiZoom}
          showGridOutputTimes={ui.showGridOutputTimes}
          gridOutputIncludeIntro={ui.gridOutputIncludeIntro}
          onZoomChange={ui.setUiZoom}
          onShowGridOutputTimesChange={ui.changeShowGridOutputTimes}
          onGridOutputIncludeIntroChange={ui.changeGridOutputIncludeIntro}
          onClose={() => setShowDisplaySettings(false)}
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

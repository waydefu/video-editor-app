import { useCallback, useState } from "react";
import type { SourceAsset, SubtitleTimelineScope } from "../../shared/domain";
import type { MaterialEditorSection } from "../components/MaterialEditorModal";
import { WORKSPACE_REGISTRY } from "../workspace/registry";
import type { WorkspaceId } from "../workspace/types";
import { useWorkspaceRouter } from "../workspace/useWorkspaceRouter";

/**
 * Every "which dialog / workspace / selected asset is open" piece of state.
 * `closeProjectViews` is the single place that dismisses them when the active
 * project changes or a workspace is switched.
 */
export function useProjectViews() {
  const [selectedAsset, setSelectedAsset] = useState<SourceAsset>();
  const [showPlaylist, setShowPlaylist] = useState(false);
  const [showConcatRender, setShowConcatRender] = useState(false);
  const [concatRenderPurpose, setConcatRenderPurpose] = useState<"CONCAT" | "INTRO">("CONCAT");
  const [showIntroStudio, setShowIntroStudio] = useState(false);
  const [showPlayerSettings, setShowPlayerSettings] = useState(false);
  const [showAiSettings, setShowAiSettings] = useState(false);
  const [showDisplaySettings, setShowDisplaySettings] = useState(false);
  const [showYoutubeSettings, setShowYoutubeSettings] = useState(false);
  const [showOutputHistory, setShowOutputHistory] = useState(false);
  const [showRemoteControl, setShowRemoteControl] = useState(false);
  const [showAiPublish, setShowAiPublish] = useState(false);
  const [externalAsset, setExternalAsset] = useState<SourceAsset>();
  const [externalOpeningId, setExternalOpeningId] = useState<string>();
  const [volumeAsset, setVolumeAssetState] = useState<SourceAsset>();
  const [placementQueue, setPlacementQueue] = useState<string[]>([]);
  const [showSubtitles, setShowSubtitles] = useState(false);
  const [unsavedSubtitles, setUnsavedSubtitles] = useState(false);
  const [materialAnalysisAsset, setMaterialAnalysisAsset] = useState<SourceAsset>();
  const [materialAnalysisScope, setMaterialAnalysisScope] = useState<SubtitleTimelineScope>("MAIN");
  const [confirmRemoveAsset, setConfirmRemoveAsset] = useState<SourceAsset>();
  const [lastRemovedMainId, setLastRemovedMainId] = useState<string>();
  const [showFileMenu, setShowFileMenu] = useState(false);
  const [mediaInsertionVideo, setMediaInsertionVideoState] = useState<SourceAsset>();
  const [materialEditorAsset, setMaterialEditorAsset] = useState<SourceAsset>();
  const [materialEditorSection, setMaterialEditorSection] = useState<MaterialEditorSection>("CLIP");
  const router = useWorkspaceRouter();
  const activeWorkspace = router.page;

  const setVolumeAsset = (asset?: SourceAsset) => {
    if (!asset) {
      setVolumeAssetState(undefined);
      setMaterialEditorAsset(undefined);
      return;
    }
    if (materialEditorAsset?.id === asset.id) {
      setMaterialEditorAsset(undefined);
      setVolumeAssetState(asset);
      return;
    }
    setMaterialEditorAsset(asset);
    setMaterialEditorSection("VOLUME");
  };
  const setMediaInsertionVideo = (asset?: SourceAsset) => {
    if (!asset) {
      setMediaInsertionVideoState(undefined);
      setMaterialEditorAsset(undefined);
      return;
    }
    if (materialEditorAsset?.id === asset.id) {
      setMaterialEditorAsset(undefined);
      setMediaInsertionVideoState(asset);
      return;
    }
    setMaterialEditorAsset(asset);
    setMaterialEditorSection("INSERT");
  };

  /** Dismisses every dialog and the open page; `keepPage` leaves the page (and its drafts) alone. */
  const closeProjectViews = (options?: { keepPage?: boolean }) => {
    setSelectedAsset(undefined);
    setShowPlaylist(false);
    setShowConcatRender(false);
    setShowIntroStudio(false);
    setExternalAsset(undefined);
    setVolumeAssetState(undefined);
    setShowSubtitles(false);
    setUnsavedSubtitles(false);
    setConfirmRemoveAsset(undefined);
    setPlacementQueue([]);
    setLastRemovedMainId(undefined);
    setMaterialAnalysisAsset(undefined);
    setMediaInsertionVideoState(undefined);
    setShowAiSettings(false);
    setShowYoutubeSettings(false);
    setShowOutputHistory(false);
    setShowAiPublish(false);
    setMaterialEditorAsset(undefined);
    setShowFileMenu(false);
    setExternalOpeningId(undefined);
    if (!options?.keepPage) router.setPage("SOURCES");
  };
  /**
   * Switch step. Leaving a page asks its registered guard first (unsaved edits); a refused guard
   * keeps everything as is. Page entries become `activeWorkspace`; dialog entries open over 01.
   */
  const openWorkspace = async (workspace: WorkspaceId) => {
    if (workspace === activeWorkspace && workspace !== "SOURCES") return;
    const allowed = router.leave();
    if (allowed !== true && !(await allowed)) return;
    closeProjectViews();
    if (WORKSPACE_REGISTRY[workspace].kind === "page") router.setPage(workspace);
    if (workspace === "INTRO") setShowIntroStudio(true);
    else if (workspace === "SUBTITLES") setShowSubtitles(true);
    else if (workspace === "OUTPUTS") setShowOutputHistory(true);
    else if (workspace === "PUBLISH") setShowYoutubeSettings(true);
    else if (workspace === "AI_PUBLISH") setShowAiPublish(true);
  };
  const handleCardOpenMaterialAnalysis = useCallback((item: SourceAsset) => {
    setMaterialAnalysisScope("MAIN");
    setMaterialAnalysisAsset(item);
  }, []);

  return {
    selectedAsset,
    setSelectedAsset,
    showPlaylist,
    setShowPlaylist,
    showConcatRender,
    setShowConcatRender,
    concatRenderPurpose,
    setConcatRenderPurpose,
    showIntroStudio,
    setShowIntroStudio,
    showPlayerSettings,
    setShowPlayerSettings,
    showAiSettings,
    setShowAiSettings,
    showDisplaySettings,
    setShowDisplaySettings,
    showYoutubeSettings,
    setShowYoutubeSettings,
    showOutputHistory,
    setShowOutputHistory,
    showRemoteControl,
    setShowRemoteControl,
    showAiPublish,
    setShowAiPublish,
    externalAsset,
    setExternalAsset,
    externalOpeningId,
    setExternalOpeningId,
    volumeAsset,
    setVolumeAsset,
    placementQueue,
    setPlacementQueue,
    showSubtitles,
    setShowSubtitles,
    unsavedSubtitles,
    setUnsavedSubtitles,
    materialAnalysisAsset,
    setMaterialAnalysisAsset,
    materialAnalysisScope,
    setMaterialAnalysisScope,
    confirmRemoveAsset,
    setConfirmRemoveAsset,
    lastRemovedMainId,
    setLastRemovedMainId,
    showFileMenu,
    setShowFileMenu,
    mediaInsertionVideo,
    setMediaInsertionVideo,
    materialEditorAsset,
    setMaterialEditorAsset,
    materialEditorSection,
    setMaterialEditorSection,
    activeWorkspace,
    registerLeaveGuard: router.register,
    closeDialogs: () => closeProjectViews({ keepPage: true }),
    confirmLeavePage: router.leave,
    closePage: () => router.setPage("SOURCES"),
    closeProjectViews,
    openWorkspace,
    handleCardOpenMaterialAnalysis,
  };
}

export type ProjectViews = ReturnType<typeof useProjectViews>;

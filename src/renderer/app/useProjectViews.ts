import { useCallback, useState } from "react";
import type { SourceAsset, SubtitleTimelineScope } from "../../shared/domain";
import type { WorkspaceId } from "../workspace/types";
import { useWorkspaceRouter } from "../workspace/useWorkspaceRouter";

/**
 * Every "which dialog / workspace / selected asset is open" piece of state.
 * `closeProjectViews` is the single place that dismisses them when the active
 * project changes or a workspace is switched.
 */
export function useProjectViews() {
  const [selectedAsset, setSelectedAsset] = useState<SourceAsset>();
  const [showConcatRender, setShowConcatRender] = useState(false);
  const [concatRenderPurpose, setConcatRenderPurpose] = useState<"CONCAT" | "INTRO">("CONCAT");
  const [showPlayerSettings, setShowPlayerSettings] = useState(false);
  const [showAiSettings, setShowAiSettings] = useState(false);
  const [showDisplaySettings, setShowDisplaySettings] = useState(false);
  const [showRemoteControl, setShowRemoteControl] = useState(false);
  const [externalAsset, setExternalAsset] = useState<SourceAsset>();
  const [externalOpeningId, setExternalOpeningId] = useState<string>();
  const [volumeAsset, setVolumeAsset] = useState<SourceAsset>();
  const [placementQueue, setPlacementQueue] = useState<string[]>([]);
  const [unsavedSubtitles, setUnsavedSubtitles] = useState(false);
  const [materialAnalysisAsset, setMaterialAnalysisAsset] = useState<SourceAsset>();
  const [materialAnalysisScope, setMaterialAnalysisScope] = useState<SubtitleTimelineScope>("MAIN");
  const [confirmRemoveAsset, setConfirmRemoveAsset] = useState<SourceAsset>();
  const [lastRemovedMainId, setLastRemovedMainId] = useState<string>();
  const [showFileMenu, setShowFileMenu] = useState(false);
  const [mediaInsertionVideo, setMediaInsertionVideo] = useState<SourceAsset>();
  const router = useWorkspaceRouter();
  const activeWorkspace = router.page;

  /** Dismisses every dialog and the open page; `keepPage` leaves the page (and its drafts) alone. */
  const closeProjectViews = (options?: { keepPage?: boolean }) => {
    setSelectedAsset(undefined);
    setShowConcatRender(false);
    setExternalAsset(undefined);
    setVolumeAsset(undefined);
    setUnsavedSubtitles(false);
    setConfirmRemoveAsset(undefined);
    setPlacementQueue([]);
    setLastRemovedMainId(undefined);
    setMaterialAnalysisAsset(undefined);
    setMediaInsertionVideo(undefined);
    setShowAiSettings(false);
    setShowFileMenu(false);
    setExternalOpeningId(undefined);
    if (!options?.keepPage) router.setPage("SOURCES");
  };
  /**
   * Switch step. Leaving a page asks its registered guard first (unsaved edits); a refused guard
   * keeps everything as is.
   */
  const openWorkspace = async (workspace: WorkspaceId) => {
    if (workspace === activeWorkspace && workspace !== "SOURCES") return;
    const allowed = router.leave();
    if (allowed !== true && !(await allowed)) return;
    closeProjectViews();
    router.setPage(workspace);
  };
  const openMaterialAnalysis = useCallback((item: SourceAsset, scope: SubtitleTimelineScope = "MAIN") => {
    setMaterialAnalysisScope(scope);
    setMaterialAnalysisAsset(item);
  }, []);

  return {
    selectedAsset,
    setSelectedAsset,
    showConcatRender,
    setShowConcatRender,
    concatRenderPurpose,
    setConcatRenderPurpose,
    showPlayerSettings,
    setShowPlayerSettings,
    showAiSettings,
    setShowAiSettings,
    showDisplaySettings,
    setShowDisplaySettings,
    showRemoteControl,
    setShowRemoteControl,
    externalAsset,
    setExternalAsset,
    externalOpeningId,
    setExternalOpeningId,
    volumeAsset,
    setVolumeAsset,
    placementQueue,
    setPlacementQueue,
    unsavedSubtitles,
    setUnsavedSubtitles,
    materialAnalysisAsset,
    setMaterialAnalysisAsset,
    materialAnalysisScope,
    confirmRemoveAsset,
    setConfirmRemoveAsset,
    lastRemovedMainId,
    setLastRemovedMainId,
    showFileMenu,
    setShowFileMenu,
    mediaInsertionVideo,
    setMediaInsertionVideo,
    activeWorkspace,
    registerLeaveGuard: router.register,
    closeDialogs: () => closeProjectViews({ keepPage: true }),
    confirmLeavePage: router.leave,
    closePage: () => router.setPage("SOURCES"),
    closeProjectViews,
    openWorkspace,
    openMaterialAnalysis,
  };
}

export type ProjectViews = ReturnType<typeof useProjectViews>;

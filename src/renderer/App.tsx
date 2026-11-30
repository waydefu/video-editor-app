import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  AppInfo,
  BackgroundJobSnapshot,
  ImportProgress,
  ProjectHistoryState,
  ProjectChangedEvent,
  ProjectManifest,
  PostSuccessPowerStatus,
  SortMode,
  SourceAsset,
  SubtitleTimelineScope,
  UserPreferences,
  ViewMode,
} from "../shared/domain";
import { mainRenderSelections } from "../shared/editing-rules";
import { buildMainTimelineGroups, buildTimelinePlan } from "../shared/timeline-plan";
import { formatRenderClock } from "./format";
import { activeModal, useModalFocus } from "./modal-focus";
import { AssetCard, type AssetCardInsertion } from "./components/AssetCard";
import { ConcatRenderModal } from "./components/ConcatRenderModal";
import { IntroStudio } from "./components/IntroStudio";
import { PlaylistModal } from "./components/PlaylistModal";
import { PreviewModal } from "./components/PreviewModal";
import { ExternalOpenModal } from "./components/ExternalOpenModal";
import { PlayerSettingsModal } from "./components/PlayerSettingsModal";
import { VolumeSegmentsModal } from "./components/VolumeSegmentsModal";
import { PlacementModal } from "./components/PlacementModal";
import { BgmStudio } from "./components/BgmStudio";
import { SubtitleStudio } from "./components/SubtitleStudio";
import { ConfirmMainRemovalModal } from "./components/ConfirmMainRemovalModal";
import { MediaInsertionModal } from "./components/MediaInsertionModal";
import { AiSettingsModal } from "./components/AiSettingsModal";
import { DisplaySettingsModal } from "./components/DisplaySettingsModal";
import { YoutubeSettingsModal } from "./components/YoutubeSettingsModal";
import { OutputHistoryModal } from "./components/OutputHistoryModal";
import { AiPublishStudio } from "./components/AiPublishStudio";
import { MaterialEditorModal, type MaterialEditorSection } from "./components/MaterialEditorModal";
import { WatermarkSettingsModal } from "./components/WatermarkSettingsModal";
import { MaterialSubtitleAnalysisModal } from "./components/MaterialSubtitleAnalysisModal";
import { SafeDefaultButton } from "./components/SafeDefaultButton";
import { hasUnsavedUserEdits } from "./project-leave-guard";
import { RemoteControlModal } from "./components/RemoteControlModal";
import { UpdateCenter } from "./components/UpdateCenter";
import { formatBytes } from "./format";
import {
  applyGridOutputIncludeIntro,
  applyGridOutputTimesVisible,
  applyUiTextSize,
  applyUiZoom,
  readGridOutputIncludeIntro,
  readGridOutputTimesVisible,
  readUiTextSize,
  readUiZoom,
  stepUiZoom,
  type UiTextSize,
  type UiZoomPercent,
} from "./ui-preferences";

function projectScopeNeedsReview(project: ProjectManifest, scope: "MAIN" | "INTRO"): boolean {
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

type MainWorkspace = "SOURCES" | "INTRO" | "BGM" | "SUBTITLES" | "WATERMARK" | "OUTPUTS" | "PUBLISH" | "AI_PUBLISH";

const NO_CARD_INSERTIONS: AssetCardInsertion[] = [];

const SORT_LABELS: Record<SortMode, string> = {
  MANUAL_ORDER: "自訂順序",
  SMART_SEQUENCE: "智慧順序（時間 → 檔名 → 加入）",
  FILE_NAME: "自然檔名",
  CAPTURE_OR_FILE_TIME: "拍攝／檔案時間",
  ADDED_ORDER: "加入順序",
};

function playCloseChime(): void {
  if (typeof AudioContext === "undefined") return;
  try {
    const context = new AudioContext();
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.055, context.currentTime + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.48);
    gain.connect(context.destination);
    [659.25, 783.99].forEach((frequency, index) => {
      const tone = context.createOscillator();
      tone.type = "sine";
      tone.frequency.value = frequency;
      tone.connect(gain);
      tone.start(context.currentTime + index * 0.14);
      tone.stop(context.currentTime + 0.32 + index * 0.14);
    });
    setTimeout(() => {
      void context.close();
    }, 650);
  } catch {
    // Sound is a friendly enhancement; close confirmation remains usable without it.
  }
}

export function App() {
  useModalFocus();
  const [project, setProjectState] = useState<ProjectManifest>();
  const [appInfo, setAppInfo] = useState<AppInfo>();
  const [historyState, setHistoryState] = useState<ProjectHistoryState>({
    canUndo: false,
    canRedo: false,
    undoCount: 0,
    redoCount: 0,
  });
  const [historyBusy, setHistoryBusy] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>("GRID");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<ImportProgress>();
  const [notice, setNotice] = useState<string>();
  const [error, setError] = useState<string>();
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
  const [showWatermarkSettings, setShowWatermarkSettings] = useState(false);
  const [uiTextSize, setUiTextSize] = useState<UiTextSize>(() => readUiTextSize());
  const [uiZoom, setUiZoom] = useState<UiZoomPercent>(() => readUiZoom());
  const [showGridOutputTimes, setShowGridOutputTimes] = useState<boolean>(() => readGridOutputTimesVisible());
  const [gridOutputIncludeIntro, setGridOutputIncludeIntro] = useState<boolean>(() => readGridOutputIncludeIntro());
  const [renderDefaults, setRenderDefaults] = useState<UserPreferences["renderDefaults"]>();
  const [externalAsset, setExternalAsset] = useState<SourceAsset>();
  const [externalOpeningId, setExternalOpeningId] = useState<string>();
  const [volumeAsset, setVolumeAssetState] = useState<SourceAsset>();
  const [placementQueue, setPlacementQueue] = useState<string[]>([]);
  const [showBgm, setShowBgm] = useState(false);
  const [showSubtitles, setShowSubtitles] = useState(false);
  const [unsavedSubtitles, setUnsavedSubtitles] = useState(false);
  const [materialAnalysisAsset, setMaterialAnalysisAsset] = useState<SourceAsset>();
  const [materialAnalysisScope, setMaterialAnalysisScope] = useState<SubtitleTimelineScope>("MAIN");
  const [confirmRemoveAsset, setConfirmRemoveAsset] = useState<SourceAsset>();
  const [removeBusy, setRemoveBusy] = useState(false);
  const [lastRemovedMainId, setLastRemovedMainId] = useState<string>();
  const [showFileMenu, setShowFileMenu] = useState(false);
  /** Set while the unnamed-project leave guard dialog is open; names the action waiting behind it. */
  const [leaveAction, setLeaveAction] = useState<"NEW" | "OPEN">();
  const [projectFilePath, setProjectFilePath] = useState<string>();
  const [projectFileBusy, setProjectFileBusy] = useState(false);
  const [saveState, setSaveState] = useState<"SAVED" | "SAVING" | "ERROR">("SAVED");
  const [savedAt, setSavedAt] = useState<string>();
  const [backgroundJobs, setBackgroundJobs] = useState<BackgroundJobSnapshot[]>([]);
  const [powerActionStatus, setPowerActionStatus] = useState<PostSuccessPowerStatus>({ state: "IDLE" });
  const [mediaInsertionVideo, setMediaInsertionVideoState] = useState<SourceAsset>();
  const [draggingAssetId, setDraggingAssetId] = useState<string>();
  const [dragTargetAssetId, setDragTargetAssetId] = useState<string>();
  const [showCloseConfirmation, setShowCloseConfirmation] = useState(false);
  const [materialEditorAsset, setMaterialEditorAsset] = useState<SourceAsset>();
  const [materialEditorSection, setMaterialEditorSection] = useState<MaterialEditorSection>("CLIP");
  const [activeWorkspace, setActiveWorkspace] = useState<MainWorkspace>("SOURCES");
  const activeProjectIdRef = useRef<string | undefined>(undefined);
  // The generation is independent of the project ID: A → B → A can reopen the same manifest.
  const activeEpoch = useRef(0);
  const serverGeneration = useRef<number | undefined>(undefined);
  const lastProjectEvent = useRef<ProjectChangedEvent | undefined>(undefined);
  const activeFileOperation = useRef<object | undefined>(undefined);
  const activeImport = useRef<object | undefined>(undefined);
  const renderEpoch = activeEpoch.current;
  const isCurrent = () => activeEpoch.current === renderEpoch;
  const setProject = useCallback(
    (updated: React.SetStateAction<ProjectManifest | undefined>) => {
      if (activeEpoch.current !== renderEpoch) return;
      if (
        typeof updated !== "function" &&
        updated &&
        activeProjectIdRef.current &&
        updated.id !== activeProjectIdRef.current
      )
        return;
      setProjectState(updated);
    },
    [renderEpoch],
  );
  const adoptProjectResult = (
    updated: ProjectManifest,
    replaced: boolean,
    startedAt: number,
    eventAtStart: ProjectChangedEvent | undefined,
  ) => {
    const event = lastProjectEvent.current;
    const matchingEvent =
      event !== undefined &&
      event !== eventAtStart &&
      event.projectId === updated.id &&
      event.updatedAt === updated.updatedAt &&
      JSON.stringify(event.project) === JSON.stringify(updated);
    if (activeEpoch.current !== startedAt) {
      // The main process normally broadcasts a replacement before its invoke
      // resolves. Accept only that exact, single matching event, not A→B→A
      // (or an unrelated later edit in the reopened project).
      return Boolean(replaced && activeEpoch.current === startedAt + 1 && matchingEvent);
    }
    if (event !== eventAtStart && !matchingEvent) return false;
    if (replaced) {
      activeEpoch.current += 1;
      activeImport.current = undefined;
      setBusy(false);
      setProgress(undefined);
    }
    activeProjectIdRef.current = updated.id;
    setProjectState(updated);
    return true;
  };

  const draggingAssetIdRef = useRef<string | undefined>(undefined);
  const dragOrderRef = useRef<string[]>([]);
  const dragOriginIndexRef = useRef<number | undefined>(undefined);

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

  useEffect(() => {
    void Promise.all([
      window.sourceApp.getProject(),
      window.sourceApp.getProjectFileState(),
      window.sourceApp.getAppInfo(),
      window.sourceApp.getUserPreferences(),
    ])
      .then(([restored, fileState, info, preferences]) => {
        // Ignore a stale initial snapshot if a project-change event arrived first.
        if (activeEpoch.current === 0 && (!activeProjectIdRef.current || activeProjectIdRef.current === restored.id)) {
          activeProjectIdRef.current = restored.id;
          setProjectState(restored);
          setProjectFilePath(fileState.filePath);
          if (fileState.recoveryNotice) setNotice(fileState.recoveryNotice);
        }
        setAppInfo(info);
        setViewMode(preferences.viewMode);
        setRenderDefaults(preferences.renderDefaults);
      })
      .catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : String(reason));
      });
    // Test doubles may return nothing; real preload always returns this listener's unsubscribe.
    const offImportProgress = window.sourceApp.onImportProgress((value) => {
      if (
        activeImport.current &&
        (!value.projectId || value.projectId === activeProjectIdRef.current) &&
        (value.generation === undefined ||
          serverGeneration.current === undefined ||
          value.generation === serverGeneration.current)
      )
        setProgress(value);
    });
    return () => offImportProgress?.();
  }, []);

  useEffect(() => {
    void window.sourceApp
      .getPostSuccessPowerStatus?.()
      .then(setPowerActionStatus)
      .catch(() => undefined);
    const offPowerStatus = window.sourceApp.onPostSuccessPowerStatus?.(setPowerActionStatus);
    return () => offPowerStatus?.();
  }, []);

  useEffect(() => {
    if (!window.sourceApp.onProjectChanged) return;
    const offProjectChanged = window.sourceApp.onProjectChanged((change) => {
      if (
        change.generation !== undefined &&
        serverGeneration.current !== undefined &&
        change.generation < serverGeneration.current
      )
        return;
      if (
        activeProjectIdRef.current !== change.projectId ||
        (change.generation !== undefined &&
          serverGeneration.current !== undefined &&
          change.generation !== serverGeneration.current)
      ) {
        activeEpoch.current += 1;
        activeProjectIdRef.current = change.projectId;
        activeImport.current = undefined;
        setProgress(undefined);
        setBusy(false);
        setHistoryBusy(false);
        setRemoveBusy(false);
        setError(undefined);
        closeProjectViews();
        setLeaveAction(undefined);
        setActiveWorkspace("SOURCES");
        setShowFileMenu(false);
        setShowCloseConfirmation(false);
        setDraggingAssetId(undefined);
        setDragTargetAssetId(undefined);
        draggingAssetIdRef.current = undefined;
        dragOrderRef.current = [];
        dragOriginIndexRef.current = undefined;
      }
      serverGeneration.current = change.generation;
      lastProjectEvent.current = change;
      setProjectState(structuredClone(change.project));
      setProjectFilePath(change.filePath);
      setSaveState("SAVED");
      setSavedAt(change.updatedAt);
      setNotice(`專案「${change.project.name}」已同步保存（${change.changedSections.join("、")}）。`);
    });
    return () => offProjectChanged?.();
  }, []);

  useEffect(() => {
    const getJobs = window.sourceApp.getBackgroundJobs;
    const onJobs = window.sourceApp.onBackgroundJobs;
    if (!getJobs || !onJobs) return;
    void getJobs()
      .then(setBackgroundJobs)
      .catch(() => undefined);
    return onJobs(setBackgroundJobs);
  }, []);

  useEffect(() => applyUiTextSize(uiTextSize), [uiTextSize]);
  useEffect(() => applyUiZoom(uiZoom), [uiZoom]);

  const changeUiZoom = useCallback((direction: -1 | 1) => {
    setUiZoom((current) => stepUiZoom(current, direction));
  }, []);

  useEffect(() => {
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey || event.altKey || event.metaKey) return;
      event.preventDefault();
      changeUiZoom(event.deltaY < 0 ? 1 : -1);
    };
    const onZoomKey = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.altKey || event.metaKey) return;
      const zoomIn = event.key === "ArrowUp" || event.key === "+" || event.key === "=";
      const zoomOut = event.key === "ArrowDown" || event.key === "-" || event.key === "_";
      if (!zoomIn && !zoomOut && event.key !== "0") return;
      event.preventDefault();
      if (event.key === "0") setUiZoom(100);
      else changeUiZoom(zoomIn ? 1 : -1);
    };
    window.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onZoomKey);
    return () => {
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onZoomKey);
    };
  }, [changeUiZoom]);

  useEffect(() => {
    const offAppCloseRequested = window.sourceApp.onAppCloseRequested(() => {
      setShowCloseConfirmation(true);
      playCloseChime();
    });
    return () => offAppCloseRequested?.();
  }, []);

  useEffect(() => {
    if (!project) return;
    void window.sourceApp
      .getProjectHistoryState()
      .then((state) => {
        if (isCurrent()) setHistoryState(state);
      })
      .catch(() => undefined);
  }, [project]);

  const updateAsset = useCallback(
    (updated: SourceAsset) => {
      if (!isCurrent()) return;
      setProject((current) =>
        current
          ? { ...current, sources: current.sources.map((asset) => (asset.id === updated.id ? updated : asset)) }
          : current,
      );
      setSelectedAsset((current) => (current?.id === updated.id ? updated : current));
    },
    [renderEpoch, setProject],
  );
  const replaceProject = useCallback((updated: ProjectManifest) => setProject(structuredClone(updated)), [setProject]);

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
  /** Per-asset insertion data computed once per project change instead of once per card per render. */
  const insertionDataByAsset = useMemo(() => {
    const data = new Map<string, { insertions: AssetCardInsertion[]; occurrences: number }>();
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
  }, [project, sourceById]);
  const gridHandlersRef = useRef<{
    sortedAssets: SourceAsset[];
    moveAsset(assetId: string, toIndex: number): Promise<void>;
    openExternalDirect(asset: SourceAsset): Promise<void>;
    beginGridDrag(assetId: string): void;
    moveGridDragOver(assetId: string): void;
    finishGridDrag(): Promise<void>;
  }>(undefined);
  const handleCardMove = useCallback((assetId: string, delta: -1 | 1) => {
    const latest = gridHandlersRef.current;
    if (!latest) return;
    const index = latest.sortedAssets.findIndex((item) => item.id === assetId);
    void latest.moveAsset(assetId, index + delta);
  }, []);
  const handleCardOpenExternalDirect = useCallback((asset: SourceAsset) => {
    void gridHandlersRef.current?.openExternalDirect(asset);
  }, []);
  const handleCardGridDragStart = useCallback((assetId: string) => gridHandlersRef.current?.beginGridDrag(assetId), []);
  const handleCardGridDragEnter = useCallback(
    (assetId: string) => gridHandlersRef.current?.moveGridDragOver(assetId),
    [],
  );
  const handleCardGridDragEnd = useCallback(() => void gridHandlersRef.current?.finishGridDrag(), []);
  const handleCardOpenMaterialAnalysis = useCallback((item: SourceAsset) => {
    setMaterialAnalysisScope("MAIN");
    setMaterialAnalysisAsset(item);
  }, []);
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
  /**
   * Lead time before the first Main clip in a CONCAT render: confirmed intro
   * output plus the main-start card, following the current render defaults.
   */
  const gridOutputOffsetMs = useMemo(() => {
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
  }, [project, renderDefaults]);
  /** Per-anchor output groups from the canonical Main plan, including inserted media. */
  const assetOutputRanges = useMemo(() => {
    const ranges = new Map<
      string,
      Array<{ startMs: number; endMs: number; sourceDurationMs: number; insertedDurationMs: number }>
    >();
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
  }, [project, showGridOutputTimes, gridOutputIncludeIntro, gridOutputOffsetMs]);

  const changeShowGridOutputTimes = (visible: boolean) => {
    applyGridOutputTimesVisible(visible);
    setShowGridOutputTimes(visible);
  };
  const changeGridOutputIncludeIntro = (include: boolean) => {
    applyGridOutputIncludeIntro(include);
    setGridOutputIncludeIntro(include);
  };
  const refreshRenderDefaults = useCallback(() => {
    void window.sourceApp
      .getUserPreferences()
      .then((preferences) => setRenderDefaults(preferences.renderDefaults))
      .catch(() => undefined);
  }, []);

  const closeProjectViews = () => {
    setSelectedAsset(undefined);
    setShowPlaylist(false);
    setShowConcatRender(false);
    setShowIntroStudio(false);
    setExternalAsset(undefined);
    setVolumeAssetState(undefined);
    setShowBgm(false);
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
    setShowWatermarkSettings(false);
    setMaterialEditorAsset(undefined);
    setShowFileMenu(false);
    setExternalOpeningId(undefined);
  };
  const openWorkspace = (workspace: MainWorkspace) => {
    closeProjectViews();
    setActiveWorkspace(workspace);
    if (workspace === "INTRO") setShowIntroStudio(true);
    else if (workspace === "BGM") setShowBgm(true);
    else if (workspace === "SUBTITLES") setShowSubtitles(true);
    else if (workspace === "WATERMARK") setShowWatermarkSettings(true);
    else if (workspace === "OUTPUTS") setShowOutputHistory(true);
    else if (workspace === "PUBLISH") setShowYoutubeSettings(true);
    else if (workspace === "AI_PUBLISH") setShowAiPublish(true);
  };

  const runHistory = useCallback(
    async (direction: "UNDO" | "REDO") => {
      if (historyBusy) return;
      setHistoryBusy(true);
      setError(undefined);
      setNotice(undefined);
      try {
        const restored =
          direction === "UNDO" ? await window.sourceApp.undoProject() : await window.sourceApp.redoProject();
        if (!isCurrent()) return;
        closeProjectViews();
        setProject(restored);
        setNotice(
          direction === "UNDO"
            ? "已復原上一步專案修改；來源媒體未受影響。"
            : "已重做下一步專案修改；來源媒體未受影響。",
        );
        const nextHistory = await window.sourceApp.getProjectHistoryState();
        if (isCurrent()) setHistoryState(nextHistory);
      } catch (reason) {
        if (isCurrent()) setError(reason instanceof Error ? reason.message : String(reason));
      } finally {
        if (isCurrent()) setHistoryBusy(false);
      }
    },
    [historyBusy, renderEpoch, setProject],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.altKey || event.metaKey || activeModal()) return;
      const target = event.target as HTMLElement | null;
      if (target?.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target?.tagName ?? "")) return;
      const key = event.key.toLowerCase();
      const direction = key === "y" || (key === "z" && event.shiftKey) ? "REDO" : key === "z" ? "UNDO" : undefined;
      if (!direction) return;
      event.preventDefault();
      const available = direction === "UNDO" ? historyState.canUndo : historyState.canRedo;
      if (available) void runHistory(direction);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [historyState, runHistory]);

  /** Resolves true only when a project file was actually written (false on cancel or error). */
  const saveProjectFile = async (saveAs: boolean): Promise<boolean> => {
    if (activeFileOperation.current) return false;
    const operation = {};
    activeFileOperation.current = operation;
    const startedAt = activeEpoch.current;
    const eventAtStart = lastProjectEvent.current;
    setProjectFileBusy(true);
    setSaveState("SAVING");
    setError(undefined);
    setShowFileMenu(false);
    try {
      const result = saveAs ? await window.sourceApp.saveProjectAs() : await window.sourceApp.saveProject();
      if (!result) {
        if (activeEpoch.current === startedAt) setSaveState("SAVED");
        return false;
      }
      if (!adoptProjectResult(result.project, saveAs, startedAt, eventAtStart)) {
        if (activeEpoch.current === startedAt) setSaveState("SAVED");
        return false;
      }
      setProjectFilePath(result.filePath);
      setSaveState("SAVED");
      setSavedAt(result.project.updatedAt);
      setNotice(`專案「${result.project.name}」已安全儲存。來源媒體與 cache 未複製或修改。`);
      return true;
    } catch (reason) {
      if (activeEpoch.current === startedAt) {
        setSaveState("ERROR");
        setError(reason instanceof Error ? reason.message : String(reason));
      }
      return false;
    } finally {
      if (activeFileOperation.current === operation) {
        activeFileOperation.current = undefined;
        setProjectFileBusy(false);
      }
    }
  };

  const createNewProject = async () => {
    if (activeFileOperation.current) return;
    const operation = {};
    activeFileOperation.current = operation;
    const startedAt = activeEpoch.current;
    const eventAtStart = lastProjectEvent.current;
    setProjectFileBusy(true);
    setError(undefined);
    setShowFileMenu(false);
    setLeaveAction(undefined);
    try {
      const result = await window.sourceApp.newProject();
      if (!adoptProjectResult(result.project, true, startedAt, eventAtStart)) return;
      closeProjectViews();
      setProjectFilePath(undefined);
      setSaveState("SAVED");
      setSavedAt(result.project.updatedAt);
      setNotice("已建立新專案。完成後請用「另存專案…」命名儲存；原專案檔未變更。");
    } catch (reason) {
      if (activeEpoch.current === startedAt) setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (activeFileOperation.current === operation) {
        activeFileOperation.current = undefined;
        setProjectFileBusy(false);
      }
    }
  };

  /** New and Open share one guard: an unnamed project with user edits is only left after save, discard, or cancel. */
  const requestLeaveProject = (action: "NEW" | "OPEN") => {
    if (activeFileOperation.current) return;
    setShowFileMenu(false);
    if (!projectFilePath && project && hasUnsavedUserEdits(project)) setLeaveAction(action);
    else void (action === "NEW" ? createNewProject() : openProjectFile());
  };

  const saveThenLeaveProject = async () => {
    const action = leaveAction;
    setLeaveAction(undefined);
    if (!action || !(await saveProjectFile(true))) return;
    if (action === "NEW") await createNewProject();
    else await openProjectFile();
  };

  const discardAndLeaveProject = () => (leaveAction === "OPEN" ? openProjectFile() : createNewProject());

  const openProjectFile = async () => {
    if (activeFileOperation.current) return;
    const operation = {};
    activeFileOperation.current = operation;
    const startedAt = activeEpoch.current;
    const eventAtStart = lastProjectEvent.current;
    setProjectFileBusy(true);
    setError(undefined);
    setShowFileMenu(false);
    setLeaveAction(undefined);
    try {
      const result = await window.sourceApp.openProject();
      if (!result) return;
      if (!adoptProjectResult(result.project, true, startedAt, eventAtStart)) return;
      closeProjectViews();
      setProjectFilePath(result.filePath);
      setNotice(
        `已開啟專案「${result.project.name}」；來源檔仍以唯讀引用。${result.backupNotice ? ` ${result.backupNotice}` : ""}`,
      );
    } catch (reason) {
      if (activeEpoch.current === startedAt) setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (activeFileOperation.current === operation) {
        activeFileOperation.current = undefined;
        setProjectFileBusy(false);
      }
    }
  };

  const runImport = async (mode: "FILES" | "FOLDER") => {
    const job = {};
    activeImport.current = job;
    const ownsImport = () => isCurrent() && activeImport.current === job;
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    setProgress({ phase: "DISCOVERING", discovered: 0, processed: 0 });
    try {
      const result = mode === "FILES" ? await window.sourceApp.chooseFiles() : await window.sourceApp.chooseFolder();
      if (!ownsImport() || (activeProjectIdRef.current && result.project.id !== activeProjectIdRef.current)) return;
      setProject(result.project);
      setPlacementQueue(result.addedAssetIds.filter((id) => result.project.pendingAssetIds.includes(id)));
      if (!result.cancelled) {
        setNotice(
          `已加入 ${result.addedCount} 項${result.duplicateCount ? `，略過 ${result.duplicateCount} 個重複項目` : ""}${
            result.unsupportedCount ? `，略過 ${result.unsupportedCount} 個不支援檔案` : ""
          }。`,
        );
        if (result.errors.length) setError(result.errors.join("\n"));
      }
    } catch (reason) {
      if (ownsImport()) setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (ownsImport()) {
        activeImport.current = undefined;
        setBusy(false);
        setProgress(undefined);
      }
    }
  };

  const moveAsset = async (assetId: string, toIndex: number) => {
    try {
      const updated = await window.sourceApp.moveTimelineAsset(assetId, toIndex);
      if (!isCurrent()) return;
      setProject(updated);
      setNotice("素材順序已保存；對應字幕已依目前疊化秒數同步移動。");
    } catch (reason) {
      if (!isCurrent()) return;
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const beginGridDrag = (assetId: string) => {
    if (!project || viewMode !== "GRID") return;
    const originIndex = project.timelineOrder.indexOf(assetId);
    if (originIndex < 0) return;
    draggingAssetIdRef.current = assetId;
    dragOriginIndexRef.current = originIndex;
    dragOrderRef.current = [...project.timelineOrder];
    setDraggingAssetId(assetId);
    setDragTargetAssetId(assetId);
  };

  const moveGridDragOver = (targetAssetId: string) => {
    const sourceAssetId = draggingAssetIdRef.current;
    if (!sourceAssetId || sourceAssetId === targetAssetId) return;
    const nextOrder = [...dragOrderRef.current];
    const sourceIndex = nextOrder.indexOf(sourceAssetId);
    const targetIndex = nextOrder.indexOf(targetAssetId);
    if (sourceIndex < 0 || targetIndex < 0) return;
    nextOrder.splice(sourceIndex, 1);
    nextOrder.splice(targetIndex, 0, sourceAssetId);
    dragOrderRef.current = nextOrder;
    setDragTargetAssetId(targetAssetId);
    setProject((current) => (current ? { ...current, timelineOrder: nextOrder, sortMode: "MANUAL_ORDER" } : current));
  };

  const finishGridDrag = async () => {
    const sourceAssetId = draggingAssetIdRef.current;
    if (!sourceAssetId) return;
    const originIndex = dragOriginIndexRef.current;
    const finalIndex = dragOrderRef.current.indexOf(sourceAssetId);
    draggingAssetIdRef.current = undefined;
    dragOriginIndexRef.current = undefined;
    dragOrderRef.current = [];
    setDraggingAssetId(undefined);
    setDragTargetAssetId(undefined);
    if (originIndex === finalIndex || finalIndex < 0) return;
    setError(undefined);
    try {
      const updated = await window.sourceApp.moveTimelineAsset(sourceAssetId, finalIndex);
      if (!isCurrent()) return;
      setProject(updated);
      setNotice(`已將素材移到第 ${finalIndex + 1} 項；對應字幕已依目前疊化秒數同步移動。`);
    } catch (reason) {
      if (!isCurrent()) return;
      setError(reason instanceof Error ? reason.message : String(reason));
      try {
        setProject(await window.sourceApp.getProject());
      } catch {
        /* Keep the last visible state if reload also fails. */
      }
    }
  };

  const decidePlacement = async (assetId: string, placement: import("../shared/domain").PlacementRequest) => {
    const updated = await window.sourceApp.placeAsset(assetId, placement);
    if (!isCurrent()) return;
    setProject(updated);
    setPlacementQueue((current) => current.filter((id) => id !== assetId));
    if (placement.action !== "PENDING") setNotice("素材已插入指定位置；後方字幕順序與時間已依疊化設定同步重算。");
  };

  const changeSort = async (sortMode: SortMode) => {
    setError(undefined);
    try {
      setProject(await window.sourceApp.setSortMode(sortMode));
    } catch (reason) {
      if (!isCurrent()) return;
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const changeViewMode = async (next: ViewMode) => {
    const previous = viewMode;
    setViewMode(next);
    setError(undefined);
    try {
      await window.sourceApp.updateUserPreferences({ viewMode: next });
    } catch (reason) {
      setViewMode(previous);
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const removeAsset = async (asset: SourceAsset) => {
    setRemoveBusy(true);
    try {
      const updated = await window.sourceApp.removeMainAsset(asset.id);
      if (!isCurrent()) return;
      setProject(updated);
      setLastRemovedMainId(asset.id);
      setNotice(`已從正片移除 ${asset.fileName}；來源檔、proxy 與 Intro 引用仍保留。`);
      setConfirmRemoveAsset(undefined);
    } catch (reason) {
      if (!isCurrent()) return;
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (isCurrent()) setRemoveBusy(false);
    }
  };

  const restoreMainAsset = async (assetId: string) => {
    try {
      const updated = await window.sourceApp.restoreMainAsset(assetId);
      if (!isCurrent()) return;
      setProject(updated);
      setLastRemovedMainId(undefined);
      const asset = updated.sources.find((item) => item.id === assetId);
      setNotice(`已恢復 ${asset?.fileName ?? "素材"} 到原本的正片位置與設定。`);
    } catch (reason) {
      if (!isCurrent()) return;
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const openExternalDirect = async (asset: SourceAsset) => {
    setExternalOpeningId(asset.id);
    setError(undefined);
    try {
      const result = await window.sourceApp.openExternalMedia(asset.id, "ORIGINAL");
      if (!isCurrent()) return;
      if (result.status === "USE_INTERNAL") {
        setSelectedAsset(asset);
        setError(result.message ?? "外部播放器無法啟動，已改用 App 內建預覽。");
      } else {
        setNotice(
          result.message ??
            `已使用 ${result.playerLabel} 開啟 ${asset.fileName} 的唯讀意圖原檔；實際來源保護仍取決於外部播放器。`,
        );
      }
    } catch (reason) {
      if (!isCurrent()) return;
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (isCurrent()) setExternalOpeningId(undefined);
    }
  };

  gridHandlersRef.current = {
    sortedAssets,
    moveAsset,
    openExternalDirect,
    beginGridDrag,
    moveGridDragOver,
    finishGridDrag,
  };

  if (!project) {
    return (
      <main className="app-shell loading-shell">
        {error ? (
          <p className="notice error" role="alert">
            無法恢復來源專案：{error}
          </p>
        ) : (
          <>
            <span className="spinner" />
            <p>正在恢復來源專案…</p>
          </>
        )}
      </main>
    );
  }

  const renderInProgress = backgroundJobs.some((job) => job.kind === "CONCAT_RENDER" && job.status === "RUNNING");

  return (
    <main className="app-shell">
      {powerActionStatus.state !== "IDLE" && (
        <section
          className={`power-action-banner is-${powerActionStatus.state.toLowerCase()}`}
          role={powerActionStatus.state === "FAILED" ? "alert" : "status"}
          aria-live="polite"
        >
          <div>
            <strong>
              {powerActionStatus.state === "SCHEDULED"
                ? `${powerActionStatus.secondsRemaining ?? 0} 秒後${powerActionStatus.action === "HIBERNATE" ? "自動休眠" : powerActionStatus.action === "SLEEP" ? "自動睡眠" : "自動關機"}`
                : powerActionStatus.state === "EXECUTING"
                  ? "正在執行自動電源動作"
                  : powerActionStatus.state === "FAILED"
                    ? "自動電源動作失敗"
                    : "自動電源動作已取消"}
            </strong>
            <small>{powerActionStatus.message}</small>
          </div>
          {powerActionStatus.state === "SCHEDULED" && (
            <button
              className="cancel-button"
              type="button"
              onClick={() => void window.sourceApp.cancelPostSuccessPower?.()}
            >
              取消自動電源動作
            </button>
          )}
        </section>
      )}
      <header className="topbar">
        <div className="topbar-left">
          <div className="brand-lockup">
            <span className="brand-mark">SW</span>
            <div>
              <strong>SceneryWalker</strong>
              <small>素材整理與預覽</small>
            </div>
          </div>
          <div className="file-menu">
            <button
              className="file-menu-button"
              type="button"
              aria-haspopup="menu"
              aria-expanded={showFileMenu}
              disabled={projectFileBusy}
              onClick={() => setShowFileMenu((value) => !value)}
            >
              檔案 ▾
            </button>
            {showFileMenu && (
              <div className="file-menu-popover" role="menu">
                <div className="file-menu-project">
                  <strong>{project.name}</strong>
                  <small title={projectFilePath}>{projectFilePath ?? "尚未另存為專案檔"}</small>
                </div>
                <button role="menuitem" type="button" onClick={() => requestLeaveProject("NEW")}>
                  新增專案
                </button>
                <button
                  role="menuitem"
                  type="button"
                  disabled={!projectFilePath}
                  onClick={() => void saveProjectFile(false)}
                >
                  儲存專案
                </button>
                <button role="menuitem" type="button" onClick={() => void saveProjectFile(true)}>
                  另存專案…
                </button>
                <button role="menuitem" type="button" onClick={() => requestLeaveProject("OPEN")}>
                  開啟舊專案…
                </button>
              </div>
            )}
          </div>
        </div>
        <div className="topbar-actions">
          <div className="history-controls" aria-label="復原與重做">
            <button
              type="button"
              disabled={historyBusy || !historyState.canUndo}
              title="復原上一步（Ctrl+Z）"
              onClick={() => void runHistory("UNDO")}
            >
              ↶ 復原
            </button>
            <button
              type="button"
              disabled={historyBusy || !historyState.canRedo}
              title="重做下一步（Ctrl+Y）"
              onClick={() => void runHistory("REDO")}
            >
              ↷ 重做
            </button>
          </div>
          <UpdateCenter version={appInfo?.version} />
          <button
            className="settings-button display-settings-button"
            type="button"
            aria-label="Aa 設定"
            title="介面文字與縮放設定"
            onClick={() => setShowDisplaySettings(true)}
          >
            Aa 設定 · {uiZoom}%
          </button>
          <button className="settings-button ai-settings-button" type="button" onClick={() => setShowAiSettings(true)}>
            ✦ AI 帳號／故事
          </button>
          <button
            className="settings-button youtube-settings-button"
            type="button"
            onClick={() => setShowYoutubeSettings(true)}
          >
            平台上傳設定
          </button>
          <button
            className="settings-button output-history-button"
            type="button"
            onClick={() => setShowOutputHistory(true)}
          >
            ▣ 預覽檔案庫
          </button>
          <button className="settings-button" type="button" onClick={() => setShowPlayerSettings(true)}>
            ⚙ 播放設定
          </button>
          <button
            className="settings-button remote-control-button"
            type="button"
            onClick={() => setShowRemoteControl(true)}
          >
            ◉ iPhone 遠端
          </button>
          <div className="protection-pill">
            <span>●</span>
            <div>
              <strong>來源唯讀保護已開啟</strong>
              <small>移除清單 ≠ 刪除檔案</small>
            </div>
          </div>
          <span className={`save-state save-state-${saveState}`} role="status">
            {saveState === "SAVING"
              ? "保存中…"
              : saveState === "ERROR"
                ? "保存失敗"
                : `已保存${savedAt ? ` ${new Date(savedAt).toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit" })}` : ""}`}
          </span>
        </div>
      </header>

      <section className={project.sources.length ? "hero hero--loaded" : "hero"}>
        <div>
          {project.sources.length > 0 ? (
            <h1>{project.name || "素材專案"}</h1>
          ) : (
            <>
              <h1>匯入影片與照片</h1>
              <p>依拍攝時間或檔名排序素材，預覽後再輸出。</p>
            </>
          )}
          <div className="hero-actions">
            <button className="primary-button" type="button" disabled={busy} onClick={() => void runImport("FILES")}>
              <span>＋</span> 選擇多個檔案
            </button>
            <button className="secondary-button" type="button" disabled={busy} onClick={() => void runImport("FOLDER")}>
              選擇來源資料夾
            </button>
            {busy && (
              <button className="cancel-button" type="button" onClick={() => void window.sourceApp.cancelImport()}>
                取消載入
              </button>
            )}
          </div>
        </div>
        <div className="hero-summary">
          <div>
            <strong>{project.sources.length}</strong>
            <span>素材項目</span>
          </div>
          <div>
            <strong>{formatBytes(totalBytes)}</strong>
            <span>來源總大小</span>
          </div>
          <div>
            <strong>{project.sources.filter((asset) => asset.kind === "VIDEO").length}</strong>
            <span>影片</span>
          </div>
          <div>
            <strong>{project.sources.filter((asset) => asset.kind === "IMAGE").length}</strong>
            <span>照片</span>
          </div>
        </div>
      </section>

      {busy && (
        <section className="progress-banner" aria-live="polite">
          <span className="spinner" />
          <div>
            <strong>{progress?.phase === "ADDING" ? "正在加入來源清單" : "正在找尋支援的媒體"}</strong>
            <span>{progress?.currentName ?? "請稍候…"}</span>
          </div>
          <span>
            {progress?.processed ?? 0} / {progress?.discovered ?? 0}
          </span>
        </section>
      )}
      {backgroundJobs.length > 0 && (
        <section className="background-jobs-banner" aria-live="polite" aria-label="背景工作進度">
          <div>
            <strong>背景工作</strong>
            <span>
              {renderInProgress
                ? "轉檔尚未完成：Windows 防睡眠保護已開啟，App 也暫時不可關閉。"
                : "關閉功能視窗不會中斷；完成後結果會保存到專案或預覽檔案庫。"}
            </span>
          </div>
          <div className="background-jobs-list">
            {backgroundJobs.slice(0, 4).map((job) => (
              <span className={`background-job is-${job.status.toLowerCase()}`} key={job.id}>
                <b>
                  {job.status === "RUNNING"
                    ? "●"
                    : job.status === "COMPLETED"
                      ? "✓"
                      : job.status === "CANCELLED"
                        ? "Ⅱ"
                        : "!"}
                </b>
                {job.label}
                {job.status === "RUNNING" && job.percent !== undefined
                  ? ` ${job.percent}%`
                  : job.status === "COMPLETED"
                    ? " 完成"
                    : job.status === "FAILED"
                      ? " 失敗"
                      : " 已取消"}
                {job.kind === "CONCAT_RENDER" && job.attemptElapsedMs !== undefined
                  ? ` · 已耗時 ${formatRenderClock(job.attemptElapsedMs)}`
                  : ""}
              </span>
            ))}
          </div>
        </section>
      )}
      {notice && (
        <div className="notice success notice-with-action" role="status">
          <span>{notice}</span>
          {lastRemovedMainId && project.excludedMainAssetIds.includes(lastRemovedMainId) && (
            <button type="button" onClick={() => void restoreMainAsset(lastRemovedMainId)}>
              撤銷，恢復正片
            </button>
          )}
        </div>
      )}
      {error && (
        <div className="notice error" role="alert">
          {error}
        </div>
      )}

      <section className="library-section">
        <nav className="workspace-nav" aria-label="主要工作區">
          <button className={activeWorkspace === "SOURCES" ? "active" : ""} onClick={() => openWorkspace("SOURCES")}>
            01 素材與順序
          </button>
          <button className={activeWorkspace === "INTRO" ? "active" : ""} onClick={() => openWorkspace("INTRO")}>
            02 片頭
          </button>
          <button className={activeWorkspace === "BGM" ? "active" : ""} onClick={() => openWorkspace("BGM")}>
            03 配樂
          </button>
          <button
            className={activeWorkspace === "SUBTITLES" ? "active" : ""}
            onClick={() => openWorkspace("SUBTITLES")}
          >
            04 字幕
          </button>
          <button
            className={activeWorkspace === "WATERMARK" ? "active" : ""}
            onClick={() => openWorkspace("WATERMARK")}
          >
            05 浮水印
          </button>
          <button className={activeWorkspace === "OUTPUTS" ? "active" : ""} onClick={() => openWorkspace("OUTPUTS")}>
            06 預覽輸出／成品庫
          </button>
          <button className={activeWorkspace === "PUBLISH" ? "active" : ""} onClick={() => openWorkspace("PUBLISH")}>
            07 發布設定
          </button>
          <button
            className={activeWorkspace === "AI_PUBLISH" ? "active" : ""}
            onClick={() => openWorkspace("AI_PUBLISH")}
          >
            08 AI 發布素材
          </button>
        </nav>
        <div className="library-toolbar">
          <div>
            <span className="eyebrow">PROJECT SOURCE MANIFEST</span>
            <h2>素材清單</h2>
          </div>
          <div className="toolbar-actions">
            <label className="sort-control">
              <span>排序</span>
              <select value={project.sortMode} onChange={(event) => void changeSort(event.target.value as SortMode)}>
                {Object.entries(SORT_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <div className="segmented-control" aria-label="檢視方式">
              <button
                type="button"
                className={viewMode === "GRID" ? "active" : ""}
                onClick={() => void changeViewMode("GRID")}
              >
                網格
              </button>
              <button
                type="button"
                className={viewMode === "LIST" ? "active" : ""}
                onClick={() => void changeViewMode("LIST")}
              >
                清單
              </button>
            </div>
            <button
              className="secondary-button"
              type="button"
              disabled={!sortedAssets.length}
              onClick={() => {
                setMaterialEditorAsset(sortedAssets[0]);
                setMaterialEditorSection("CLIP");
              }}
            >
              素材工作區
            </button>
            <button
              className="play-all-button"
              type="button"
              disabled={!mainClips.length}
              onClick={() => setShowPlaylist(true)}
            >
              ▶ 總體預覽
            </button>
            <button
              className="concat-button"
              type="button"
              disabled={!mainClips.length}
              title={!mainClips.length ? "正片沒有可供輸出的保留影片片段" : undefined}
              onClick={() => {
                setConcatRenderPurpose("CONCAT");
                setShowConcatRender(true);
              }}
            >
              ⇄ 產出串連預覽
            </button>
            <button className="ai-intro-button" type="button" onClick={() => setShowIntroStudio(true)}>
              ✦ AI 精彩片頭
            </button>
            <button className="music-button" type="button" onClick={() => setShowBgm(true)}>
              ♫ 配樂 {project.bgmTracks.length ? `(${project.bgmTracks.length})` : ""}
            </button>
            <button className="subtitle-button" type="button" onClick={() => setShowSubtitles(true)}>
              CC 字幕 {project.subtitleCues.length ? `(${project.subtitleCues.length})` : ""}
            </button>
          </div>
        </div>
        {viewMode === "GRID" && sortedAssets.length > 1 && (
          <p className="grid-reorder-help">
            長按卡片或縮圖後拖曳，即時調整前後順序；放開後自動保存。也可使用卡片下方的上移／下移。
          </p>
        )}

        {sortedAssets.length === 0 ? (
          <div className="empty-state">
            <div className="empty-frames">
              <span />
              <span />
              <span />
            </div>
            <h2>{project.sources.length ? "正片清單目前為空" : "尚未加入素材"}</h2>
            <p>
              {project.sources.length
                ? "所有素材都已從正片移除或仍待決定。來源檔仍在原位置，可從最近移除區恢復。"
                : "選擇數個影片／照片，或直接選擇一個來源資料夾。App 只讀取檔案並建立自己的預覽快取。"}
            </p>
            {!project.sources.length && (
              <button className="primary-button" type="button" onClick={() => void runImport("FILES")}>
                開始選擇素材
              </button>
            )}
          </div>
        ) : (
          <div className={`asset-collection ${viewMode === "LIST" ? "list-view" : "grid-view"}`}>
            {sortedAssets.map((asset, index) => (
              <AssetCard
                key={asset.id}
                asset={asset}
                index={index}
                previousFileName={sortedAssets[index - 1]?.fileName}
                nextFileName={sortedAssets[index + 1]?.fileName}
                viewMode={viewMode}
                onOpen={setSelectedAsset}
                onOpenExternalDirect={handleCardOpenExternalDirect}
                onOpenExternalOptions={setExternalAsset}
                externalOpening={externalOpeningId === asset.id}
                onOpenVolume={setVolumeAsset}
                onOpenMaterialAnalysis={handleCardOpenMaterialAnalysis}
                onOpenMediaInsertion={setMediaInsertionVideo}
                mediaInsertions={insertionDataByAsset.get(asset.id)?.insertions ?? NO_CARD_INSERTIONS}
                availableMediaCount={Math.max(0, project.timelineOrder.length + project.pendingAssetIds.length - 1)}
                insertionOccurrenceCount={insertionDataByAsset.get(asset.id)?.occurrences ?? 0}
                onRemove={setConfirmRemoveAsset}
                onAssetUpdated={updateAsset}
                onProjectUpdated={replaceProject}
                canMoveUp={index > 0}
                canMoveDown={index < sortedAssets.length - 1}
                onMove={handleCardMove}
                dragging={draggingAssetId === asset.id}
                dragTarget={Boolean(draggingAssetId && dragTargetAssetId === asset.id && draggingAssetId !== asset.id)}
                onGridDragStart={handleCardGridDragStart}
                onGridDragEnter={handleCardGridDragEnter}
                onGridDragEnd={handleCardGridDragEnd}
                outputRanges={assetOutputRanges.get(asset.id)}
                outputRangeScopeLabel={
                  gridOutputIncludeIntro
                    ? "串聯成品時間（含片頭＋即將開始提示頁，依目前轉出預設估算）"
                    : "串聯成品時間（正片內相對時間，不含片頭＋提示頁）"
                }
              />
            ))}
          </div>
        )}
        {pendingAssets.length > 0 && (
          <section className="pending-section">
            <div>
              <span className="eyebrow">PENDING PLACEMENT</span>
              <h3>待決定區 · {pendingAssets.length} 項</h3>
              <p>此區素材尚未進入最終順序，也不會加入串連輸出。</p>
            </div>
            <div className="pending-list">
              {pendingAssets.map((asset) => (
                <div key={asset.id}>
                  <strong>{asset.fileName}</strong>
                  <span>{asset.kind === "VIDEO" ? "影片" : "照片"}</span>
                  <button
                    onClick={() =>
                      setPlacementQueue((current) => [asset.id, ...current.filter((id) => id !== asset.id)])
                    }
                  >
                    決定安插位置
                  </button>
                  <button aria-label={`從正片移除 ${asset.fileName}`} onClick={() => setConfirmRemoveAsset(asset)}>
                    從正片移除
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}
        {project.recentMainRemovals.length > 0 && (
          <section className="recent-removals" aria-label="最近從正片移除">
            <div>
              <span className="eyebrow">RECENTLY REMOVED</span>
              <h3>最近從正片移除</h3>
              <p>只排除專案引用，磁碟來源與相關設定仍保留。</p>
            </div>
            <div>
              {[...project.recentMainRemovals].reverse().map((record) => {
                const asset = project.sources.find((item) => item.id === record.assetId);
                return asset ? (
                  <article key={record.assetId}>
                    <strong>{asset.fileName}</strong>
                    <span>
                      {record.wasPending ? "原本在待決定區" : `原順序 ${Number(record.previousTimelineIndex) + 1}`}
                    </span>
                    <button type="button" onClick={() => void restoreMainAsset(record.assetId)}>
                      恢復正片
                    </button>
                  </article>
                ) : null;
              })}
            </div>
          </section>
        )}
        {project.subtitleCues.length > 0 &&
          (projectScopeNeedsReview(project, "MAIN") || projectScopeNeedsReview(project, "INTRO")) && (
            <button className="subtitle-review-banner" onClick={() => setShowSubtitles(true)}>
              ⚠ 片頭或正片時間線已改變，對應字幕需要複核
            </button>
          )}
      </section>

      <footer className="app-footer">
        <span title={projectFilePath}>
          專案：{project.name}
          {projectFilePath ? " · 已連結專案檔" : " · App Data 自動恢復"}
        </span>
        <span>Preview cache：衍生檔、可重建、不可作正式輸出</span>
        <span>串連預覽：低解析交接檢查，非正式 Master</span>
      </footer>

      {selectedAsset && (
        <PreviewModal
          asset={project.sources.find((asset) => asset.id === selectedAsset.id) ?? selectedAsset}
          project={project}
          onClose={() => setSelectedAsset(undefined)}
          onAssetUpdated={updateAsset}
          onProjectUpdated={setProject}
          onOpenExternal={setExternalAsset}
          onOpenIntro={() => {
            setSelectedAsset(undefined);
            setShowIntroStudio(true);
          }}
          outputAspect="LANDSCAPE_16_9"
          outputResolution={renderDefaults?.resolution ?? "1080P"}
        />
      )}
      {materialEditorAsset && (
        <MaterialEditorModal
          asset={project.sources.find((asset) => asset.id === materialEditorAsset.id) ?? materialEditorAsset}
          assets={sortedAssets}
          initialSection={materialEditorSection}
          onClose={() => setMaterialEditorAsset(undefined)}
          onSelectAsset={(assetId) => {
            const next = project.sources.find((asset) => asset.id === assetId);
            if (next) setMaterialEditorAsset(next);
          }}
          onOpenSection={(section) => {
            setMaterialEditorSection(section);
            if (section === "VOLUME") {
              setMaterialEditorAsset(undefined);
              setVolumeAsset(materialEditorAsset);
            } else if (section === "INSERT") {
              setMaterialEditorAsset(undefined);
              setMediaInsertionVideo(materialEditorAsset);
            } else if (section === "CLIP" || section === "PREVIEW") {
              setMaterialEditorAsset(undefined);
              setSelectedAsset(materialEditorAsset);
            }
          }}
        />
      )}
      {showPlaylist && mainClips.length > 0 && (
        <PlaylistModal
          assets={project.sources}
          clips={mainClips}
          project={project}
          onClose={() => setShowPlaylist(false)}
          onAssetUpdated={updateAsset}
        />
      )}
      {showConcatRender && mainClips.length > 0 && (
        <ConcatRenderModal
          key={concatRenderPurpose}
          project={project}
          purpose={concatRenderPurpose}
          assets={project.sources}
          mainClips={mainClips}
          introClips={project.introSegments}
          introSegmentMaxDurationMs={project.introSegmentMaxDurationMs}
          confirmedSubtitleCount={
            project.subtitleCues.filter(
              (cue) =>
                (cue.reviewStatus ?? "CONFIRMED") === "CONFIRMED" &&
                (cue.timelineScope ?? "MAIN") === (concatRenderPurpose === "INTRO" ? "INTRO" : "MAIN"),
            ).length
          }
          subtitlesNeedReview={
            project.subtitleCues.some(
              (cue) => (cue.timelineScope ?? "MAIN") === (concatRenderPurpose === "INTRO" ? "INTRO" : "MAIN"),
            ) && projectScopeNeedsReview(project, concatRenderPurpose === "INTRO" ? "INTRO" : "MAIN")
          }
          projectName={project.name}
          timelineRevision={project.timelineRevision}
          onPurposeChange={setConcatRenderPurpose}
          onClose={() => {
            setShowConcatRender(false);
            refreshRenderDefaults();
          }}
        />
      )}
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
          textSize={uiTextSize}
          zoomPercent={uiZoom}
          showGridOutputTimes={showGridOutputTimes}
          gridOutputIncludeIntro={gridOutputIncludeIntro}
          onTextSizeChange={setUiTextSize}
          onZoomChange={setUiZoom}
          onShowGridOutputTimesChange={changeShowGridOutputTimes}
          onGridOutputIncludeIntroChange={changeGridOutputIncludeIntro}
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
      {materialAnalysisAsset && (
        <MaterialSubtitleAnalysisModal
          asset={project.sources.find((asset) => asset.id === materialAnalysisAsset.id) ?? materialAnalysisAsset}
          project={project}
          initialScope={materialAnalysisScope}
          onProjectUpdated={setProject}
          onNotice={(message) => {
            if (isCurrent()) setNotice(message);
          }}
          onOpenSubtitleReview={(updated) => {
            if (!isCurrent()) return;
            setProject(updated);
            setMaterialAnalysisAsset(undefined);
            openWorkspace("SUBTITLES");
          }}
          onClose={() => setMaterialAnalysisAsset(undefined)}
        />
      )}
      {placementQueue[0] &&
        (() => {
          const asset = project.sources.find((item) => item.id === placementQueue[0]);
          return asset ? (
            <PlacementModal
              asset={asset}
              anchors={sortedAssets}
              onClose={() => setPlacementQueue((current) => current.slice(1))}
              onDecide={(placement) => decidePlacement(asset.id, placement)}
            />
          ) : null;
        })()}
      {showBgm && (
        <BgmStudio
          project={project}
          timelineDurationMs={timelineDurationMs}
          onProjectUpdated={setProject}
          onClose={() => setShowBgm(false)}
        />
      )}
      {showSubtitles && (
        <SubtitleStudio
          project={project}
          timelineDurationMs={timelineDurationMs}
          onProjectUpdated={setProject}
          onUnsavedChange={setUnsavedSubtitles}
          onOpenAiSettings={() => {
            setUnsavedSubtitles(false);
            setShowSubtitles(false);
            setShowAiSettings(true);
          }}
          onClose={() => {
            setUnsavedSubtitles(false);
            setShowSubtitles(false);
          }}
        />
      )}
      {confirmRemoveAsset && (
        <ConfirmMainRemovalModal
          asset={confirmRemoveAsset}
          project={project}
          busy={removeBusy}
          onCancel={() => setConfirmRemoveAsset(undefined)}
          onConfirm={() => void removeAsset(confirmRemoveAsset)}
        />
      )}
      {leaveAction && (
        <div className="modal-backdrop" role="presentation">
          <section
            className="confirm-remove-modal"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-leave-project-title"
            aria-describedby="confirm-leave-project-description"
          >
            <header>
              <span className="eyebrow">{leaveAction === "NEW" ? "NEW PROJECT" : "OPEN PROJECT"}</span>
              <h2 id="confirm-leave-project-title">
                {leaveAction === "NEW" ? "要捨棄目前尚未儲存的專案嗎？" : "要捨棄目前尚未儲存的專案，開啟其他專案嗎？"}
              </h2>
            </header>
            <div id="confirm-leave-project-description">
              <p>
                <strong>
                  目前專案還沒有另存成專案檔，{leaveAction === "NEW" ? "新增專案" : "開啟其他專案"}後這份內容將被捨棄。
                </strong>
              </p>
              <p>建議先使用「另存專案…」保留目前的編輯內容。來源影片與照片不會被刪除或修改。</p>
            </div>
            <footer>
              <SafeDefaultButton className="secondary-button" type="button" onClick={() => setLeaveAction(undefined)}>
                取消
              </SafeDefaultButton>
              <button
                className="primary-button"
                type="button"
                disabled={projectFileBusy}
                onClick={() => void saveThenLeaveProject()}
              >
                先另存專案…
              </button>
              <button
                className="danger-button"
                type="button"
                disabled={projectFileBusy}
                onClick={() => void discardAndLeaveProject()}
              >
                {leaveAction === "NEW" ? "捨棄並新增" : "捨棄並開啟"}
              </button>
            </footer>
          </section>
        </div>
      )}
      {mediaInsertionVideo && (
        <MediaInsertionModal
          project={project}
          video={project.sources.find((asset) => asset.id === mediaInsertionVideo.id) ?? mediaInsertionVideo}
          onProjectUpdated={replaceProject}
          onClose={() => setMediaInsertionVideo(undefined)}
        />
      )}
      {showCloseConfirmation && (
        <div className="modal-backdrop close-confirm-backdrop" role="presentation">
          <section className="close-confirm-modal" role="dialog" aria-modal="true" aria-label="再次確認關閉軟體">
            <div className="close-confirm-mascot" aria-hidden="true">
              🎬<span>✨</span>
            </div>
            <span className="eyebrow">ONE MORE CHECK</span>
            <h2>
              {renderInProgress
                ? "轉檔完成前不能關閉"
                : powerActionStatus.state === "SCHEDULED"
                  ? "關閉會取消自動電源倒數"
                  : showSubtitles && unsavedSubtitles
                    ? "請先處理尚未儲存的字幕"
                    : "今天的剪輯先保存到這裡嗎？"}
            </h2>
            <p>
              {renderInProgress
                ? "目前仍在產出影片，Windows 防睡眠保護已開啟。請等待完成，或先回到轉檔頁取消並等候不完整檔清理完畢。"
                : powerActionStatus.state === "SCHEDULED"
                  ? `目前仍有 ${powerActionStatus.secondsRemaining ?? 0} 秒電源動作倒數。若確認關閉 App，會明確取消這次倒數，不會靜默消失。`
                  : showSubtitles && unsavedSubtitles
                    ? "返回字幕審核，儲存或放棄修改後再關閉。"
                    : "專案會保留目前設定，來源影片與照片不會被修改。真的要關閉 SceneryWalker 嗎？"}
            </p>
            <div>
              <SafeDefaultButton
                className="primary-button"
                type="button"
                onClick={() => setShowCloseConfirmation(false)}
              >
                繼續剪輯
              </SafeDefaultButton>
              <button
                className="secondary-button"
                type="button"
                disabled={renderInProgress || (showSubtitles && unsavedSubtitles)}
                onClick={() => window.sourceApp.confirmAppClose()}
              >
                確定關閉
              </button>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}

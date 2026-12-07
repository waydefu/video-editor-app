import { dialog, BrowserWindow, app } from "electron";
import path from "node:path";
import type {
  AudioTrackGates,
  InsertionAudioScope,
  InsertionAudioSettings,
  IntroSuggestion,
  MainExclusionRange,
  MainStartCueSettings,
  PlacementRequest,
  PreviewVariant,
  ProjectColorSettings,
  SortMode,
  SubtitleTimelineScope,
  TransitionDurationSec,
  VolumeSegment,
  WatermarkSettings,
  ZoomSegment,
} from "../../shared/domain";
import type { TypedIpcMain } from "./typed";
import { sendIpcEvent } from "./typed";
import type { ProjectAdmission } from "./project-admission";
import type { ProjectStore } from "../services/project-store";
import type { SourceService } from "../services/source-service";
import { emptyCancelledResult, MEDIA_DIALOG_FILTERS } from "../services/source-service";
import type { PreviewCache } from "../services/preview-cache";
import type { UserPreferencesStore } from "../services/user-preferences";

const SORT_MODES = new Set<SortMode>([
  "MANUAL_ORDER",
  "SMART_SEQUENCE",
  "FILE_NAME",
  "CAPTURE_OR_FILE_TIME",
  "ADDED_ORDER",
]);
const PREVIEW_VARIANTS = new Set<PreviewVariant>(["THUMBNAIL", "IMAGE_PREVIEW", "VIDEO_PROXY"]);

export interface ProjectIpcDeps {
  ipcMain: TypedIpcMain;
  store: ProjectStore;
  sources: SourceService;
  previews: PreviewCache;
  userPreferences: UserPreferencesStore;
  admission: ProjectAdmission;
  /** Throws a Traditional Chinese error while any job would make a project switch unsafe. */
  assertNoRunningProjectJobs: () => void;
}

export interface ProjectIpcStatus {
  hasActiveImport: () => boolean;
  activePreviewCount: () => number;
}

/** Project file lifecycle, media import, timeline/main-clip edits and preview generation. */
export function registerProjectIpc(deps: ProjectIpcDeps): ProjectIpcStatus {
  const { ipcMain, store, sources, previews, userPreferences, admission, assertNoRunningProjectJobs } = deps;
  const { runProjectScopedJob } = admission;
  let importController: AbortController | undefined;
  const previewControllers = new Map<string, AbortController>();

  const runImport = async (event: Electron.IpcMainInvokeEvent, mode: "FILES" | "FOLDER" | "INTRO_FILES") => {
    const context = store.getProjectContext(); // Before the dialog: the dialog may stay open across a project switch.
    const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const isFolder = mode === "FOLDER";
    const preferenceKey = mode === "INTRO_FILES" ? "INTRO_MEDIA" : mode === "FILES" ? "SOURCE_MEDIA" : "SOURCE_FOLDER";
    const options: Electron.OpenDialogOptions = {
      title: mode === "INTRO_FILES" ? "加入片頭影片或照片" : mode === "FILES" ? "選擇影片與照片" : "選擇來源資料夾",
      defaultPath: userPreferences.getLastDirectory(preferenceKey, app.getPath("videos")),
      properties: isFolder ? ["openDirectory"] : ["openFile", "multiSelections"],
      filters: isFolder ? undefined : MEDIA_DIALOG_FILTERS,
    };
    const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) {
      return emptyCancelledResult(store.getProject());
    }
    await userPreferences.rememberDirectory(preferenceKey, result.filePaths[0], isFolder);

    return runProjectScopedJob(context, async () => {
      // Each import owns its controller. Starting a new import replaces (and aborts) the previous owner.
      importController?.abort();
      const controller = new AbortController();
      importController = controller;
      try {
        return await sources.importSelected(
          result.filePaths,
          controller.signal,
          (progress) => {
            if (!event.sender.isDestroyed()) sendIpcEvent(event.sender, "import:progress", { ...progress, ...context });
          },
          context,
        );
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") {
          return emptyCancelledResult(store.getProject());
        }
        throw error;
      } finally {
        // Only the owner clears the shared pointer; a newer import's controller must survive this finally.
        if (importController === controller) importController = undefined;
      }
    });
  };

  ipcMain.handle("project:get", () => store.getProject());
  ipcMain.handle("project:history-state", () => store.getHistoryState());
  ipcMain.handleProject("project:undo", () => store.undo());
  ipcMain.handleProject("project:redo", () => store.redo());
  ipcMain.handle("project:get-file-state", () => store.getProjectFileState());
  ipcMain.handleProject("project:save", () => store.saveProject());
  ipcMain.handle("project:save-as", async (event) => {
    assertNoRunningProjectJobs();
    const context = store.getProjectContext();
    const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const safeName =
      store
        .getProject()
        .name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
        .trim() || "SceneryWalker_project";
    const options: Electron.SaveDialogOptions = {
      title: "另存 SceneryWalker 專案",
      defaultPath: path.join(
        userPreferences.getLastDirectory("PROJECT", app.getPath("documents")),
        `${safeName}.swproj`,
      ),
      filters: [{ name: "SceneryWalker 專案", extensions: ["swproj"] }],
      properties: ["showOverwriteConfirmation", "createDirectory"],
    };
    const result = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return null;
    const filePath =
      path.extname(result.filePath).toLowerCase() === ".swproj" ? result.filePath : `${result.filePath}.swproj`;
    assertNoRunningProjectJobs();
    if (!store.isCurrentProjectContext(context)) throw new Error("專案已切換，請重新選擇另存位置。");
    return admission.runProjectSwitch(async () => {
      await userPreferences.rememberDirectory("PROJECT", filePath);
      const projectName = path.basename(filePath, path.extname(filePath)).trim();
      return await store.saveProjectAs(filePath, projectName);
    });
  });
  ipcMain.handle("project:new", async () => {
    assertNoRunningProjectJobs();
    return admission.runProjectSwitch(async () => {
      return await store.newProject();
    });
  });
  ipcMain.handle("project:open", async (event) => {
    assertNoRunningProjectJobs();
    const context = store.getProjectContext();
    const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const options: Electron.OpenDialogOptions = {
      title: "開啟 SceneryWalker 專案",
      defaultPath: userPreferences.getLastDirectory("PROJECT", app.getPath("documents")),
      properties: ["openFile"],
      filters: [
        { name: "SceneryWalker 專案", extensions: ["swproj"] },
        { name: "舊版 JSON manifest", extensions: ["json"] },
      ],
    };
    const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths[0]) return null;
    assertNoRunningProjectJobs(); // Dialogs may remain open while new work starts.
    if (!store.isCurrentProjectContext(context)) throw new Error("專案已切換，請重新選擇開啟的專案。");
    return admission.runProjectSwitch(async () => {
      await userPreferences.rememberDirectory("PROJECT", result.filePaths[0]);
      return await store.openProject(result.filePaths[0]);
    });
  });
  ipcMain.handle("source:choose-files", (event) => runImport(event, "FILES"));
  ipcMain.handle("source:choose-folder", (event) => runImport(event, "FOLDER"));
  ipcMain.handle("intro:choose-files", (event) => runImport(event, "INTRO_FILES"));
  ipcMain.handle("source:cancel-import", () => importController?.abort());
  ipcMain.handleProject("main:remove-asset", (_event, assetId: string) => store.removeMainAsset(assetId));
  ipcMain.handleProject("main:restore-asset", (_event, assetId: string) => store.restoreMainAsset(assetId));
  ipcMain.handleProject("intro:set-segments", (_event, segments: IntroSuggestion[]) =>
    store.setIntroSegments(segments),
  );
  ipcMain.handleProject("intro:set-target-duration", (_event, durationMs: number) =>
    store.setIntroTargetDuration(durationMs),
  );
  ipcMain.handleProject("intro:set-segment-max-duration", (_event, durationMs: number) =>
    store.setIntroSegmentMaxDuration(durationMs),
  );
  ipcMain.handleProject("project:set-color-settings", (_event, settings: ProjectColorSettings) =>
    store.setProjectColorSettings(settings),
  );
  ipcMain.handleProject("project:set-watermark-settings", (_event, settings: WatermarkSettings) =>
    store.setWatermarkSettings(settings),
  );
  ipcMain.handleProject("intro:remove-segment", (_event, segmentId: string) => store.removeIntroSegment(segmentId));
  ipcMain.handleProject("intro:restore-segment", (_event, segmentId: string) => store.restoreIntroSegment(segmentId));
  ipcMain.handleProject("source:set-preview-range", (_event, assetId: string, inMs: number, outMs: number) =>
    store.setPreviewRange(assetId, inMs, outMs),
  );
  ipcMain.handleProject("source:set-image-duration", (_event, assetId: string, durationMs: number) =>
    store.setImageDuration(assetId, durationMs),
  );
  ipcMain.handleProject("source:set-photo-sound", (_event, assetId: string, enabled: boolean) =>
    store.setPhotoSoundEnabled(assetId, enabled),
  );
  ipcMain.handleProject("source:set-dub-with-bgm", (_event, assetId: string, enabled: boolean) =>
    store.setDubWithBgm(assetId, enabled),
  );
  ipcMain.handleProject("main:set-audio-gates", (_event, assetId: string, gates: AudioTrackGates) =>
    store.setMainAudioGates(assetId, gates),
  );
  ipcMain.handleProject("main:set-start-cue", (_event, settings: MainStartCueSettings) =>
    store.setMainStartCue(settings),
  );
  ipcMain.handleProject(
    "main:add-media-insertion",
    (
      _event,
      anchorVideoAssetId: string,
      insertedAssetId: string,
      atMs: number,
      sourceRange?: { inMs: number; outMs: number },
    ) => store.addMediaInsertion(anchorVideoAssetId, insertedAssetId, atMs, sourceRange),
  );
  ipcMain.handleProject(
    "main:update-media-insertion",
    (_event, insertionId: string, atMs: number, sourceRange: { inMs: number; outMs: number }) =>
      store.updateMediaInsertion(insertionId, atMs, sourceRange),
  );
  ipcMain.handleProject(
    "insertion-audio:set",
    (_event, scope: InsertionAudioScope, instanceId: string, settings: InsertionAudioSettings) =>
      store.setInsertionAudio(scope, instanceId, settings),
  );
  ipcMain.handleProject("main:remove-media-insertion", (_event, insertionId: string) =>
    store.removeMediaInsertion(insertionId),
  );
  ipcMain.handleProject("main:move-media-insertion", (_event, insertionId: string, toIndex: number) =>
    store.moveMediaInsertion(insertionId, toIndex),
  );
  ipcMain.handleProject("source:set-volume-segments", (_event, assetId: string, segments: VolumeSegment[]) =>
    store.setVolumeSegments(assetId, segments),
  );
  ipcMain.handleProject("main:set-exclusion-ranges", (_event, assetId: string, ranges: MainExclusionRange[]) =>
    store.setMainExclusionRanges(assetId, ranges),
  );
  ipcMain.handleProject("main:set-zoom-segments", (_event, assetId: string, segments: ZoomSegment[]) =>
    store.setZoomSegments(assetId, segments),
  );
  ipcMain.handleProject("project:place-asset", (_event, assetId: string, placement: PlacementRequest) =>
    store.placeAsset(assetId, placement),
  );
  ipcMain.handleProject("project:move-asset", (_event, assetId: string, toIndex: number) =>
    store.moveTimelineAsset(assetId, toIndex),
  );
  ipcMain.handleProject("project:set-timeline-transition", (_event, seconds: TransitionDurationSec) =>
    store.setTimelineTransitionSeconds(seconds),
  );
  ipcMain.handleProject("subtitle:force-re-review", (_event, scopes: SubtitleTimelineScope[]) =>
    store.forceSubtitleReReview(scopes),
  );
  ipcMain.handle("source:metadata", (_event, assetId: string) => {
    const context = store.getProjectContext();
    return runProjectScopedJob(context, () => sources.ensureMetadata(assetId, undefined, context));
  });
  ipcMain.handleProject("project:set-sort", (_event, sortMode: SortMode) => {
    if (!SORT_MODES.has(sortMode)) throw new Error("排序模式無效。");
    return store.setSortMode(sortMode);
  });
  ipcMain.handleProject("preview:ensure", async (_event, assetId: string, variant: PreviewVariant) => {
    if (!PREVIEW_VARIANTS.has(variant)) throw new Error("預覽類型無效。");
    const key = `${assetId}:${variant}`;
    previewControllers.get(key)?.abort();
    const controller = new AbortController();
    previewControllers.set(key, controller);
    try {
      return await previews.ensure(assetId, variant, controller.signal);
    } finally {
      if (previewControllers.get(key) === controller) previewControllers.delete(key);
    }
  });
  ipcMain.handle("preview:cancel", (_event, assetId: string, variant: PreviewVariant) => {
    previewControllers.get(`${assetId}:${variant}`)?.abort();
  });
  ipcMain.handleProject("preview:ensure-clip", async (_event, assetId: string, inMs: number, outMs: number) => {
    const key = `${assetId}:VIDEO_CLIP_PROXY:${Math.round(inMs)}:${Math.round(outMs)}`;
    previewControllers.get(key)?.abort();
    const controller = new AbortController();
    previewControllers.set(key, controller);
    try {
      return await previews.ensureClip(assetId, inMs, outMs, controller.signal);
    } finally {
      if (previewControllers.get(key) === controller) previewControllers.delete(key);
    }
  });
  ipcMain.handle("preview:cancel-clip", (_event, assetId: string, inMs: number, outMs: number) => {
    previewControllers.get(`${assetId}:VIDEO_CLIP_PROXY:${Math.round(inMs)}:${Math.round(outMs)}`)?.abort();
  });
  ipcMain.handleProject(
    "preview:ensure-intro-thumbnail",
    async (_event, assetId: string, inMs: number, outMs: number) => {
      const key = `${assetId}:INTRO_THUMBNAIL:${Math.round(inMs)}:${Math.round(outMs)}`;
      previewControllers.get(key)?.abort();
      const controller = new AbortController();
      previewControllers.set(key, controller);
      try {
        return await previews.ensureIntroThumbnail(assetId, inMs, outMs, controller.signal);
      } finally {
        if (previewControllers.get(key) === controller) previewControllers.delete(key);
      }
    },
  );

  return { hasActiveImport: () => Boolean(importController), activePreviewCount: () => previewControllers.size };
}

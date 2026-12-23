import { mkdir, readdir } from "node:fs/promises";
import { dialog, BrowserWindow, app } from "electron";
import path from "node:path";
import type {
  AudioTrackGates,
  ImportProgress,
  ImportResult,
  InsertionAudioScope,
  InsertionAudioSettings,
  IntroSuggestion,
  MainExclusionRange,
  MainStartCardOptions,
  MainStartCueSettings,
  PlacementRequest,
  PreviewVariant,
  ProjectColorSettings,
  ProjectFileResult,
  RelinkResult,
  ShortsFraming,
  SortMode,
  SubtitleTimelineScope,
  TransitionDurationSec,
  VolumeSegment,
  WatermarkSettings,
  ZoomSegment,
} from "../../shared/domain";
import type { TypedIpcMain } from "./typed";
import { SharedJobs } from "./shared-jobs";
import { sendIpcEvent } from "./typed";
import type { ProjectAdmission } from "./project-admission";
import { MediaRelink } from "../services/media-relink";
import type { ProjectContext, ProjectStore } from "../services/project-store";
import type { SourceService } from "../services/source-service";
import { emptyCancelledResult, MEDIA_DIALOG_FILTERS } from "../services/source-service";
import { PHOTO_SOUND_EXTENSIONS, type PhotoSound } from "../services/photo-sound";
import type { PreviewCache } from "../services/preview-cache";
import { previewStartCard } from "../services/start-card";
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
  photoSound: PhotoSound;
  admission: ProjectAdmission;
  /** Throws a Traditional Chinese error while any job would make a project switch unsafe. */
  assertNoRunningProjectJobs: () => void;
}

/** The same project operations the dialogs lead to, for callers that already know the path (the command layer). */
export interface ProjectFileActions {
  importMedia: (paths: string[], report?: (progress: ImportProgress) => void) => Promise<ImportResult>;
  openProject: (filePath: string) => Promise<ProjectFileResult>;
  saveProjectAs: (filePath: string) => Promise<ProjectFileResult>;
  relinkFolder: (folder: string) => Promise<RelinkResult>;
}

export interface ProjectIpcStatus {
  hasActiveImport: () => boolean;
  activePreviewCount: () => number;
  files: ProjectFileActions;
}

/** Project file lifecycle, media import, timeline/main-clip edits and preview generation. */
export function registerProjectIpc(deps: ProjectIpcDeps): ProjectIpcStatus {
  const { ipcMain, store, sources, previews, userPreferences, photoSound, admission, assertNoRunningProjectJobs } =
    deps;
  const { runProjectScopedJob } = admission;
  const mediaRelink = new MediaRelink(store, undefined, photoSound);
  let importController: AbortController | undefined;
  const previewJobs = new SharedJobs();

  const importPaths = (
    paths: string[],
    context: ProjectContext,
    report?: (progress: ImportProgress) => void,
  ): Promise<ImportResult> =>
    runProjectScopedJob(context, async () => {
      // Each import owns its controller. Starting a new import replaces (and aborts) the previous owner.
      importController?.abort();
      const controller = new AbortController();
      importController = controller;
      try {
        return await sources.importSelected(paths, controller.signal, report, context);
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
  const saveProjectTo = (filePath: string): Promise<ProjectFileResult> =>
    admission.runProjectSwitch(async () => {
      await userPreferences.rememberDirectory("PROJECT", filePath);
      const projectName = path.basename(filePath, path.extname(filePath)).trim();
      return await store.saveProjectAs(filePath, projectName);
    });
  const openProjectAt = (filePath: string): Promise<ProjectFileResult> =>
    admission.runProjectSwitch(async () => {
      await userPreferences.rememberDirectory("PROJECT", filePath);
      return await store.openProject(filePath);
    });

  const pickPhotoSound = async (event: Electron.IpcMainInvokeEvent): Promise<string | undefined> => {
    const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const options: Electron.OpenDialogOptions = {
      title: "選擇照片出現時的音效",
      defaultPath: userPreferences.getLastDirectory("BGM", app.getPath("music")),
      properties: ["openFile"],
      filters: [{ name: "音效檔", extensions: PHOTO_SOUND_EXTENSIONS }],
    };
    const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths[0]) return undefined;
    await userPreferences.rememberDirectory("BGM", result.filePaths[0]);
    return result.filePaths[0];
  };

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

    return importPaths(result.filePaths, context, (progress) => {
      if (!event.sender.isDestroyed()) sendIpcEvent(event.sender, "import:progress", { ...progress, ...context });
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
    return saveProjectTo(filePath);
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
    return openProjectAt(result.filePaths[0]);
  });
  ipcMain.handle("project:open-backup", async (event) => {
    assertNoRunningProjectJobs();
    const context = store.getProjectContext();
    const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const own = store.backupDirectory();
    await mkdir(own, { recursive: true });
    // A project without backups yet (just created, for example) shows the folders of all projects instead.
    const directory = (await readdir(own)).length ? own : path.dirname(own);
    const options: Electron.OpenDialogOptions = {
      title: "從自動備份開啟（檔名是備份時間）",
      defaultPath: directory,
      properties: ["openFile"],
      filters: [{ name: "SceneryWalker 專案備份", extensions: ["swproj"] }],
    };
    const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths[0]) return null;
    assertNoRunningProjectJobs(); // Dialogs may remain open while new work starts.
    if (!store.isCurrentProjectContext(context)) throw new Error("專案已切換，請重新選擇要開啟的備份。");
    return admission.runProjectSwitch(() => store.openBackup(result.filePaths[0]));
  });
  ipcMain.handle("source:list-missing", () => mediaRelink.missing());
  ipcMain.handle("source:relink", async (event, mediaId?: string) => {
    assertNoRunningProjectJobs();
    const context = store.getProjectContext();
    const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const target = mediaId ? (await mediaRelink.missing()).find((item) => item.id === mediaId) : undefined;
    if (target?.type === "SFX") {
      const picked = await pickPhotoSound(event);
      return picked ? runProjectScopedJob(context, () => mediaRelink.relinkFile(target.id, picked, context)) : null;
    }
    const options: Electron.OpenDialogOptions = {
      title: mediaId ? `找出「${target?.fileName ?? "檔案"}」現在的位置` : "選擇素材現在所在的資料夾",
      defaultPath: userPreferences.getLastDirectory("SOURCE_FOLDER", app.getPath("videos")),
      properties: [mediaId ? "openFile" : "openDirectory"],
      filters: !target
        ? undefined
        : target.type === "SOURCE"
          ? MEDIA_DIALOG_FILTERS
          : [{ name: "MP3 音訊", extensions: ["mp3"] }],
    };
    const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths[0]) return null;
    assertNoRunningProjectJobs(); // Dialogs may remain open while new work starts.
    await userPreferences.rememberDirectory("SOURCE_FOLDER", result.filePaths[0], !mediaId);
    return runProjectScopedJob(context, () =>
      mediaId
        ? mediaRelink.relinkFile(mediaId, result.filePaths[0], context)
        : mediaRelink.relinkFolder(result.filePaths[0], context),
    );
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
  ipcMain.handleProject("project:set-shorts-framing", (_event, framing: ShortsFraming) =>
    store.setShortsFraming(framing),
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
  ipcMain.handleProject("project:set-photo-sound-delay", (_event, delayMs: number) =>
    store.setPhotoSoundDelay(delayMs),
  );
  ipcMain.handle("photo-sound:get-state", () => photoSound.state());
  ipcMain.handle("photo-sound:choose", async (event) => {
    const picked = await pickPhotoSound(event);
    if (!picked) return null;
    await photoSound.adopt(picked);
    return photoSound.state();
  });
  ipcMain.handle("photo-sound:use-default", async () => {
    await photoSound.useDefault();
    return photoSound.state();
  });
  ipcMain.handleProject("source:set-dub-with-bgm", (_event, assetId: string, enabled: boolean) =>
    store.setDubWithBgm(assetId, enabled),
  );
  ipcMain.handleProject("main:set-audio-gates", (_event, assetId: string, gates: AudioTrackGates) =>
    store.setMainAudioGates(assetId, gates),
  );
  ipcMain.handleProject("main:set-start-cue", (_event, settings: MainStartCueSettings) =>
    store.setMainStartCue(settings),
  );
  ipcMain.handle("main:preview-start-card", (_event, card: MainStartCardOptions) => previewStartCard(card));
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
  ipcMain.handleProject("project:copy-asset", (_event, assetId: string, splitAtMs?: number) =>
    store.copyTimelineAsset(assetId, splitAtMs),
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
  const clipKey = (kind: string, assetId: string, inMs: number, outMs: number) =>
    `${assetId}:${kind}:${Math.round(inMs)}:${Math.round(outMs)}`;
  ipcMain.handleProject("preview:ensure", async (_event, assetId: string, variant: PreviewVariant) => {
    if (!PREVIEW_VARIANTS.has(variant)) throw new Error("預覽類型無效。");
    return previewJobs.run(`${assetId}:${variant}`, (signal) => previews.ensure(assetId, variant, signal));
  });
  ipcMain.handle("preview:cancel", (_event, assetId: string, variant: PreviewVariant) =>
    previewJobs.cancel(`${assetId}:${variant}`),
  );
  ipcMain.handleProject("preview:ensure-clip", (_event, assetId: string, inMs: number, outMs: number) =>
    previewJobs.run(clipKey("VIDEO_CLIP_PROXY", assetId, inMs, outMs), (signal) =>
      previews.ensureClip(assetId, inMs, outMs, signal),
    ),
  );
  ipcMain.handle("preview:cancel-clip", (_event, assetId: string, inMs: number, outMs: number) =>
    previewJobs.cancel(clipKey("VIDEO_CLIP_PROXY", assetId, inMs, outMs)),
  );
  ipcMain.handleProject("preview:ensure-intro-thumbnail", (_event, assetId: string, inMs: number, outMs: number) =>
    previewJobs.run(clipKey("INTRO_THUMBNAIL", assetId, inMs, outMs), (signal) =>
      previews.ensureIntroThumbnail(assetId, inMs, outMs, signal),
    ),
  );

  return {
    hasActiveImport: () => Boolean(importController),
    activePreviewCount: () => previewJobs.size,
    files: {
      importMedia: async (paths, report) => {
        // Choosing new files on screen replaces a running import; a request from elsewhere must not.
        if (importController) throw new Error("正在匯入其他素材，請等它完成再試。");
        return importPaths(paths, store.getProjectContext(), report);
      },
      openProject: async (filePath) => {
        assertNoRunningProjectJobs();
        return openProjectAt(filePath);
      },
      saveProjectAs: async (filePath) => {
        assertNoRunningProjectJobs();
        return saveProjectTo(filePath);
      },
      relinkFolder: async (folder) => {
        assertNoRunningProjectJobs();
        const context = store.getProjectContext();
        return runProjectScopedJob(context, () => mediaRelink.relinkFolder(folder, context));
      },
    },
  };
}

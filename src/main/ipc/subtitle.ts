import { createHash, randomUUID } from "node:crypto";
import { appendFile, copyFile, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { app, BrowserWindow, dialog } from "electron";
import type {
  AiSubtitleGenerationOptions,
  MaterialSubtitleAnalysisRequest,
  ProjectManifest,
  SubtitleAiCheckAction,
  SubtitleAiCheckJobSnapshot,
  SubtitleAiCheckProgress,
  SubtitleAiCheckRequest,
  SubtitleAnalysisMode,
  SubtitleCue,
  SubtitleTimelineScope,
  SubtitleVisualAnalysisOptions,
  SubtitleVisualAnalysisProgress,
  SubtitleVisualCueRegenerateRequest,
  SubtitleVisualPreflight,
} from "../../shared/domain";
import { buildTimelinePlan } from "../../shared/timeline-plan";
import type { AiModelCatalogService } from "../services/ai-model-catalog";
import type { AiSettingsStore } from "../services/ai-settings";
import type { AiStoryAnalysisService } from "../services/ai-story-analysis";
import type { OutputHistoryStore } from "../services/output-history";
import { MediaProbe } from "../services/media-probe";
import type { ProjectContext, ProjectStore } from "../services/project-store";
import { StandaloneSubtitleStore, authorizeSubtitleVideo } from "../services/standalone-subtitle-store";
import { backupExistingSubtitleOutput, exportSrt, serializeSrt } from "../services/subtitle-export";
import { importSrtFile } from "../services/subtitle-import";
import {
  preflightSubtitleAiDraft,
  promoteSubtitleAiDraft as promoteStoredSubtitleAiDraft,
  writeSubtitleAiDraft,
} from "../services/subtitle-draft-store";
import {
  buildSubtitleAiCheckProposal,
  advanceSubtitleAiCheckProgress,
  classifySubtitleAiCheckError,
  createSubtitleAiCheckSnapshot,
  GeminiSubtitleAiCheckProvider,
  OpenAiSubtitleAiCheckProvider,
  resolveSubtitleAiCheckAction,
  subtitleCueRevision,
  subtitleAiCheckContextRevision,
  SubtitleAiCheckError,
  SubtitleAiCheckJobStore,
} from "../services/subtitle-ai-check";
import { mergeSubtitleVisionDrafts } from "../services/subtitle-draft-merge";
import { SubtitleFrameExtractor } from "../services/subtitle-frame-extractor";
import type { SubtitlePreviewService } from "../services/subtitle-preview";
import {
  selectSubtitleVideoSource,
  subtitleTimelineCompatibility,
  subtitleAnalysisMode,
} from "../services/subtitle-video-selection";
import { DiskSubtitleVisionCache } from "../services/subtitle-vision-cache";
import { runSubtitleVisionBatchWithFallback } from "../services/subtitle-vision-fallback";
import { runSubtitleVisionDrafts, type SubtitleVisionFrame } from "../services/subtitle-vision-orchestrator";
import { OpenAiSubtitleVisionProvider, GeminiSubtitleVisionProvider } from "../services/subtitle-vision-providers";
import type { UserPreferencesStore } from "../services/user-preferences";
import type { AiRuntimeResolver } from "./ai";
import type { BackgroundJobRegistry } from "./background-jobs";
import type { ProjectAdmission } from "./project-admission";
import type { SubtitleState } from "./subtitle-state";
import type { TypedIpcMain } from "./typed";
import { sendIpcEvent } from "./typed";

export interface SubtitleIpcDeps {
  ipcMain: TypedIpcMain;
  store: ProjectStore;
  admission: ProjectAdmission;
  backgroundJobs: BackgroundJobRegistry;
  state: SubtitleState;
  userPreferences: UserPreferencesStore;
  outputHistory: OutputHistoryStore;
  aiSettings: AiSettingsStore;
  aiStory: AiStoryAnalysisService;
  aiModels: AiModelCatalogService;
  aiRuntime: AiRuntimeResolver;
  subtitlePreviews: SubtitlePreviewService;
}

/** Subtitle editing, standalone subtitle workspaces, visual/AI-check/material analysis jobs and SRT export. */
export function registerSubtitleIpc(deps: SubtitleIpcDeps): void {
  const {
    ipcMain,
    store,
    admission,
    backgroundJobs,
    state,
    userPreferences,
    outputHistory,
    aiSettings,
    aiStory,
    aiModels,
    aiRuntime,
    subtitlePreviews,
  } = deps;
  const { runProjectScopedJob, withProjectOperation } = admission;
  const { begin: beginBackgroundJob, update: updateBackgroundJob, finish: finishBackgroundJob } = backgroundJobs;
  const standaloneSubtitles = new StandaloneSubtitleStore(path.join(app.getPath("userData"), "subtitle-workspaces"));

  const subtitleProvider = async (choice: "CHATGPT" | "GEMINI") => {
    const kind = choice === "GEMINI" ? "GEMINI" : "OPENAI";
    const runtime = aiRuntime(kind);
    if (kind === "GEMINI" && !aiSettings.getRuntimeGeminiReview().enabled) throw new Error("請先明確啟用 Gemini。");
    let model: string;
    try {
      model = await aiModels.resolve(kind, runtime.key, runtime.model);
    } catch (error) {
      if (runtime.model.toLowerCase() !== "auto") throw error;
      const probe = await aiModels.test(kind, runtime.key, "auto");
      if (!probe.ok) throw new Error(probe.message);
      model = await aiModels.resolve(kind, runtime.key, "auto");
    }
    return {
      provider:
        kind === "GEMINI"
          ? new GeminiSubtitleVisionProvider(model, runtime.key)
          : new OpenAiSubtitleVisionProvider(model, runtime.key),
      model,
      apiKey: runtime.key,
      selectionMode: runtime.model.toLowerCase() === "auto" ? ("AUTO" as const) : ("MANUAL" as const),
    };
  };
  const subtitleLogPath = path.join(app.getPath("userData"), "jobs", "subtitle-v087.log");
  const subtitleLog = (stage: string, data: unknown) => {
    void mkdir(path.dirname(subtitleLogPath), { recursive: true })
      .then(() =>
        appendFile(subtitleLogPath, `${new Date().toISOString()} [${stage}] ${JSON.stringify(data)}\n`, "utf8"),
      )
      .catch((error: unknown) => console.warn("[ipc] 無法寫入字幕除錯記錄。", error));
  };
  const subtitleVideoProbe = new MediaProbe();
  const subtitleFrameExtractor = new SubtitleFrameExtractor();
  // New state is project-scoped. Older global files remain untouched for manual recovery.
  const projectSubtitleKey = (id: string) => createHash("sha256").update(id).digest("hex");
  const subtitleVisualCheckpointPath = () =>
    path.join(app.getPath("userData"), "jobs", "subtitle-visual", `${projectSubtitleKey(store.getProject().id)}.json`);
  const subtitleAiCheckStore = () =>
    new SubtitleAiCheckJobStore(
      path.join(
        app.getPath("userData"),
        "jobs",
        "subtitle-ai-check",
        `${projectSubtitleKey(store.getProject().id)}.json`,
      ),
    );
  const subtitleAiCheckJobs = {
    load: () => subtitleAiCheckStore().load(),
    save: (snapshot: SubtitleAiCheckJobSnapshot) => subtitleAiCheckStore().save(snapshot),
  };
  const subtitleSourcePreferencePath = () =>
    path.join(
      app.getPath("userData"),
      "settings",
      "subtitle-analysis-sources",
      `${projectSubtitleKey(store.getProject().id)}.json`,
    );
  ipcMain.handleProject("subtitle:set-cues", (_event, cues: SubtitleCue[], expectedToken?: string) =>
    store.setSubtitleCues(cues, expectedToken),
  );
  const describeSubtitleVideo = async (selection: ReturnType<typeof selectSubtitleVideoSource>) => {
    if (!selection.path) return { reason: "NONE" as const };
    const media = await subtitleVideoProbe.probe(selection.path);
    const file = await stat(selection.path);
    return {
      reason: selection.reason,
      jobId: selection.record?.jobId,
      outputPath: selection.path,
      fileName: path.basename(selection.path),
      durationMs: media.durationMs,
      width: media.displayWidth ?? media.width,
      height: media.displayHeight ?? media.height,
      videoCodec: media.videoCodec,
      frameRate: media.frameRate,
      sizeBytes: file.size,
      createdAt: file.birthtime.toISOString(),
      modifiedAt: file.mtime.toISOString(),
      previewUrl: authorizeSubtitleVideo(selection.path),
    };
  };
  const persistedManualSubtitlePath = async () => {
    if (state.lastManualVideoPath) return state.lastManualVideoPath;
    try {
      const parsed = JSON.parse(await readFile(subtitleSourcePreferencePath(), "utf8")) as { path?: unknown };
      if (typeof parsed.path === "string" && path.isAbsolute(parsed.path)) state.lastManualVideoPath = parsed.path;
    } catch {
      /* no saved manual source */
    }
    return state.lastManualVideoPath;
  };
  const currentSubtitleVideoSelection = async () => {
    if (state.explicitVideoPath)
      return { reason: state.resumedSelectionReason ?? ("MANUAL_PATH" as const), path: state.explicitVideoPath };
    const history = await outputHistory.snapshot();
    return selectSubtitleVideoSource(history.outputs, {
      projectId: store.getProject().id,
      // Legacy title-only output is not enough to prove that a video belongs to this project.
      lastManualPath: await persistedManualSubtitlePath(),
      isManualPathValid: (candidate) => path.isAbsolute(candidate),
    });
  };
  ipcMain.handle("subtitle:analysis-video:get", () =>
    withProjectOperation(async () => {
      const result = await describeSubtitleVideo(await currentSubtitleVideoSelection());
      subtitleLog("SUBTITLE_UI", {
        projectId: store.getProject().id,
        videoPath: "outputPath" in result ? result.outputPath : undefined,
        loadedProjectCues: store.getProject().subtitleCues.length,
      });
      return result;
    }),
  );
  ipcMain.handle("subtitle:analysis-video:choose", (event) =>
    withProjectOperation(async () => {
      const selectedProjectId = store.getProject().id;
      const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
      const options: Electron.OpenDialogOptions = {
        title: "選擇 AI 字幕分析影片（只讀）",
        properties: ["openFile"],
        filters: [{ name: "影片", extensions: ["mp4", "mov", "mkv", "m4v", "avi", "webm"] }],
      };
      const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
      if (result.canceled || !result.filePaths[0]) return null;
      const selectedPath = path.resolve(result.filePaths[0]);
      const file = await stat(selectedPath);
      if (!file.isFile() || file.size < 1) throw new Error("選取的分析影片不存在或是空檔案。");
      if (store.getProject().id !== selectedProjectId) throw new Error("選取影片期間已切換專案；請重新選擇。");
      state.lastManualVideoPath = selectedPath;
      if (state.visualController || state.aiCheckRunPromise)
        throw new Error("字幕分析正在進行，請先停止後再切換分析影片。");
      state.explicitVideoPath = selectedPath;
      state.resumedSelectionReason = undefined;
      await mkdir(path.dirname(subtitleSourcePreferencePath()), { recursive: true });
      const preferencePartial = `${subtitleSourcePreferencePath()}.${process.pid}.partial`;
      await writeFile(preferencePartial, JSON.stringify({ schemaVersion: 1, path: selectedPath }, null, 2), "utf8");
      await rename(preferencePartial, subtitleSourcePreferencePath());
      return describeSubtitleVideo({ reason: "MANUAL_PATH", path: selectedPath });
    }),
  );
  const publishSubtitleVisualProgress = (
    event: Electron.IpcMainInvokeEvent,
    progress: SubtitleVisualAnalysisProgress,
  ) => {
    if (!event.sender.isDestroyed()) sendIpcEvent(event.sender, "subtitle:visual-job:progress", progress);
  };
  const subtitlePreflight = async (
    options: SubtitleVisualAnalysisOptions,
    selection?: Awaited<ReturnType<typeof currentSubtitleVideoSelection>>,
    projectSnapshot?: ProjectManifest,
  ): Promise<SubtitleVisualPreflight> => {
    const project = projectSnapshot ?? store.getProject();
    const selected = selection ?? (await currentSubtitleVideoSelection());
    if (!selected.path) throw new Error("請先選擇分析影片。");
    const media = await subtitleVideoProbe.probe(selected.path);
    const videoDurationMs = media.durationMs ?? 0;
    if (videoDurationMs <= 0) throw new Error("影片沒有有效時長。");
    const projectDurationMs = buildTimelinePlan(project, { includeIntro: project.introSegments.length > 0 }).durationMs;
    const comparison = subtitleAnalysisMode(selected.reason, projectDurationMs, videoDurationMs);
    const identity =
      selected.reason === "PROJECT_CONCAT"
        ? ("PROJECT_OUTPUT" as const)
        : selected.reason === "LATEST_CONCAT"
          ? ("LEGACY_PROJECT_OUTPUT" as const)
          : ("EXTERNAL" as const);
    const recommendedMode = comparison.mode;
    const siblingSrt = path.join(path.dirname(selected.path), `${path.parse(selected.path).name}.srt`);
    let existingSrtPath: string | undefined;
    let existingSrtCount = 0;
    try {
      const imported = await importSrtFile(siblingSrt);
      existingSrtPath = siblingSrt;
      existingSrtCount = imported.cues.length;
    } catch {
      /* no readable sibling SRT */
    }
    let modelId: string | undefined;
    let selectionMode: "AUTO" | "MANUAL" = "AUTO";
    try {
      const runtime = aiRuntime(options.provider === "GEMINI" ? "GEMINI" : "OPENAI");
      modelId = runtime.model;
      selectionMode = runtime.model.toLowerCase() === "auto" ? "AUTO" : "MANUAL";
    } catch {
      /* configuration is resolved at start, never prevents viewing subtitles */
    }
    return {
      videoPath: selected.path,
      videoDurationMs,
      projectDurationMs,
      differenceMs: comparison.differenceMs,
      toleranceMs: comparison.toleranceMs,
      timelineCompatible: comparison.compatible,
      recommendedMode,
      identity,
      existingSrtPath,
      existingSrtCount,
      projectSubtitleCount: project.subtitleCues.length,
      rawFrameEstimate: Math.ceil(videoDurationMs / (Math.max(1, Math.min(60, options.intervalSeconds)) * 1000)),
      provider: options.provider,
      selectionMode,
      modelId,
      warning:
        recommendedMode === "VIDEO_FIRST"
          ? "所選影片與目前專案未確認相容；使用影片時間軸建立獨立草稿，不會修改專案。"
          : undefined,
    };
  };
  ipcMain.handle("subtitle:visual-preflight", (_event, options: SubtitleVisualAnalysisOptions) =>
    withProjectOperation(() => subtitlePreflight(options)),
  );
  const ownedSubtitleWorkspace = async (id: string) => {
    const workspace = await standaloneSubtitles.get(id, false);
    if ((workspace.ownerProjectId ?? workspace.sourceProjectId) !== store.getProject().id)
      throw new Error("此字幕工作區不屬於目前專案；請切回原專案。");
    workspace.previewUrl = authorizeSubtitleVideo(workspace.videoPath);
    return workspace;
  };
  ipcMain.handle("subtitle:workspace:get", () =>
    withProjectOperation(() => standaloneSubtitles.latest(store.getProject().id)),
  );
  ipcMain.handle("subtitle:workspace:import-srt", (event) =>
    withProjectOperation(async () => {
      const selectedProjectId = store.getProject().id;
      const selected = await currentSubtitleVideoSelection();
      if (!selected.path) throw new Error("請先選擇要檢查的影片，再匯入既有 SRT。");
      const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
      const dialogOptions: Electron.OpenDialogOptions = {
        title: "匯入既有 SRT 到獨立影片檢查工作區",
        defaultPath: userPreferences.getLastDirectory("SUBTITLE_INPUT", app.getPath("documents")),
        properties: ["openFile"],
        filters: [{ name: "SubRip 字幕", extensions: ["srt"] }],
      };
      const picked = window
        ? await dialog.showOpenDialog(window, dialogOptions)
        : await dialog.showOpenDialog(dialogOptions);
      if (picked.canceled || !picked.filePaths[0]) return null;
      const imported = await importSrtFile(picked.filePaths[0]);
      const media = await subtitleVideoProbe.probe(selected.path);
      const durationMs = media.durationMs ?? 0;
      if (durationMs <= 0) throw new Error("所選影片沒有有效時長。");
      if (imported.cues.some((cue) => cue.endMs > durationMs))
        throw new Error("SRT 字幕超出所選影片時長；來源檔保持不變，請選擇相符影片或修正副本。");
      const file = await stat(selected.path);
      const fingerprint = createHash("sha256").update(`${selected.path}\0${file.size}\0${file.mtimeMs}`).digest("hex");
      if (store.getProject().id !== selectedProjectId) throw new Error("匯入字幕期間已切換專案，請重新匯入。");
      await userPreferences.rememberDirectory("SUBTITLE_INPUT", picked.filePaths[0]);
      return standaloneSubtitles.create(
        selected.path,
        fingerprint,
        durationMs,
        imported.cues.map((cue) => ({
          ...cue,
          timelineScope: "MAIN" as const,
          origin: "IMPORTED_SRT" as const,
          reviewStatus: "DRAFT" as const,
        })),
        undefined,
        selectedProjectId,
      );
    }),
  );
  ipcMain.handle("subtitle:project-ai-check:prepare", () =>
    withProjectOperation(async () => {
      const project = store.getProject();
      if (project.introSegments.length > 0)
        throw new Error(
          "目前專案含片頭，片頭與正片字幕使用各自時間軸；為避免把合併成品時間誤套回專案，v0.88 暫不建立可回寫的全專案 AI 檢查工作區。可使用獨立影片工作區，只保存 AI draft。",
        );
      const selected = await currentSubtitleVideoSelection();
      if (!selected.path || selected.reason !== "PROJECT_CONCAT")
        throw new Error(
          "AI 檢查現有專案字幕只接受帶有目前 projectId 的成功輸出；legacy／外部影片請使用獨立影片字幕工作區。",
        );
      const media = await subtitleVideoProbe.probe(selected.path);
      const durationMs = media.durationMs ?? 0;
      const projectDurationMs = buildTimelinePlan(project, {
        includeIntro: project.introSegments.length > 0,
      }).durationMs;
      const compatibility = subtitleTimelineCompatibility(projectDurationMs, durationMs);
      if (!compatibility.compatible) throw new Error("目前專案輸出時長與時間線不相容，不能檢查或套回專案字幕。");
      const file = await stat(selected.path);
      const fingerprint = createHash("sha256").update(`${selected.path}\0${file.size}\0${file.mtimeMs}`).digest("hex");
      return standaloneSubtitles.create(selected.path, fingerprint, durationMs, structuredClone(project.subtitleCues), {
        projectId: project.id,
        timelineRevision: project.timelineRevision,
      });
    }),
  );
  let subtitleWorkspaceWrites: Promise<unknown> = Promise.resolve();
  const withSubtitleWorkspaceWrite = <T>(write: () => Promise<T>): Promise<T> =>
    withProjectOperation(() => {
      const queued = subtitleWorkspaceWrites.then(write, write);
      subtitleWorkspaceWrites = queued;
      return queued;
    });
  ipcMain.handle("subtitle:workspace:save", (_event, id: string, cues: SubtitleCue[]) =>
    withSubtitleWorkspaceWrite(async () => {
      await ownedSubtitleWorkspace(id);
      return standaloneSubtitles.save(id, cues);
    }),
  );
  ipcMain.handle("subtitle:workspace:export", (_event, id: string, token: string) =>
    withSubtitleWorkspaceWrite(async () => {
      const selected = getSubtitleOutput(token);
      return runSubtitleOutput(selected.context, async (signal) => {
        const workspace = await ownedSubtitleWorkspace(id);
        state.outputTokens.delete(token);
        const backupPath = await backupExistingSubtitleOutput(selected.outputPath);
        const result = await exportSrt(workspace.cues, selected.outputPath, signal);
        return { ...result, backupPath };
      });
    }),
  );
  const evidenceFrameCache = new Map<string, string>();
  const pendingEvidenceFrames = new Map<string, Promise<{ url: string }>>();
  let evidenceFrameQueue: Promise<unknown> = Promise.resolve();
  const subtitleEvidenceFrame = async (id: string, timestampMs: number): Promise<{ url: string }> => {
    if (!Number.isFinite(timestampMs)) throw new Error("字幕影格時間無效。");
    const workspace = await ownedSubtitleWorkspace(id);
    await standaloneSubtitles.validateSource(workspace);
    const startMs = Math.max(0, Math.min(workspace.videoDurationMs - 1, Math.round(timestampMs)));
    const key = `${id}:${startMs}`;
    const cached = evidenceFrameCache.get(key);
    if (cached) return { url: cached };
    const pending = pendingEvidenceFrames.get(key);
    if (pending) return pending;
    const job = evidenceFrameQueue
      .catch((error: unknown) => console.warn("[ipc] 前一個證據畫面擷取失敗。", error))
      .then(async () => {
        let image = "";
        await subtitleFrameExtractor.extractBatches(
          {
            sourcePath: workspace.videoPath,
            projectId: workspace.id,
            cacheRoot: path.join(app.getPath("userData"), "cache"),
            segments: [{ type: "MAIN", startMs, endMs: startMs + 1 }],
            intervalSeconds: 1,
            detectSceneChanges: false,
            deduplicateFrames: false,
          },
          async (frames) => {
            if (frames[0]) image = `data:image/jpeg;base64,${(await readFile(frames[0].path)).toString("base64")}`;
          },
        );
        evidenceFrameCache.set(key, image);
        if (evidenceFrameCache.size > 20) evidenceFrameCache.delete(evidenceFrameCache.keys().next().value!);
        return { url: image };
      })
      .finally(() => pendingEvidenceFrames.delete(key));
    pendingEvidenceFrames.set(key, job);
    evidenceFrameQueue = job;
    return job;
  };
  ipcMain.handle("subtitle:workspace:frame", (_event, id: string, timestampMs: number) =>
    withProjectOperation(() => subtitleEvidenceFrame(id, timestampMs)),
  );

  const publishSubtitleAiCheckProgress = (event: Electron.IpcMainInvokeEvent, progress: SubtitleAiCheckProgress) => {
    if (!event.sender.isDestroyed()) sendIpcEvent(event.sender, "subtitle:ai-check:progress", progress);
  };
  const runSubtitleAiCheck = async (
    event: Electron.IpcMainInvokeEvent,
    request: SubtitleAiCheckRequest,
    controller: AbortController,
    resumeOnly = false,
  ): Promise<SubtitleAiCheckJobSnapshot> => {
    if (!request.enabled) throw new Error("逐筆 AI 檢查預設關閉；請先明確勾選啟用。");
    const workspace = await ownedSubtitleWorkspace(request.workspaceId);
    const options = {
      enabled: true,
      interactiveConfirmation: request.interactiveConfirmation !== false,
      provider: request.provider,
      displayLanguage: request.displayLanguage,
      title: request.title.slice(0, 240),
      description: request.description.slice(0, 4000),
    };
    const saved = await subtitleAiCheckJobs.load();
    const sameInput =
      saved?.workspaceId === workspace.id &&
      saved.videoFingerprint === workspace.videoFingerprint &&
      JSON.stringify(saved.options) === JSON.stringify(options);
    if (resumeOnly && !sameInput) throw new Error("找不到可繼續的逐筆 AI 字幕檢查工作。");
    let snapshot = sameInput
      ? saved!
      : createSubtitleAiCheckSnapshot(workspace.id, workspace.videoFingerprint, options, workspace.cues.length);
    let runtime: Awaited<ReturnType<typeof subtitleProvider>>;
    try {
      await standaloneSubtitles.validateSource(workspace);
      if (controller.signal.aborted) throw new DOMException("AI 字幕檢查已停止。", "AbortError");
      runtime = await subtitleProvider(request.provider);
    } catch (error) {
      if (controller.signal.aborted) throw new DOMException("AI 字幕檢查已停止。", "AbortError");
      const categorized = classifySubtitleAiCheckError(error);
      snapshot.progress = {
        ...snapshot.progress,
        status: "FAILED",
        total: workspace.cues.length,
        errorCode: categorized.code,
        error: categorized.message,
      };
      await subtitleAiCheckJobs.save(snapshot);
      publishSubtitleAiCheckProgress(event, snapshot.progress);
      throw categorized;
    }
    if (controller.signal.aborted) throw new DOMException("AI 字幕檢查已停止。", "AbortError");
    const provider =
      runtime.provider.kind === "GEMINI"
        ? new GeminiSubtitleAiCheckProvider(runtime.model, runtime.apiKey)
        : new OpenAiSubtitleAiCheckProvider(runtime.model, runtime.apiKey);
    const completedCacheCurrent = workspace.cues.every((cue, index) =>
      snapshot.proposals.some(
        (proposal) =>
          proposal.cueId === cue.id &&
          proposal.baseCueRevision === subtitleCueRevision(cue) &&
          proposal.baseContextRevision ===
            subtitleAiCheckContextRevision(
              cue,
              workspace.cues[index - 1],
              workspace.cues[index + 1],
              options.title,
              options.description,
            ) &&
          proposal.provider === provider.kind &&
          proposal.modelId === provider.modelId,
      ),
    );
    if (snapshot.progress.status === "COMPLETED" && completedCacheCurrent) {
      publishSubtitleAiCheckProgress(event, snapshot.progress);
      return snapshot;
    }
    if (snapshot.progress.status === "COMPLETED")
      snapshot = createSubtitleAiCheckSnapshot(
        workspace.id,
        workspace.videoFingerprint,
        options,
        workspace.cues.length,
      );
    if (
      resumeOnly &&
      options.interactiveConfirmation &&
      snapshot.proposals.some((proposal) => proposal.status === "PENDING" || proposal.status === "EDITING")
    )
      throw new Error("請先處理目前 AI 建議，再繼續下一筆。");
    const startedAt = Date.now();
    const previousElapsed = snapshot.progress.elapsedMs;
    snapshot.progress = {
      ...snapshot.progress,
      status: "RUNNING",
      total: workspace.cues.length,
      provider: provider.kind,
      modelId: provider.modelId,
      error: undefined,
      errorCode: undefined,
    };
    await subtitleAiCheckJobs.save(snapshot);
    publishSubtitleAiCheckProgress(event, snapshot.progress);
    try {
      for (let index = snapshot.progress.nextCueIndex; index < workspace.cues.length; index += 1) {
        if (controller.signal.aborted) throw new DOMException("AI 字幕檢查已停止。", "AbortError");
        const latestWorkspace = await ownedSubtitleWorkspace(workspace.id);
        const latestCueIndex = latestWorkspace.cues.findIndex((item) => item.id === workspace.cues[index].id);
        const cue = latestWorkspace.cues[latestCueIndex];
        if (!cue) {
          snapshot.progress = {
            ...snapshot.progress,
            processed: index + 1,
            nextCueIndex: index + 1,
            elapsedMs: previousElapsed + Date.now() - startedAt,
          };
          await subtitleAiCheckJobs.save(snapshot);
          continue;
        }
        const previous = latestWorkspace.cues[latestCueIndex - 1];
        const next = latestWorkspace.cues[latestCueIndex + 1];
        const contextRevision = subtitleAiCheckContextRevision(cue, previous, next, options.title, options.description);
        const priorProposal = snapshot.proposals.find(
          (item) =>
            item.cueId === cue.id &&
            item.baseCueRevision === subtitleCueRevision(cue) &&
            item.baseContextRevision === contextRevision &&
            item.provider === provider.kind &&
            item.modelId === provider.modelId,
        );
        if (priorProposal) {
          snapshot.progress = {
            ...snapshot.progress,
            processed: index + 1,
            nextCueIndex: index + 1,
            cacheHits: snapshot.progress.cacheHits + 1,
            currentCueId: cue.id,
            elapsedMs: previousElapsed + Date.now() - startedAt,
          };
          await subtitleAiCheckJobs.save(snapshot);
          publishSubtitleAiCheckProgress(event, snapshot.progress);
          continue;
        }
        const middle = Math.round((cue.startMs + cue.endMs) / 2);
        const times = [
          ...new Set(
            [
              previous ? Math.round((previous.startMs + previous.endMs) / 2) : undefined,
              cue.startMs,
              middle,
              Math.max(cue.startMs, cue.endMs - 1),
              next ? Math.round((next.startMs + next.endMs) / 2) : undefined,
            ].filter((value): value is number => value !== undefined),
          ),
        ];
        const roles = times.map((time) =>
          time === cue.startMs
            ? ("START" as const)
            : time === middle
              ? ("MIDDLE" as const)
              : time === Math.max(cue.startMs, cue.endMs - 1)
                ? ("END" as const)
                : previous && time < cue.startMs
                  ? ("PREVIOUS" as const)
                  : ("NEXT" as const),
        );
        const evidence = [];
        for (let evidenceIndex = 0; evidenceIndex < times.length; evidenceIndex += 1) {
          if (controller.signal.aborted) throw new DOMException("AI 字幕檢查已停止。", "AbortError");
          try {
            const frame = await subtitleEvidenceFrame(workspace.id, times[evidenceIndex]);
            if (frame.url)
              evidence.push({ role: roles[evidenceIndex], timestampMs: times[evidenceIndex], imageDataUrl: frame.url });
          } catch (error) {
            throw new SubtitleAiCheckError(
              "FRAME_EXTRACTION",
              error instanceof Error ? error.message : "字幕檢查影格擷取失敗。",
            );
          }
        }
        if (controller.signal.aborted) throw new DOMException("AI 字幕檢查已停止。", "AbortError");
        const result = await provider.checkCue(
          {
            cue,
            cueIndex: latestCueIndex,
            cueCount: latestWorkspace.cues.length,
            videoDurationMs: workspace.videoDurationMs,
            previousCue: previous,
            nextCue: next,
            title: options.title,
            description: options.description,
            displayLanguage: options.displayLanguage,
            evidence,
          },
          controller.signal,
        );
        if (controller.signal.aborted) throw new DOMException("AI 字幕檢查已停止。", "AbortError");
        snapshot.proposals.push(
          buildSubtitleAiCheckProposal(cue, latestCueIndex, times, provider, result, contextRevision),
        );
        snapshot.progress = advanceSubtitleAiCheckProgress(
          snapshot.progress,
          index,
          cue.id,
          options.interactiveConfirmation,
          previousElapsed + Date.now() - startedAt,
        );
        await subtitleAiCheckJobs.save(snapshot);
        publishSubtitleAiCheckProgress(event, snapshot.progress);
        if (options.interactiveConfirmation) return snapshot;
      }
      snapshot.progress = {
        ...snapshot.progress,
        status: "COMPLETED",
        currentCueId: undefined,
        elapsedMs: previousElapsed + Date.now() - startedAt,
      };
      await subtitleAiCheckJobs.save(snapshot);
      publishSubtitleAiCheckProgress(event, snapshot.progress);
      return snapshot;
    } catch (error) {
      const aborted = controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError");
      const categorized = classifySubtitleAiCheckError(error);
      snapshot.progress = {
        ...snapshot.progress,
        status: aborted ? (state.aiCheckPaused ? "PAUSED" : "STOPPED") : "FAILED",
        elapsedMs: previousElapsed + Date.now() - startedAt,
        errorCode: aborted ? undefined : categorized.code,
        error: aborted ? undefined : categorized.message,
      };
      await subtitleAiCheckJobs.save(snapshot);
      publishSubtitleAiCheckProgress(event, snapshot.progress);
      if (!aborted) throw categorized;
      return snapshot;
    } finally {
      if (state.aiCheckController === controller) state.aiCheckController = undefined;
    }
  };
  const launchSubtitleAiCheck = (run: (controller: AbortController) => Promise<SubtitleAiCheckJobSnapshot>) => {
    if (state.aiCheckRunPromise) throw new Error("逐筆 AI 字幕檢查正在執行中。");
    const controller = new AbortController();
    state.aiCheckController = controller;
    state.aiCheckPaused = false;
    const task = run(controller).finally(() => {
      if (state.aiCheckController === controller) state.aiCheckController = undefined;
    });
    state.aiCheckRunPromise = task;
    void task.then(
      () => {
        if (state.aiCheckRunPromise === task) state.aiCheckRunPromise = undefined;
      },
      () => {
        if (state.aiCheckRunPromise === task) state.aiCheckRunPromise = undefined;
      },
    );
    return task;
  };
  ipcMain.handle("subtitle:ai-check:get", () => withProjectOperation(() => subtitleAiCheckJobs.load()));
  ipcMain.handle("subtitle:ai-check:start", (event, request: SubtitleAiCheckRequest) =>
    withProjectOperation(() => launchSubtitleAiCheck((controller) => runSubtitleAiCheck(event, request, controller))),
  );
  ipcMain.handle("subtitle:ai-check:pause", async () => {
    state.aiCheckPaused = true;
    const running = state.aiCheckRunPromise;
    state.aiCheckController?.abort();
    if (running) await running.catch(() => undefined);
  });
  ipcMain.handleProject("subtitle:ai-check:stop", async () => {
    state.aiCheckPaused = false;
    const running = state.aiCheckRunPromise;
    if (state.aiCheckController) state.aiCheckController.abort();
    if (running) await running.catch(() => undefined);
    const snapshot = await subtitleAiCheckJobs.load();
    if (snapshot && (snapshot.progress.status === "PAUSED" || snapshot.progress.status === "RUNNING")) {
      snapshot.progress = { ...snapshot.progress, status: "STOPPED", currentCueId: undefined };
      await subtitleAiCheckJobs.save(snapshot);
    }
    return snapshot;
  });
  ipcMain.handle("subtitle:ai-check:resume", (event) =>
    withProjectOperation(() =>
      launchSubtitleAiCheck(async (controller) => {
        const saved = await subtitleAiCheckJobs.load();
        if (controller.signal.aborted) throw new DOMException("AI 字幕檢查已停止。", "AbortError");
        if (!saved) throw new Error("找不到可繼續的逐筆 AI 字幕檢查工作。");
        return runSubtitleAiCheck(event, { workspaceId: saved.workspaceId, ...saved.options }, controller, true);
      }),
    ),
  );
  ipcMain.handle("subtitle:ai-check:action", (_event, action: SubtitleAiCheckAction) =>
    withSubtitleWorkspaceWrite(async () => {
      const snapshot = await subtitleAiCheckJobs.load();
      if (!snapshot || snapshot.workspaceId !== action.workspaceId)
        throw new Error("逐筆 AI 字幕檢查工作不存在或已過期。");
      const proposalIndex = snapshot.proposals.findIndex((item) => item.id === action.proposalId);
      if (proposalIndex < 0) throw new Error("找不到這筆 AI 字幕建議。");
      if (snapshot.progress.status === "RUNNING") throw new Error("請先暫停逐筆 AI 檢查，再處理建議。");
      const workspace = await ownedSubtitleWorkspace(action.workspaceId);
      const linkedProject = workspace.sourceProjectId ? store.getProject() : undefined;
      if (
        (action.action === "APPLY" || action.action === "EDIT") &&
        linkedProject &&
        (linkedProject.id !== workspace.sourceProjectId ||
          linkedProject.timelineRevision !== workspace.sourceTimelineRevision)
      )
        throw new Error("專案時間線已變更；AI 建議保留但不能套用，請重新建立檢查工作。");
      const proposal = snapshot.proposals[proposalIndex];
      const expectedProjectRevision = workspace.sourceCueRevisions?.[proposal.cueId] ?? proposal.baseCueRevision;
      const projectCueMatches = (project: ProjectManifest) => {
        const cue = project.subtitleCues.find((item) => item.id === proposal.cueId);
        return cue !== undefined && subtitleCueRevision(cue) === expectedProjectRevision;
      };
      const appliesChange = action.action === "APPLY" || action.action === "EDIT";
      const resolved =
        appliesChange && linkedProject && !projectCueMatches(linkedProject)
          ? { cues: workspace.cues, proposal: { ...proposal, status: "CONFLICT" as const }, conflict: true }
          : resolveSubtitleAiCheckAction(workspace.cues, proposal, action, workspace.videoDurationMs);
      snapshot.proposals[proposalIndex] = resolved.proposal;
      let updatedWorkspace = workspace;
      let updatedProject: ProjectManifest | undefined;
      if (appliesChange && !resolved.conflict) {
        const appliedCue = resolved.cues.find((cue) => cue.id === proposal.cueId)!;
        const previousSourceRevisions = workspace.sourceCueRevisions ?? { [proposal.cueId]: expectedProjectRevision };
        updatedWorkspace = await standaloneSubtitles.save(
          workspace.id,
          resolved.cues,
          linkedProject ? { ...previousSourceRevisions, [proposal.cueId]: subtitleCueRevision(appliedCue) } : undefined,
        );
        if (linkedProject) {
          try {
            updatedProject = await store.setSubtitleCues((current) => {
              if (
                current.id !== workspace.sourceProjectId ||
                current.timelineRevision !== workspace.sourceTimelineRevision ||
                !projectCueMatches(current)
              )
                throw new Error("專案字幕或時間線已有更新，請重新建立檢查工作。");
              const { startMs, endMs, text, userEdited, reviewStatus } = appliedCue;
              return current.subtitleCues.map((cue) =>
                cue.id === appliedCue.id ? { ...cue, startMs, endMs, text, userEdited, reviewStatus } : cue,
              );
            });
          } catch (error) {
            try {
              await standaloneSubtitles.save(workspace.id, workspace.cues, previousSourceRevisions);
            } catch (restoreError) {
              throw new AggregateError([error, restoreError], "套用 AI 建議失敗，草稿無法還原。");
            }
            throw error;
          }
        }
      }
      await subtitleAiCheckJobs.save(snapshot);
      return {
        workspace: updatedWorkspace,
        project: updatedProject,
        proposal: resolved.proposal,
        conflict: resolved.conflict,
      };
    }),
  );
  const saveSubtitleVisualCheckpoint = async (options: SubtitleVisualAnalysisOptions, status: string) => {
    await mkdir(path.dirname(subtitleVisualCheckpointPath()), { recursive: true });
    const partial = `${subtitleVisualCheckpointPath()}.${process.pid}.partial`;
    await writeFile(
      partial,
      JSON.stringify(
        {
          schemaVersion: 2,
          projectId: store.getProject().id,
          options,
          status,
          ...state.visualResumeData,
          updatedAt: new Date().toISOString(),
        },
        null,
        2,
      ),
      "utf8",
    );
    await rename(partial, subtitleVisualCheckpointPath());
  };
  const runSubtitleVisualJob = async (
    event: Electron.IpcMainInvokeEvent,
    options: SubtitleVisualAnalysisOptions,
    controller: AbortController,
  ) => {
    const project = store.getProject();
    const selected = await currentSubtitleVideoSelection();
    if (!selected.path) throw new Error("找不到可分析的成功 Final Output，請先選擇影片。");
    const media = await subtitleVideoProbe.probe(selected.path);
    const durationMs = media.durationMs ?? 0;
    if (durationMs <= 0) throw new Error("分析影片沒有有效時長。");
    const combined = buildTimelinePlan(project, { includeIntro: project.introSegments.length > 0 });
    const preflight = await subtitlePreflight(options, selected, project);
    if (controller.signal.aborted) throw new DOMException("AI 畫面字幕分析已取消。", "AbortError");
    if (options.srtPolicy === "CANCEL") return;
    const mode = options.analysisMode === "VIDEO_FIRST" ? "VIDEO_FIRST" : preflight.recommendedMode;
    subtitleLog("AI", {
      mode,
      selected: selected.path,
      videoDurationMs: durationMs,
      projectDurationMs: combined.durationMs,
      differenceMs: preflight.differenceMs,
    });
    const assetById = new Map(project.sources.map((asset) => [asset.id, asset]));
    const segments =
      mode === "VIDEO_FIRST"
        ? [{ type: "MAIN" as const, startMs: 0, endMs: durationMs }]
        : combined.clips
            .filter((clip) => options.scopes.includes(clip.scope))
            .map((clip) => ({
              type:
                clip.scope === "INTRO"
                  ? ("INTRO" as const)
                  : assetById.get(clip.assetId)?.kind === "IMAGE"
                    ? ("PHOTO" as const)
                    : clip.mediaInsertionId
                      ? ("INSERT" as const)
                      : ("MAIN" as const),
              startMs: clip.outputStartMs,
              endMs: clip.outputEndMs,
            }));
    if (!segments.length) throw new Error("所選字幕範圍沒有可分析片段。");
    state.visualLastOptions = structuredClone(options);
    const startedAt = Date.now();
    let lastProgress: SubtitleVisualAnalysisProgress = {
      status: "RUNNING",
      phase: "PREPARING_VIDEO",
      rawFrames: 0,
      sceneFrames: 0,
      deduplicatedFrames: 0,
      sentFrames: 0,
      requests: 0,
      elapsedMs: 0,
      tokens: 0,
      cacheHits: 0,
      temporaryBytes: 0,
      mode,
    };
    const base = (): SubtitleVisualAnalysisProgress => ({ ...lastProgress, elapsedMs: Date.now() - startedAt });
    const publish = (patch: Partial<SubtitleVisualAnalysisProgress>) => {
      lastProgress = { ...base(), ...patch };
      publishSubtitleVisualProgress(event, lastProgress);
    };
    publishSubtitleVisualProgress(event, base());
    try {
      if (preflight.existingSrtPath && options.srtPolicy === "BACKUP") {
        const backup = `${preflight.existingSrtPath}.backup_${new Date().toISOString().replace(/[:.]/g, "-")}.srt`;
        await copyFile(preflight.existingSrtPath, backup, 1);
      }
      const file = await stat(selected.path);
      const videoFingerprint = createHash("sha256")
        .update(`${selected.path}\0${file.size}\0${file.mtimeMs}`)
        .digest("hex");
      const contextRevision = createHash("sha256")
        .update(
          JSON.stringify({
            title: options.title.trim(),
            description: options.description.trim(),
            mode,
            timeline: segments.map((segment) => [segment.type, segment.startMs, segment.endMs]),
          }),
        )
        .digest("hex");
      try {
        const saved = JSON.parse(
          await readFile(subtitleVisualCheckpointPath(), "utf8"),
        ) as typeof state.visualResumeData & {
          projectId?: string;
          status?: string;
          options?: SubtitleVisualAnalysisOptions;
        };
        const sameOptions = JSON.stringify(saved.options) === JSON.stringify(options);
        state.visualResumeData =
          ["PAUSED", "FAILED", "CANCELLED"].includes(saved.status ?? "") &&
          saved.projectId === project.id &&
          saved.videoFingerprint === videoFingerprint &&
          saved.contextRevision === contextRevision &&
          sameOptions
            ? saved
            : {};
      } catch {
        state.visualResumeData = {};
      }
      state.visualResumeData = {
        ...state.visualResumeData,
        videoPath: selected.path,
        selectionReason: selected.reason,
        videoFingerprint,
        contextRevision,
      };
      if (state.visualResumeData.progress)
        lastProgress = { ...state.visualResumeData.progress, status: "RUNNING", mode };
      const resolvedProvider = await subtitleProvider(options.provider);
      let provider: import("../services/subtitle-vision-orchestrator").SubtitleVisionProvider =
        resolvedProvider.provider;
      publish({ modelId: resolvedProvider.model });
      subtitleLog("AI", { provider: provider.kind, model: provider.version });
      const cache = new DiskSubtitleVisionCache(
        path.join(app.getPath("userData"), "cache", "subtitle-vision", project.id),
      );
      const allDrafts: import("../services/subtitle-vision-orchestrator").SubtitleVisionDraft[] = [
        ...(state.visualResumeData.drafts ?? []),
      ];
      const frameSegments = new Map<string, SubtitleVisionFrame["segmentType"]>(
        Object.entries(state.visualResumeData.frameSegments ?? {}) as Array<
          [string, SubtitleVisionFrame["segmentType"]]
        >,
      );
      let processedFrames = state.visualResumeData.progress?.sentFrames ?? 0;
      let requestCount = state.visualResumeData.progress?.requests ?? 0;
      let tokenCount = state.visualResumeData.progress?.tokens ?? 0;
      let cacheHits = state.visualResumeData.progress?.cacheHits ?? 0;
      let frameIndex = 0;
      const extracted = await subtitleFrameExtractor.extractBatches(
        {
          sourcePath: selected.path,
          cacheRoot: path.join(app.getPath("userData"), "cache"),
          projectId: project.id,
          segments,
          intervalSeconds: options.intervalSeconds,
          detectSceneChanges: options.detectSceneChanges,
          deduplicateFrames: options.deduplicateFrames,
          sceneThreshold: 0.3,
          signal: controller.signal,
          onProgress: (item) =>
            publish({
              phase: item.stage === "SCENES" ? "SCENE_DETECTION" : "EXTRACTING_FRAMES",
              rawFrames: item.rawFrames ?? lastProgress.rawFrames,
              sceneFrames: item.sceneFrames ?? lastProgress.sceneFrames,
              deduplicatedFrames: item.deduplicatedFrames ?? lastProgress.deduplicatedFrames,
            }),
        },
        async (items, batchIndex) => {
          if (batchIndex < (state.visualResumeData.nextBatch ?? 0)) {
            frameIndex += items.length;
            return;
          }
          const batch: SubtitleVisionFrame[] = [];
          let temporaryBytes = 0;
          for (const item of items) {
            const bytes = await readFile(item.path);
            temporaryBytes += bytes.byteLength;
            const id = `frame-${frameIndex++}-${item.timeMs}`;
            frameSegments.set(id, item.segmentType);
            batch.push({
              id,
              timestampMs: item.timeMs,
              imageDataUrl: `data:image/jpeg;base64,${bytes.toString("base64")}`,
              fingerprint: createHash("sha256").update(bytes).digest("hex"),
              videoFingerprint,
              videoDurationMs: durationMs,
              contextRevision,
              segmentType: item.segmentType,
              context: {
                projectName: mode === "PROJECT_AWARE" ? project.name : "",
                title: options.title,
                description: options.description,
                previousSubtitle: allDrafts.at(-1)?.text,
                neighborTimestampsMs: items.map((frame) => frame.timeMs),
              },
            });
          }
          publish({ phase: "AI_ANALYZING", temporaryBytes });
          const fallbackResult = await runSubtitleVisionBatchWithFallback(
            batch,
            provider,
            cache,
            { density: options.density, language: options.displayLanguage, signal: controller.signal },
            {
              catalog: aiModels,
              apiKey: resolvedProvider.apiKey,
              selectionMode: resolvedProvider.selectionMode,
              onFallback: (previousModel, nextModel, reason) => {
                publish({ modelId: nextModel });
                subtitleLog("AI_FALLBACK", { previousModel, nextModel, status: reason.status, code: reason.code });
              },
            },
          );
          provider = fallbackResult.provider;
          const analyzed = fallbackResult.result;
          allDrafts.push(...analyzed.drafts);
          processedFrames += batch.length;
          requestCount += analyzed.progress.requests;
          tokenCount += analyzed.progress.inputTokens + analyzed.progress.outputTokens;
          cacheHits += analyzed.progress.cacheHits;
          subtitleLog("AI_BATCH", {
            batchIndex,
            frames: batch.length,
            requests: requestCount,
            tokens: tokenCount,
            cacheHits,
          });
          publish({
            phase: "AI_ANALYZING",
            sentFrames: processedFrames,
            requests: requestCount,
            tokens: tokenCount,
            cacheHits,
            temporaryBytes,
          });
          state.visualResumeData = {
            videoPath: selected.path,
            selectionReason: selected.reason,
            videoFingerprint,
            contextRevision,
            nextBatch: batchIndex + 1,
            drafts: allDrafts,
            frameSegments: Object.fromEntries(frameSegments),
            progress: base(),
          };
          await saveSubtitleVisualCheckpoint(options, "RUNNING");
        },
      );
      publish({ phase: "GENERATING_SUBTITLES" });
      const finalSourceStat = await stat(selected.path);
      if (finalSourceStat.size !== file.size || finalSourceStat.mtimeMs !== file.mtimeMs)
        throw new Error("分析期間影片已變更；既有字幕保留，請重新分析新影片。");
      const merged = mergeSubtitleVisionDrafts(allDrafts, { durationMs, maxCharsPerLine: 60 });
      const currentProject = store.getProject();
      const writeMode: SubtitleAnalysisMode =
        mode === "PROJECT_AWARE" &&
        currentProject.id === project.id &&
        currentProject.timelineRevision === project.timelineRevision
          ? "PROJECT_AWARE"
          : "VIDEO_FIRST";
      const introOrigin = combined.clips.find((clip) => clip.scope === "INTRO")?.outputStartMs ?? 0;
      const mainOrigin = combined.clips.find((clip) => clip.scope === "MAIN")?.outputStartMs ?? 0;
      const cues = merged.map((draft) => {
        const scope: SubtitleTimelineScope = frameSegments.get(draft.frameId) === "INTRO" ? "INTRO" : "MAIN";
        const origin = writeMode === "VIDEO_FIRST" ? 0 : scope === "INTRO" ? introOrigin : mainOrigin;
        return {
          id: randomUUID(),
          startMs: Math.max(0, draft.startMs - origin),
          endMs: Math.max(1, draft.endMs - origin),
          text: draft.text,
          timelineScope: scope,
          origin: "AI_VISUAL" as const,
          reviewStatus: "DRAFT" as const,
          aiConfidence: Math.round(draft.confidence * 100),
          aiWarnings: draft.warning ? [draft.warning] : [],
          aiAnalysisVersion: provider.version,
        };
      });
      const workspace =
        writeMode === "VIDEO_FIRST"
          ? await standaloneSubtitles.create(selected.path, videoFingerprint, durationMs, cues, undefined, project.id)
          : undefined;
      subtitleLog("SUBTITLE", { mode: writeMode, draftGenerated: cues.length, workspaceId: workspace?.id });
      if (writeMode === "PROJECT_AWARE")
        await store.replaceAiSubtitleDrafts(cues, options.scopes, "PRESERVE_USER_EDITED");
      state.visualResumeData = {};
      await saveSubtitleVisualCheckpoint(options, "COMPLETED");
      publish({
        status: "COMPLETED",
        phase: "DRAFT_READY",
        mode: writeMode,
        rawFrames: extracted.plan.counters.raw,
        sceneFrames: extracted.plan.counters.scene,
        deduplicatedFrames: extracted.plan.counters.dedup,
        sentFrames: processedFrames,
        requests: requestCount,
        tokens: tokenCount,
        cacheHits,
        draftCount: cues.length,
        temporaryBytes: 0,
      });
      return { mode: writeMode, generatedCount: cues.length, workspace };
    } catch (error) {
      const paused = state.visualPaused && error instanceof Error && error.name === "AbortError";
      await saveSubtitleVisualCheckpoint(
        options,
        paused ? "PAUSED" : error instanceof Error && error.name === "AbortError" ? "CANCELLED" : "FAILED",
      );
      publishSubtitleVisualProgress(event, {
        ...base(),
        status: paused ? "PAUSED" : error instanceof Error && error.name === "AbortError" ? "CANCELLED" : "FAILED",
        error: error instanceof Error ? error.message : String(error),
      });
      if (!paused) throw error;
    } finally {
      if (state.visualController === controller) state.visualController = undefined;
    }
  };
  const launchSubtitleVisualJob = <T>(run: (controller: AbortController) => Promise<T>): Promise<T> => {
    if (state.visualRunPromise || state.visualController) throw new Error("AI 畫面字幕分析已在進行中。");
    const controller = new AbortController();
    state.visualController = controller;
    state.visualPaused = false;
    const task = run(controller).finally(() => {
      if (state.visualController === controller) state.visualController = undefined;
      if (state.visualRunPromise === task) state.visualRunPromise = undefined;
    });
    state.visualRunPromise = task;
    return task;
  };
  ipcMain.handle("subtitle:visual-job:start", (event, options: SubtitleVisualAnalysisOptions) =>
    withProjectOperation(() =>
      launchSubtitleVisualJob((controller) => runSubtitleVisualJob(event, options, controller)),
    ),
  );
  ipcMain.handle("subtitle:visual-job:pause", async () => {
    state.visualPaused = true;
    state.visualController?.abort();
    await state.visualRunPromise?.catch(() => undefined);
  });
  ipcMain.handleProject("subtitle:visual-job:cancel", async () => {
    state.visualPaused = false;
    const running = state.visualRunPromise;
    state.visualController?.abort();
    if (running) await running.catch(() => undefined);
    else if (state.visualLastOptions) await saveSubtitleVisualCheckpoint(state.visualLastOptions, "CANCELLED");
  });
  ipcMain.handle("subtitle:visual-job:resume", (event) =>
    withProjectOperation(() =>
      launchSubtitleVisualJob(async (controller) => {
        const saved = JSON.parse(await readFile(subtitleVisualCheckpointPath(), "utf8")) as {
          projectId: string;
          options: SubtitleVisualAnalysisOptions;
          videoPath?: string;
          selectionReason?: string;
        };
        if (saved.projectId !== store.getProject().id) throw new Error("暫停工作不屬於目前專案。");
        if (controller.signal.aborted) throw new DOMException("AI 畫面字幕分析已取消。", "AbortError");
        if (saved.videoPath && path.isAbsolute(saved.videoPath)) {
          state.explicitVideoPath = saved.videoPath;
          state.resumedSelectionReason =
            saved.selectionReason === "PROJECT_CONCAT" || saved.selectionReason === "LATEST_CONCAT"
              ? saved.selectionReason
              : "MANUAL_PATH";
        }
        if (!state.visualLastOptions) {
          state.visualLastOptions = saved.options;
        }
        return runSubtitleVisualJob(event, state.visualLastOptions, controller);
      }),
    ),
  );
  ipcMain.handle("subtitle:visual-cue:regenerate", (_event, request: SubtitleVisualCueRegenerateRequest) =>
    withProjectOperation(async () => {
      const project = store.getProject();
      const cue = project.subtitleCues.find((item) => item.id === request.cueId);
      if (!cue || cue.origin !== "AI_VISUAL" || cue.reviewStatus !== "DRAFT")
        throw new Error("只能重新產生待確認的畫面 AI 草稿。");
      const selected = await currentSubtitleVideoSelection();
      if (!selected.path) throw new Error("找不到可分析的成功 Final Output。");
      const combined = buildTimelinePlan(project, { includeIntro: project.introSegments.length > 0 });
      const origin =
        cue.timelineScope === "INTRO"
          ? (combined.clips.find((clip) => clip.scope === "INTRO")?.outputStartMs ?? 0)
          : (combined.clips.find((clip) => clip.scope === "MAIN")?.outputStartMs ?? 0);
      const media = await subtitleVideoProbe.probe(selected.path);
      const durationMs = media.durationMs ?? 0;
      const compatibility = subtitleTimelineCompatibility(combined.durationMs, durationMs);
      if (!compatibility.compatible || selected.reason !== "PROJECT_CONCAT")
        throw new Error("只有帶目前 projectId 的成功輸出可更新專案字幕；請改用獨立草稿。");
      const center = origin + Math.round((cue.startMs + cue.endMs) / 2);
      const startMs = Math.max(0, center - 1_000);
      const endMs = Math.min(durationMs, center + 1_001);
      const { provider } = await subtitleProvider(request.provider);
      const file = await stat(selected.path);
      const videoFingerprint = createHash("sha256")
        .update(`${selected.path}\0${file.size}\0${file.mtimeMs}`)
        .digest("hex");
      const contextRevision = createHash("sha256")
        .update(JSON.stringify([cue.id, cue.startMs, cue.endMs, request.instruction, request.displayLanguage]))
        .digest("hex");
      const drafts: import("../services/subtitle-vision-orchestrator").SubtitleVisionDraft[] = [];
      await subtitleFrameExtractor.extractBatches(
        {
          projectId: project.id,
          sourcePath: selected.path,
          cacheRoot: path.join(app.getPath("userData"), "cache"),
          segments: [{ type: "MAIN", startMs, endMs }],
          intervalSeconds: 1,
          detectSceneChanges: false,
          deduplicateFrames: true,
        },
        async (items) => {
          const frames: SubtitleVisionFrame[] = [];
          for (let index = 0; index < items.length; index += 1) {
            const bytes = await readFile(items[index].path);
            frames.push({
              id: `cue-${cue.id}-${index}`,
              timestampMs: items[index].timeMs,
              imageDataUrl: `data:image/jpeg;base64,${bytes.toString("base64")}`,
              fingerprint: createHash("sha256").update(bytes).digest("hex"),
              videoFingerprint,
              videoDurationMs: durationMs,
              contextRevision,
              segmentType: "MAIN",
              context: {
                projectName: project.name,
                title: project.aiStoryContext.topic,
                description:
                  `${project.aiStoryContext.storySummary ?? ""}\nUser correction: ${request.instruction}`.trim(),
                previousSubtitle: cue.text,
              },
            });
          }
          const result = await runSubtitleVisionDrafts(
            frames,
            provider,
            new DiskSubtitleVisionCache(path.join(app.getPath("userData"), "cache", "subtitle-vision", project.id)),
            { density: "STANDARD", language: request.displayLanguage },
          );
          drafts.push(...result.drafts);
        },
      );
      if (!drafts.length) throw new Error("附近畫面沒有產生可用字幕建議。");
      const text = drafts
        .map((draft) => draft.text.trim())
        .filter(Boolean)
        .join(" ")
        .slice(0, 120);
      return {
        text,
        confidence: Math.min(...drafts.map((draft) => draft.confidence)),
        warning: drafts.find((draft) => draft.warning)?.warning,
      };
    }),
  );
  ipcMain.handleProject("subtitle:ai-generate", async (event, options: AiSubtitleGenerationOptions) => {
    if (state.aiGenerateController) throw new Error("AI 字幕分析已在進行中。");
    const controller = new AbortController();
    state.aiGenerateController = controller;
    const backgroundJobId = beginBackgroundJob("AI_SUBTITLES", "AI 知識型字幕產出");
    const cancelIfRendererCloses = () => controller.abort();
    event.sender.once("destroyed", cancelIfRendererCloses);
    try {
      const result = await aiStory.generateSubtitles(options, controller.signal, (progress) => {
        updateBackgroundJob(backgroundJobId, {
          percent: progress.total ? Math.round((progress.processed / progress.total) * 100) : 0,
          detail: progress.currentName ?? progress.phase,
        });
        if (!event.sender.isDestroyed()) sendIpcEvent(event.sender, "ai:analysis-progress", progress);
      });
      finishBackgroundJob(backgroundJobId, "COMPLETED", { detail: "字幕草稿已保存到專案" });
      return result;
    } catch (error) {
      finishBackgroundJob(
        backgroundJobId,
        error instanceof Error && error.name === "AbortError" ? "CANCELLED" : "FAILED",
        { error: error instanceof Error ? error.message : String(error) },
      );
      throw error;
    } finally {
      event.sender.removeListener("destroyed", cancelIfRendererCloses);
      if (state.aiGenerateController === controller) state.aiGenerateController = undefined;
    }
  });
  ipcMain.handle("subtitle:ai-cancel", () => state.aiGenerateController?.abort());
  ipcMain.handleProject("subtitle:material-analyze", async (event, request: MaterialSubtitleAnalysisRequest) => {
    if (state.materialController) throw new Error("素材影像分析已在進行中。");
    const controller = new AbortController();
    state.materialController = controller;
    const backgroundJobId = beginBackgroundJob("AI_MATERIAL_ANALYSIS", "素材影像／物種字幕分析");
    const cancelIfRendererCloses = () => controller.abort();
    event.sender.once("destroyed", cancelIfRendererCloses);
    try {
      const result = await aiStory.analyzeMaterialForSubtitles(request, controller.signal, (progress) => {
        updateBackgroundJob(backgroundJobId, {
          percent: progress.total ? Math.round((progress.processed / progress.total) * 100) : 0,
          detail: progress.currentName ?? progress.phase,
        });
        if (!event.sender.isDestroyed()) sendIpcEvent(event.sender, "ai:analysis-progress", progress);
      });
      finishBackgroundJob(backgroundJobId, "COMPLETED", { detail: `已產生 ${result.drafts.length} 筆待確認字幕` });
      return result;
    } catch (error) {
      finishBackgroundJob(
        backgroundJobId,
        error instanceof Error && error.name === "AbortError" ? "CANCELLED" : "FAILED",
        { error: error instanceof Error ? error.message : String(error) },
      );
      throw error;
    } finally {
      event.sender.removeListener("destroyed", cancelIfRendererCloses);
      if (state.materialController === controller) state.materialController = undefined;
    }
  });
  ipcMain.handle("subtitle:material-cancel", () => state.materialController?.abort());
  ipcMain.handleProject("subtitle:build-intro-preview", async (event, includeBgm: boolean = false) => {
    if (state.previewController) throw new Error("480P 片頭字幕預覽正在建立中。");
    if (typeof includeBgm !== "boolean") throw new Error("片頭配樂預覽設定無效。");
    const controller = new AbortController();
    state.previewController = controller;
    const backgroundJobId = beginBackgroundJob("SUBTITLE_PREVIEW", "字幕片頭 480P 預覽");
    const cancelIfRendererCloses = () => controller.abort();
    event.sender.once("destroyed", cancelIfRendererCloses);
    try {
      const result = await subtitlePreviews.ensureIntro480p(includeBgm, controller.signal, (progress) => {
        updateBackgroundJob(backgroundJobId, { percent: progress.percent, detail: progress.phase });
        if (!event.sender.isDestroyed()) sendIpcEvent(event.sender, "subtitle:preview-progress", progress);
      });
      await outputHistory.registerRender(
        {
          jobId: `subprev-${result.cacheKey}`,
          outputPath: result.outputPath,
          sizeBytes: result.sizeBytes,
          expectedDurationMs: result.durationMs,
          transitionSeconds: store.getProject().timelineTransitionSeconds,
          resolution: "480P",
          purpose: "INTRO",
          bgmAppliedCount: includeBgm ? store.getProject().bgmTracks.length : 0,
          includedIntroSegmentCount: store.getProject().introSegments.length,
        },
        store.getProject().name,
        store.getProject().id,
      );
      finishBackgroundJob(backgroundJobId, "COMPLETED", { detail: result.outputPath });
      return result;
    } catch (error) {
      finishBackgroundJob(
        backgroundJobId,
        error instanceof Error && error.name === "AbortError" ? "CANCELLED" : "FAILED",
        { error: error instanceof Error ? error.message : String(error) },
      );
      throw error;
    } finally {
      event.sender.removeListener("destroyed", cancelIfRendererCloses);
      if (state.previewController === controller) state.previewController = undefined;
    }
  });
  ipcMain.handle("subtitle:cancel-intro-preview", () => state.previewController?.abort());
  ipcMain.handleProject("subtitle:choose-input", async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const options: Electron.OpenDialogOptions = {
      title: "匯入 UTF-8 SRT 字幕",
      defaultPath: userPreferences.getLastDirectory("SUBTITLE_INPUT", app.getPath("documents")),
      properties: ["openFile"],
      filters: [{ name: "SubRip 字幕", extensions: ["srt"] }],
    };
    const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths[0]) return null;
    await userPreferences.rememberDirectory("SUBTITLE_INPUT", result.filePaths[0]);
    return importSrtFile(result.filePaths[0]);
  });
  ipcMain.handle("subtitle:choose-output", async (event, suggestedName: string) => {
    if (admission.switching) throw new Error("專案正在切換，請稍後再試。");
    const context = store.getProjectContext();
    for (const [token, item] of state.outputTokens)
      if (Date.now() - item.createdAt > 30 * 60 * 1000) state.outputTokens.delete(token);
    const safeStem = path
      .basename(typeof suggestedName === "string" ? suggestedName : "")
      .replace(/\.srt$/i, "")
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
      .trim();
    const options: Electron.SaveDialogOptions = {
      title: "匯出 UTF-8 SRT 字幕",
      defaultPath: path.join(
        userPreferences.getLastDirectory("SUBTITLE_OUTPUT", app.getPath("documents")),
        `${safeStem || "SceneryWalker_subtitles"}.srt`,
      ),
      filters: [{ name: "SubRip 字幕", extensions: ["srt"] }],
      properties: ["showOverwriteConfirmation", "createDirectory"],
    };
    const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const result = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return null;
    const outputPath =
      path.extname(result.filePath).toLowerCase() === ".srt" ? result.filePath : `${result.filePath}.srt`;
    await userPreferences.rememberDirectory("SUBTITLE_OUTPUT", outputPath);
    const token = randomUUID();
    if (admission.switching || !store.isCurrentProjectContext(context))
      throw new Error("專案已切換，請重新選擇字幕輸出位置。");
    state.outputTokens.set(token, { outputPath, createdAt: Date.now(), context });
    return { token, displayPath: outputPath };
  });
  const getSubtitleOutput = (token: string) => {
    const selected = state.outputTokens.get(token);
    if (
      !selected ||
      Date.now() - selected.createdAt > 30 * 60 * 1000 ||
      !store.isCurrentProjectContext(selected.context)
    ) {
      state.outputTokens.delete(token);
      throw new Error("字幕輸出位置授權已失效，請重新選擇。");
    }
    return selected;
  };
  const subtitleScopes = (scopes?: SubtitleTimelineScope[]) => {
    const selected: SubtitleTimelineScope[] = scopes === undefined ? ["MAIN"] : scopes;
    if (!Array.isArray(selected) || selected.length !== 1 || !["INTRO", "MAIN"].includes(selected[0]))
      throw new Error("SRT 使用單一時間軸，請分別匯出片頭與正片字幕。");
    return new Set<SubtitleTimelineScope>(selected);
  };
  const assertSubtitleScopeReviewed = (project: ProjectManifest, scope: SubtitleTimelineScope) => {
    const timelineRevision =
      scope === "INTRO"
        ? (project.introTimelineRevision ?? project.timelineRevision)
        : (project.mainTimelineRevision ?? project.timelineRevision);
    const reviewRevision =
      scope === "INTRO"
        ? (project.introSubtitleReviewRevision ?? project.subtitleTimelineRevision)
        : (project.mainSubtitleReviewRevision ?? project.subtitleTimelineRevision);
    if (timelineRevision !== reviewRevision) throw new Error("字幕時間線已變更，請重新逐筆確認後再匯出正式 SRT。");
  };
  const runSubtitleOutput = <T>(context: ProjectContext, operation: (signal: AbortSignal) => Promise<T>) =>
    runProjectScopedJob(context, async () => {
      if (state.exportController) throw new Error("已有字幕輸出作業正在進行。");
      const controller = new AbortController();
      state.exportController = controller;
      try {
        return await operation(controller.signal);
      } finally {
        if (state.exportController === controller) state.exportController = undefined;
      }
    });
  ipcMain.handle("subtitle:export", async (_event, token: string, scopes?: SubtitleTimelineScope[]) => {
    const selected = getSubtitleOutput(token);
    return runSubtitleOutput(selected.context, async (signal) => {
      const selectedScopes = subtitleScopes(scopes);
      const confirmedCues = () => {
        const project = store.getProject();
        const confirmed = project.subtitleCues.filter(
          (cue) => (cue.reviewStatus ?? "CONFIRMED") === "CONFIRMED" && selectedScopes.has(cue.timelineScope ?? "MAIN"),
        );
        if (!confirmed.length) throw new Error("沒有已確認的字幕可匯出；AI 草稿必須逐項確認。");
        for (const scope of selectedScopes) assertSubtitleScopeReviewed(project, scope);
        return confirmed;
      };
      const confirmed = confirmedCues();
      const approved = serializeSrt(confirmed);
      const result = await exportSrt(confirmed, selected.outputPath, signal, () => {
        if (serializeSrt(confirmedCues()) !== approved) throw new Error("字幕審核內容已變更，請重新確認後再輸出。");
      });
      state.outputTokens.delete(token);
      return result;
    });
  });
  ipcMain.handle("subtitle:save-ai-draft", async (_event, token: string, scopes?: SubtitleTimelineScope[]) => {
    const selected = getSubtitleOutput(token);
    return runSubtitleOutput(selected.context, async (signal) => {
      const selectedScopes = subtitleScopes(scopes);
      const drafts = store
        .getProject()
        .subtitleCues.filter(
          (cue) => (cue.reviewStatus ?? "CONFIRMED") === "DRAFT" && selectedScopes.has(cue.timelineScope ?? "MAIN"),
        )
        .sort(
          (left, right) =>
            (left.timelineScope ?? "MAIN").localeCompare(right.timelineScope ?? "MAIN") || left.startMs - right.startMs,
        );
      if (!drafts.length) throw new Error("目前範圍沒有待確認的 AI 字幕草稿。");
      const saved = await writeSubtitleAiDraft(selected.outputPath, drafts, signal);
      selected.draftCues = drafts.map((cue) => ({ id: cue.id, scope: cue.timelineScope ?? "MAIN" }));
      const preflight = await preflightSubtitleAiDraft(selected.outputPath);
      return { ...saved, officialExists: preflight.officialExists, defaultChoice: preflight.defaultChoice };
    });
  });
  ipcMain.handle(
    "subtitle:promote-ai-draft",
    async (_event, token: string, choice: "BACKUP" | "OVERWRITE" | "CANCEL") => {
      const selected = getSubtitleOutput(token);
      if (choice !== "BACKUP" && choice !== "OVERWRITE" && choice !== "CANCEL")
        throw new Error("字幕衝突處理選項無效。");
      if (choice === "CANCEL") return { cancelled: true };
      return runSubtitleOutput(selected.context, async (signal) => {
        const reviewedCues = () => {
          if (!selected.draftCues?.length) throw new Error("找不到這份草稿的審核範圍，請重新保存 AI 草稿。");
          const project = store.getProject();
          // A CONFIRMED flag alone is insufficient after an edit to the corresponding timeline.
          const scopes = new Set(selected.draftCues.map((cue) => cue.scope));
          for (const scope of scopes) assertSubtitleScopeReviewed(project, scope);
          const cuesById = new Map(project.subtitleCues.map((cue) => [cue.id, cue]));
          return selected.draftCues
            .map(({ id, scope }) => {
              const cue = cuesById.get(id);
              if (!cue || (cue.reviewStatus ?? "CONFIRMED") !== "CONFIRMED" || (cue.timelineScope ?? "MAIN") !== scope)
                throw new Error("草稿字幕已移除、移動或尚未逐筆確認；不能升級正式 SRT。");
              return cue;
            })
            .sort(
              (left, right) =>
                (left.timelineScope ?? "MAIN").localeCompare(right.timelineScope ?? "MAIN") ||
                left.startMs - right.startMs,
            );
        };
        const cues = reviewedCues();
        const approved = serializeSrt(cues);
        const result = await promoteStoredSubtitleAiDraft(selected.outputPath, choice, {
          signal,
          reviewedCues: cues,
          validateBeforeCommit: () => {
            if (serializeSrt(reviewedCues()) !== approved) throw new Error("字幕審核內容已變更，請重新確認後再輸出。");
          },
        });
        if (!result.cancelled) state.outputTokens.delete(token);
        return result;
      });
    },
  );
  ipcMain.handle("subtitle:cancel-export", () => state.exportController?.abort());
}

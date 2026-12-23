import { IpcActivityGate } from "./services/ipc-activity-gate";
import { ipcTrust } from "./services/ipc-trust";
import path from "node:path";
import { app, BrowserWindow, ipcMain as electronIpcMain } from "electron";
import { isLocalAbsolutePath } from "../shared/local-path";
import { ConcatRenderService } from "./services/concat-render";
import { IntroAnalyzer } from "./services/intro-analyzer";
import { PreviewCache } from "./services/preview-cache";
import { ProjectStore } from "./services/project-store";
import { SourceService } from "./services/source-service";
import { ExternalPlayerService } from "./services/external-player";
import { PlayerSettingsStore } from "./services/player-settings";
import { BgmService } from "./services/bgm-service";
import { AiSettingsStore } from "./services/ai-settings";
import { AiModelCatalogService } from "./services/ai-model-catalog";
import { AiStoryAnalysisService } from "./services/ai-story-analysis";
import { YoutubeSettingsStore, YoutubeUploadService } from "./services/youtube-upload";
import { PlatformUploadHandoffService } from "./services/platform-upload-handoff";
import { OutputHistoryStore } from "./services/output-history";
import { UserPreferencesStore } from "./services/user-preferences";
import { TranslationSettingsStore } from "./services/translation-settings";
import { SubtitleTranslationService } from "./services/subtitle-translation";
import { SubtitlePreviewService } from "./services/subtitle-preview";
import { MusicSuggestionService } from "./services/music-suggestion";
import { AiPublishAssetsService } from "./services/ai-publish-assets";
import type { VoiceSeparation } from "./services/voice-separation";
import type { PhotoSound } from "./services/photo-sound";
import { RenderPowerGuard } from "./services/render-power-guard";
import { RenderHardwareService } from "./services/render-hardware";
import { RenderBenchmarkService } from "./services/render-benchmark";
import { AudioPreviewService } from "./services/audio-preview";
import { RenderCommandState } from "./services/render-command-state";
import { RemoteControlServer } from "./services/remote-control-server";
import { createPhoneBackend } from "./services/remote-phone";
import { PostSuccessPowerScheduler } from "./services/post-success-power";
import { activityBlockReason } from "./services/activity-gate";
import { createTypedIpcMain, sendIpcEvent } from "./ipc/typed";
import { ProjectAdmission } from "./ipc/project-admission";
import { BackgroundJobRegistry } from "./ipc/background-jobs";
import { RenderCoordinator } from "./ipc/render-coordinator";
import { registerProjectIpc } from "./ipc/project";
import { registerRenderIpc, type OutputTokenMap } from "./ipc/render";
import { registerPublishIpc, type ThumbnailTokenMap } from "./ipc/publish";
import { registerAppSettingsIpc } from "./ipc/app-settings";
import { registerIntroIpc } from "./ipc/intro";
import { registerAiIpc } from "./ipc/ai";
import { registerBgmIpc } from "./ipc/bgm";
import { SubtitleState } from "./ipc/subtitle-state";
import { registerSubtitleIpc } from "./ipc/subtitle";
import { createAppCommands, type AppCommandDeps } from "./commands/app-commands";
import { CommandRegistry } from "./commands/command-registry";

export function registerIpc(
  store: ProjectStore,
  sources: SourceService,
  previews: PreviewCache,
  concatRenderer: ConcatRenderService,
  introAnalyzer: IntroAnalyzer,
  playerSettings: PlayerSettingsStore,
  externalPlayers: ExternalPlayerService,
  bgm: BgmService,
  aiSettings: AiSettingsStore,
  aiStory: AiStoryAnalysisService,
  translationSettings: TranslationSettingsStore,
  subtitleTranslation: SubtitleTranslationService,
  youtubeSettings: YoutubeSettingsStore,
  youtubeUpload: YoutubeUploadService,
  platformUploadHandoff: PlatformUploadHandoffService,
  outputHistory: OutputHistoryStore,
  userPreferences: UserPreferencesStore,
  subtitlePreviews: SubtitlePreviewService,
  musicSuggestions: MusicSuggestionService,
  aiPublishAssets: AiPublishAssetsService,
  renderPowerGuard: RenderPowerGuard,
  renderHardware: RenderHardwareService,
  renderBenchmark: RenderBenchmarkService,
  audioPreviews: AudioPreviewService,
  renderCommands: RenderCommandState,
  remoteControl: RemoteControlServer,
  postSuccessPower: PostSuccessPowerScheduler,
  photoSound: PhotoSound,
  voiceSeparation: VoiceSeparation,
): {
  sealForUpdate: () => () => void;
  blockingWorkReason: (options?: { ignoreRenderAdmission?: boolean }) => string | undefined;
  commands: CommandRegistry;
} {
  const activity = new IpcActivityGate();
  // The window reaches a handler through Electron IPC (sender checked by ipcTrust); the command layer reaches the same
  // handler through this map after its own checks. Both pass the activity gate and project admission.
  const handlers = new Map<string, (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => Promise<unknown>>();
  const register: Parameters<typeof createTypedIpcMain>[0]["handle"] = (channel, listener) => {
    const handler = (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) =>
      activity.run(() => listener(event, ...args));
    handlers.set(channel, handler);
    electronIpcMain.handle(channel, ipcTrust.guardHandle(handler));
  };
  const ipcMain = createTypedIpcMain({
    handle: register,
    // Direct project edits must claim the same admission as longer-running import jobs:
    // a queued mutation during new/open might otherwise be applied to the replacement project.
    handleProject: (channel, listener) =>
      register(channel, (event, ...args) =>
        runProjectScopedJob(store.getProjectContext(), async () => listener(event, ...args)),
      ),
  });
  const aiModels = new AiModelCatalogService(app.getPath("userData"));
  const aiRuntime = (provider: "OPENAI" | "GEMINI", accountId?: string) => {
    if (provider === "OPENAI") {
      const runtime = aiSettings.getRuntimeAccount(accountId);
      return { key: runtime.apiKey, model: runtime.visionModel };
    }
    const runtime = aiSettings.getRuntimeGeminiReview();
    if (!runtime.apiKey) throw new Error("Gemini 尚未設定 API Key。");
    return { key: runtime.apiKey, model: runtime.model };
  };
  const outputTokens: OutputTokenMap = new Map();
  const thumbnailTokens: ThumbnailTokenMap = new Map();
  const subtitleState = new SubtitleState();
  let lastActiveProjectContext = store.getProjectContext();
  store.subscribe((change) => {
    if (!store.isCurrentProjectContext(lastActiveProjectContext)) {
      lastActiveProjectContext = store.getProjectContext();
      outputTokens.clear();
      thumbnailTokens.clear();
      renderCommands.resetProject(change.project.name);
      subtitleState.resetForProjectChange();
    }
    renderCommands.setProjectName(change.project.name);
    remoteControl.projectChanged(change.project.updatedAt);
    for (const window of BrowserWindow.getAllWindows())
      if (!window.isDestroyed()) sendIpcEvent(window.webContents, "project:changed", change);
  });
  remoteControl.setStatusListener((status) => {
    for (const window of BrowserWindow.getAllWindows())
      if (!window.isDestroyed()) sendIpcEvent(window.webContents, "remote-control:status", status);
  });
  const admission = new ProjectAdmission(store);
  const { runProjectScopedJob } = admission;
  const backgroundJobs = new BackgroundJobRegistry(() => store.getProject());
  const renderCoordinator = new RenderCoordinator(activity, admission, postSuccessPower);
  const { renderAdmission } = renderCoordinator;
  const assertNoRunningProjectJobs = () => {
    if (renderAdmission.busy) throw new Error("轉檔或資源作業正在進行，請完成後再切換專案。");
    if (admission.switching) throw new Error("已有專案開啟或另存作業正在執行，請在完成後重試。");
    if (admission.activeJobs > 0) throw new Error("目前專案的編輯、匯入或其他作業正在進行，請完成或取消後再切換專案。");
    if (admission.activeSubtitleOperations > 0 || subtitleState.hasRunningWork())
      throw new Error("目前有字幕或 AI 工作正在進行，請完成或暫停後再切換專案。");
    const running = backgroundJobs.running();
    if (running.length)
      throw new Error(
        `目前有 ${running.length} 個背景工作正在處理「${running[0].projectName ?? "目前專案"}」，完成或取消後才能切換專案。`,
      );
  };
  registerAppSettingsIpc({
    ipcMain,
    store,
    admission,
    backgroundJobs,
    userPreferences,
    postSuccessPower,
    remoteControl,
    playerSettings,
    externalPlayers,
    voiceSeparation,
  });
  const projectIpc = registerProjectIpc({
    ipcMain,
    store,
    sources,
    previews,
    userPreferences,
    photoSound,
    admission,
    assertNoRunningProjectJobs,
  });
  const renderIpc = registerRenderIpc({
    ipcMain,
    store,
    admission,
    renderCoordinator,
    backgroundJobs,
    userPreferences,
    concatRenderer,
    renderCommands,
    outputTokens,
    outputHistory,
    externalPlayers,
    renderPowerGuard,
    renderHardware,
    renderBenchmark,
    audioPreviews,
    postSuccessPower,
  });
  const introIpc = registerIntroIpc({ ipcMain, store, backgroundJobs, introAnalyzer });
  const aiIpc = registerAiIpc({
    ipcMain,
    store,
    aiSettings,
    aiStory,
    aiModels,
    aiRuntime,
    translationSettings,
    subtitleTranslation,
  });
  const publishIpc = registerPublishIpc({
    ipcMain,
    store,
    sources,
    admission,
    backgroundJobs,
    renderCoordinator,
    userPreferences,
    aiPublishAssets,
    outputHistory,
    youtubeSettings,
    youtubeUpload,
    platformUploadHandoff,
    renderPowerGuard,
    postSuccessPower,
    thumbnailTokens,
  });
  const bgmIpc = registerBgmIpc({
    ipcMain,
    store,
    admission,
    backgroundJobs,
    userPreferences,
    bgm,
    externalPlayers,
    musicSuggestions,
  });
  ipcMain.handle("source:import-dropped", async (event, paths: string[]) => {
    if (!paths.length || !paths.every((item) => typeof item === "string" && isLocalAbsolutePath(item)))
      throw new Error("只能拖入這台電腦上的檔案或資料夾，不支援網路路徑。");
    const isMusic = (item: string) => path.extname(item).toLowerCase() === ".mp3";
    const music = paths.filter(isMusic);
    const footage = paths.filter((item) => !isMusic(item));
    const media = footage.length
      ? await projectIpc.files.importMedia(footage, (progress) => {
          if (!event.sender.isDestroyed())
            sendIpcEvent(event.sender, "import:progress", { ...progress, ...store.getProjectContext() });
        })
      : undefined;
    const added = music.length ? await bgmIpc.importFiles(music) : undefined;
    return {
      project: store.getProject(),
      media,
      music: added,
      errors: [...(media?.errors ?? []), ...(added?.errors ?? [])],
    };
  });
  registerSubtitleIpc({
    ipcMain,
    store,
    admission,
    backgroundJobs,
    state: subtitleState,
    userPreferences,
    outputHistory,
    aiSettings,
    aiStory,
    aiModels,
    aiRuntime,
    subtitlePreviews,
  });
  // Single activity gate shared by update seal, app close and post-success power.
  // The render admission flag is ignored only when a render itself schedules power (its own admission is active).
  const blockingWorkReason = (options: { ignoreRenderAdmission?: boolean } = {}): string | undefined =>
    activityBlockReason({
      renderInFlight: renderPowerGuard.isActive,
      renderPreflight: !(options.ignoreRenderAdmission && renderCoordinator.schedulingPower) && renderAdmission.busy,
      projectSwitching: admission.switching,
      backgroundWork: Boolean(
        activity.isBusy(options.ignoreRenderAdmission && renderCoordinator.schedulingPower) ||
        admission.activeJobs > 0 ||
        projectIpc.hasActiveImport() ||
        introIpc.hasActiveIntroAnalysis() ||
        aiIpc.hasActiveVoiceInput() ||
        bgmIpc.hasActiveMusicSuggestion() ||
        renderIpc.hasActiveAudioPreview() ||
        publishIpc.hasActivePublishWork() ||
        admission.activeSubtitleOperations > 0 ||
        subtitleState.hasRunningWork() ||
        projectIpc.activePreviewCount() > 0,
      ),
    });
  const sealForUpdate = (): (() => void) => {
    assertNoRunningProjectJobs();
    if (blockingWorkReason()) throw new Error("目前還有匯入、預覽、AI 或上傳工作，請完成後再切換版本。");
    return activity.seal();
  };
  const { importMedia, openProject, saveProjectAs, relinkFolder } = projectIpc.files;
  const gated =
    <A, R>(operation: (argument: A) => Promise<R>) =>
    (argument: A): Promise<R> =>
      activity.run(() => operation(argument));
  const commands = new CommandRegistry(
    createAppCommands({
      store,
      preferences: () => userPreferences.snapshot(),
      renderCommands,
      // Commands only use handlers that never touch the calling window (no dialogs, no progress events).
      invoke: ((channel: string, ...args: unknown[]) =>
        handlers.get(channel)!(undefined as never, ...args)) as AppCommandDeps["invoke"],
      files: {
        importMedia: gated(importMedia),
        openProject: gated(openProject),
        saveProjectAs: gated(saveProjectAs),
        relinkFolder: gated(relinkFolder),
        importMusic: gated(bgmIpc.importFiles),
      },
    }),
  );
  remoteControl.setPhoneBackend(
    createPhoneBackend({
      run: (name, args) => commands.run("PHONE", name, args),
      find: (clipId, variant) => previews.resolveExisting(clipId, variant),
      make: async (clipId, variant) => handlers.get("preview:ensure")!(undefined as never, clipId, variant),
      cancel: (clipId, variant) => handlers.get("preview:cancel")!(undefined as never, clipId, variant),
    }),
  );
  return { sealForUpdate, blockingWorkReason, commands };
}

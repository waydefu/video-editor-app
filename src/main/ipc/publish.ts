import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import path from "node:path";
import { app, BrowserWindow, dialog } from "electron";
import { isLocalAbsolutePath } from "../../shared/local-path";
import type {
  AiPublishGenerationOptions,
  BrowserUploadPlatform,
  ThumbnailRenderRequest,
  YoutubeSettingsUpdate,
  YoutubeUploadRequest,
} from "../../shared/domain";
import type { AiPublishAssetsService } from "../services/ai-publish-assets";
import type { OutputHistoryStore } from "../services/output-history";
import type { PlatformUploadHandoffService } from "../services/platform-upload-handoff";
import { completedYoutubeUploadQualifies, type PostSuccessPowerScheduler } from "../services/post-success-power";
import { protectedProjectPaths } from "../services/protected-output-path";
import type { ProjectContext, ProjectStore } from "../services/project-store";
import type { RenderPowerGuard } from "../services/render-power-guard";
import type { SourceService } from "../services/source-service";
import { renderThumbnail } from "../services/thumbnail-render";
import type { UserPreferencesStore } from "../services/user-preferences";
import type { YoutubeSettingsStore, YoutubeUploadService } from "../services/youtube-upload";
import type { BackgroundJobRegistry } from "./background-jobs";
import type { ProjectAdmission } from "./project-admission";
import type { RenderCoordinator } from "./render-coordinator";
import type { TypedIpcMain } from "./typed";
import { sendIpcEvent } from "./typed";

/** Thumbnail output locations the renderer was authorised to write to (token -> path), cleared when the project changes. */
export type ThumbnailTokenMap = Map<
  string,
  { outputPath: string; createdAt: number; format: "jpg" | "png"; context: ProjectContext }
>;

export interface PublishIpcDeps {
  ipcMain: TypedIpcMain;
  store: ProjectStore;
  sources: SourceService;
  admission: ProjectAdmission;
  backgroundJobs: BackgroundJobRegistry;
  renderCoordinator: RenderCoordinator;
  userPreferences: UserPreferencesStore;
  aiPublishAssets: AiPublishAssetsService;
  outputHistory: OutputHistoryStore;
  youtubeSettings: YoutubeSettingsStore;
  youtubeUpload: YoutubeUploadService;
  platformUploadHandoff: PlatformUploadHandoffService;
  renderPowerGuard: RenderPowerGuard;
  postSuccessPower: PostSuccessPowerScheduler;
  thumbnailTokens: ThumbnailTokenMap;
}

export interface PublishIpcStatus {
  /** True while AI publish-asset analysis, a YouTube sign-in or a YouTube upload is running. */
  hasActivePublishWork: () => boolean;
}

/** AI publish assets and thumbnails, YouTube settings/upload and browser-upload handoff. */
export function registerPublishIpc(deps: PublishIpcDeps): PublishIpcStatus {
  const {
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
  } = deps;
  const { begin: beginBackgroundJob, update: updateBackgroundJob, finish: finishBackgroundJob } = backgroundJobs;
  const { notifyPowerSuccess } = renderCoordinator;

  let aiPublishController: AbortController | undefined;
  let youtubeAuthController: AbortController | undefined;
  let youtubeUploadController: AbortController | undefined;
  let youtubeConfigBusy = false;
  const youtubeThumbnailTokens = new Map<string, { path: string; createdAt: number }>();
  // Video IDs returned by uploads performed by this app in this session; thumbnail retry is limited to them.
  const uploadedYoutubeVideoIds = new Set<string>();
  const registerYoutubeThumbnail = (thumbnailPath: string) => {
    for (const [key, item] of youtubeThumbnailTokens)
      if (Date.now() - item.createdAt > 6 * 60 * 60_000) youtubeThumbnailTokens.delete(key);
    const token = randomUUID();
    youtubeThumbnailTokens.set(token, { path: thumbnailPath, createdAt: Date.now() });
    return token;
  };
  const resolveYoutubeThumbnail = (token: unknown): string => {
    const item = typeof token === "string" ? youtubeThumbnailTokens.get(token) : undefined;
    if (!item || Date.now() - item.createdAt > 6 * 60 * 60_000)
      throw new Error("縮圖授權已失效，請重新選擇或重新產生縮圖。");
    if (!isLocalAbsolutePath(item.path)) throw new Error("縮圖路徑必須是本機磁碟路徑。");
    return item.path;
  };
  ipcMain.handle("publish:get-assets", () => store.getProject().aiPublishAssets ?? null);
  ipcMain.handleProject("publish:set-assets", (_event, assets: import("../../shared/domain").AiPublishAssets) =>
    store.setAiPublishAssets(assets),
  );
  ipcMain.handleProject("publish:generate", async (event, options: AiPublishGenerationOptions) => {
    if (aiPublishController) throw new Error("AI 發布素材分析已在進行中。");
    const controller = new AbortController();
    aiPublishController = controller;
    const backgroundJobId = beginBackgroundJob("AI_PUBLISH_ASSETS", "AI 發布素材與縮圖建議");
    try {
      const result = await aiPublishAssets.generate(options, controller.signal, (percent, detail) => {
        updateBackgroundJob(backgroundJobId, { percent, detail });
        if (!event.sender.isDestroyed()) sendIpcEvent(event.sender, "publish:progress", { percent, detail });
      });
      finishBackgroundJob(backgroundJobId, "COMPLETED", { detail: "AI 發布素材已保存" });
      return result;
    } catch (error) {
      finishBackgroundJob(
        backgroundJobId,
        error instanceof Error && error.name === "AbortError" ? "CANCELLED" : "FAILED",
        { error: error instanceof Error ? error.message : String(error) },
      );
      throw error;
    } finally {
      if (aiPublishController === controller) aiPublishController = undefined;
    }
  });
  ipcMain.handle("publish:cancel", () => aiPublishController?.abort());
  ipcMain.handle("publish:thumbnail:choose-output", async (event, format: "jpg" | "png" = "jpg") => {
    if (format !== "jpg" && format !== "png") throw new Error("縮圖格式只支援 JPG 或 PNG。");
    if (admission.switching) throw new Error("專案正在切換，請稍後再試。");
    const context = store.getProjectContext();
    for (const [token, item] of thumbnailTokens)
      if (Date.now() - item.createdAt > 30 * 60_000) thumbnailTokens.delete(token);
    const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const result = window
      ? await dialog.showSaveDialog(window, {
          title: "另存 YouTube 縮圖",
          defaultPath: path.join(
            userPreferences.getLastDirectory("PREVIEW_OUTPUT", app.getPath("pictures")),
            `SceneryWalker_thumbnail.${format}`,
          ),
          filters: [{ name: format.toUpperCase(), extensions: [format] }],
          properties: ["showOverwriteConfirmation", "createDirectory"],
        })
      : await dialog.showSaveDialog({
          title: "另存 YouTube 縮圖",
          defaultPath: path.join(app.getPath("pictures"), `SceneryWalker_thumbnail.${format}`),
          filters: [{ name: format.toUpperCase(), extensions: [format] }],
          properties: ["showOverwriteConfirmation", "createDirectory"],
        });
    if (result.canceled || !result.filePath) return null;
    const outputPath =
      path.extname(result.filePath).toLowerCase() === `.${format}` ? result.filePath : `${result.filePath}.${format}`;
    const token = randomUUID();
    await userPreferences.rememberDirectory("PREVIEW_OUTPUT", outputPath);
    if (admission.switching || !store.isCurrentProjectContext(context))
      throw new Error("專案已切換，請重新選擇縮圖輸出位置。");
    thumbnailTokens.set(token, { outputPath, createdAt: Date.now(), format, context });
    return { token, displayPath: outputPath, format };
  });
  ipcMain.handle("publish:thumbnail:choose-import", async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const options: Electron.OpenDialogOptions = {
      title: "匯入 YouTube JPG／PNG 縮圖",
      properties: ["openFile"],
      filters: [{ name: "圖片", extensions: ["jpg", "jpeg", "png"] }],
    };
    const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths[0]) return null;
    const extension = path.extname(result.filePaths[0]).toLowerCase();
    if (extension !== ".jpg" && extension !== ".jpeg" && extension !== ".png")
      throw new Error("只支援 JPG 或 PNG 縮圖。");
    if (!isLocalAbsolutePath(result.filePaths[0])) throw new Error("縮圖必須位於本機磁碟機，不可使用網路（UNC）路徑。");
    const file = await stat(result.filePaths[0]);
    if (file.size > 2 * 1024 * 1024) throw new Error("縮圖超過 YouTube 2 MB 上限。");
    return {
      path: result.filePaths[0],
      format: extension === ".png" ? ("png" as const) : ("jpg" as const),
      uploadToken: registerYoutubeThumbnail(result.filePaths[0]),
    };
  });
  // Turns a saved thumbnail candidate (by id, never by path) into an upload token for the YouTube dialog.
  ipcMain.handle("youtube:thumbnail:authorize-candidate", async (_event, candidateId: unknown) => {
    if (typeof candidateId !== "string") throw new Error("縮圖候選無效。");
    const candidate = store.getProject().aiPublishAssets?.thumbnails.find((item) => item.id === candidateId);
    const thumbnailPath = candidate?.outputPath;
    if (!thumbnailPath || !isLocalAbsolutePath(thumbnailPath)) return null;
    const extension = path.extname(thumbnailPath).toLowerCase();
    if (extension !== ".jpg" && extension !== ".jpeg" && extension !== ".png") return null;
    const file = await stat(thumbnailPath).catch(() => undefined);
    if (!file?.isFile() || file.size <= 0 || file.size > 2 * 1024 * 1024) return null;
    return { uploadToken: registerYoutubeThumbnail(thumbnailPath) };
  });
  ipcMain.handleProject("publish:thumbnail:render", async (_event, request: ThumbnailRenderRequest) => {
    if (
      !request ||
      typeof request.outputToken !== "string" ||
      typeof request.candidateId !== "string" ||
      (request.format !== "jpg" && request.format !== "png")
    )
      throw new Error("縮圖產出要求格式無效。");
    const token = thumbnailTokens.get(request.outputToken);
    thumbnailTokens.delete(request.outputToken);
    if (
      !token ||
      token.format !== request.format ||
      Date.now() - token.createdAt > 30 * 60_000 ||
      !store.isCurrentProjectContext(token.context)
    )
      throw new Error("縮圖輸出位置授權已失效，請重新選擇儲存位置。");
    const project = store.getProject();
    const candidate = project.aiPublishAssets?.thumbnails.find((item) => item.id === request.candidateId);
    if (!candidate) throw new Error("找不到縮圖候選，請重新產生或選擇候選影格。");
    const asset = project.sources.find((item) => item.id === candidate.assetId);
    if (!asset) throw new Error("縮圖候選的來源素材不存在；來源檔沒有被修改。");
    const result = await renderThumbnail(asset, candidate, token.outputPath, request.format, undefined, {
      protectedPaths: protectedProjectPaths(project),
      getProtectedPaths: () => protectedProjectPaths(store.getProject()),
      readablePath: await sources.readablePath(asset),
    });
    return {
      candidateId: candidate.id,
      outputPath: token.outputPath,
      ...result,
      format: request.format,
      uploadToken: registerYoutubeThumbnail(token.outputPath),
    };
  });
  const assertYoutubeIdle = () => {
    if (youtubeUploadController) throw new Error("已有 YouTube 上傳正在進行中。");
    if (youtubeAuthController) throw new Error("YouTube 頻道連結正在進行中。");
    if (youtubeConfigBusy) throw new Error("YouTube 帳號設定正在變更，請稍候。");
  };
  const withYoutubeConfig = async <T>(operation: () => Promise<T>) => {
    assertYoutubeIdle();
    youtubeConfigBusy = true;
    try {
      return await operation();
    } finally {
      youtubeConfigBusy = false;
    }
  };
  ipcMain.handle("youtube:get-settings", () => youtubeSettings.getSnapshot());
  ipcMain.handle("youtube:update-settings", (_event, update: YoutubeSettingsUpdate) =>
    withYoutubeConfig(() => youtubeSettings.update(update)),
  );
  ipcMain.handle("youtube:choose-oauth-client", async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const options: Electron.OpenDialogOptions = {
      title: "選擇 Google Desktop app OAuth client JSON",
      defaultPath: userPreferences.getLastDirectory("OAUTH_CLIENT", app.getPath("documents")),
      properties: ["openFile"],
      filters: [{ name: "Google OAuth JSON", extensions: ["json"] }],
    };
    const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths[0]) return null;
    return withYoutubeConfig(async () => {
      await userPreferences.rememberDirectory("OAUTH_CLIENT", result.filePaths[0]);
      return youtubeSettings.importOAuthClient(result.filePaths[0]);
    });
  });
  ipcMain.handle("youtube:connect", async (event) => {
    assertYoutubeIdle();
    const controller = new AbortController();
    youtubeAuthController = controller;
    const cancelIfRendererCloses = () => controller.abort();
    event.sender.once("destroyed", cancelIfRendererCloses);
    try {
      return await youtubeUpload.connect(controller.signal);
    } finally {
      event.sender.removeListener("destroyed", cancelIfRendererCloses);
      if (youtubeAuthController === controller) youtubeAuthController = undefined;
    }
  });
  ipcMain.handle("youtube:cancel-connect", () => youtubeAuthController?.abort());
  ipcMain.handle("youtube:disconnect", () => withYoutubeConfig(() => youtubeUpload.disconnect()));
  const confirmPartialPublication = async (output: {
    cancelled?: boolean;
    outputPath: string;
    jobId: string;
    validateSource?: () => Promise<void>;
  }) => {
    if (!output.cancelled) return;
    const result = await dialog.showMessageBox({
      type: "warning",
      title: "確認發布未完整影片",
      message: "此影片是取消轉檔後保留的片段，並非完整成品。",
      detail: output.outputPath,
      buttons: ["取消", "仍要發布這段影片"],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    if (result.response !== 1) throw new Error("已取消發布未完整影片。");
    if (output.validateSource) await output.validateSource();
  };
  ipcMain.handle("youtube:upload", async (event, request: YoutubeUploadRequest) => {
    // Admission must be claimed synchronously, before the first await, so a
    // second click or retry cannot pass the busy check while the output lookup runs.
    assertYoutubeIdle();
    const controller = new AbortController();
    youtubeUploadController = controller;
    const cancelIfRendererCloses = () => controller.abort();
    event.sender.once("destroyed", cancelIfRendererCloses);
    let releasePowerGuard: (() => void) | undefined;
    let successfulUpload = false;
    try {
      const output =
        request && typeof request.jobId === "string"
          ? await outputHistory.getForUpload(request.jobId, controller.signal)
          : undefined;
      if (!output || output.purpose === "CLIP")
        throw new Error("單一時間段預覽不可直接上傳；請選擇正片、片頭、Shorts 或已確認的既有 MP4。");
      await confirmPartialPublication(output);
      if (controller.signal.aborted) throw new DOMException("YouTube 上傳已取消。", "AbortError");
      postSuccessPower.cancel("偵測到新的 YouTube 上傳；已取消先前排定的電源動作。");
      releasePowerGuard = renderPowerGuard.acquire();
      const thumbnailPath = request.thumbnailToken ? resolveYoutubeThumbnail(request.thumbnailToken) : undefined;
      const result = await youtubeUpload.upload(
        output.outputPath,
        { ...request, thumbnailPath },
        controller.signal,
        (progress) => {
          if (!event.sender.isDestroyed()) sendIpcEvent(event.sender, "youtube:upload-progress", progress);
        },
        output.validateSource,
      );
      if (result?.videoId) uploadedYoutubeVideoIds.add(result.videoId);
      successfulUpload = completedYoutubeUploadQualifies(result);
      return result;
    } finally {
      event.sender.removeListener("destroyed", cancelIfRendererCloses);
      if (youtubeUploadController === controller) youtubeUploadController = undefined;
      releasePowerGuard?.();
      if (successfulUpload)
        notifyPowerSuccess(
          "YOUTUBE_UPLOAD_SUCCESS",
          userPreferences.snapshot().renderDefaults.postSuccessPower ?? {
            enabled: false,
            trigger: "RENDER_SUCCESS",
            action: "SHUTDOWN",
          },
        );
    }
  });
  ipcMain.handle("youtube:cancel-upload", () => youtubeUploadController?.abort());
  ipcMain.handle("youtube:retry-thumbnail", async (_event, videoId: string, thumbnailToken: string) => {
    assertYoutubeIdle();
    if (typeof videoId !== "string" || !uploadedYoutubeVideoIds.has(videoId))
      throw new Error("只能對本次執行中由本程式上傳的影片重試縮圖。");
    const thumbnailPath = resolveYoutubeThumbnail(thumbnailToken);
    const controller = new AbortController();
    youtubeUploadController = controller;
    let releasePowerGuard: (() => void) | undefined;
    let succeeded = false;
    try {
      postSuccessPower.cancel("偵測到縮圖重試；已取消先前排定的電源動作。");
      releasePowerGuard = renderPowerGuard.acquire();
      const result = await youtubeUpload.retryThumbnail(videoId, thumbnailPath, controller.signal);
      succeeded = true;
      return result;
    } finally {
      if (youtubeUploadController === controller) youtubeUploadController = undefined;
      releasePowerGuard?.();
      if (succeeded)
        notifyPowerSuccess(
          "YOUTUBE_UPLOAD_SUCCESS",
          userPreferences.snapshot().renderDefaults.postSuccessPower ?? {
            enabled: false,
            trigger: "RENDER_SUCCESS",
            action: "SHUTDOWN",
          },
        );
    }
  });
  ipcMain.handle("youtube:open-video", (_event, videoId: string) => youtubeUpload.openVideo(videoId));
  ipcMain.handle("youtube:prepare-chrome-handoff", async (_event, jobId: string) => {
    const output = typeof jobId === "string" ? await outputHistory.getForUpload(jobId) : undefined;
    if (!output || output.purpose === "CLIP")
      throw new Error("單一時間段預覽不可直接上傳；請選擇正片、片頭、Shorts 或已確認的既有 MP4。");
    await confirmPartialPublication(output);
    await output.validateSource?.();
    return platformUploadHandoff.openYoutubeChrome(output.outputPath);
  });
  ipcMain.handle("platform-upload:open", async (_event, jobId: string, platform: BrowserUploadPlatform) => {
    const output = typeof jobId === "string" ? await outputHistory.getForUpload(jobId) : undefined;
    if (!output || output.purpose === "INTRO" || output.purpose === "CLIP")
      throw new Error("片頭／單一時間段預覽不可直接當正片投稿；請選擇正片或已確認的既有 MP4。");
    await confirmPartialPublication(output);
    await output.validateSource?.();
    return platformUploadHandoff.open(output.outputPath, platform);
  });
  ipcMain.handle("platform-upload:open-portal", (_event, platform: BrowserUploadPlatform) =>
    platformUploadHandoff.openPortal(platform),
  );
  return {
    hasActivePublishWork: () => Boolean(aiPublishController || youtubeAuthController || youtubeUploadController),
  };
}

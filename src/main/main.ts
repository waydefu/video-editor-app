import { spawn } from "node:child_process";
import path from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain as electronIpcMain,
  nativeTheme,
  powerMonitor,
  powerSaveBlocker,
  protocol,
  safeStorage,
  screen,
  session,
  shell,
} from "electron";
import { registerIpc } from "./ipc";
import { MetadataIngest } from "./services/metadata-ingest";
import { officialReleasesUrl, PortableUpdateService } from "./services/portable-update";
import { pathToFileURL } from "node:url";
import { isTrustedAppNavigation } from "./services/trusted-navigation";
import { ConcatRenderService } from "./services/concat-render";
import { IntroAnalyzer } from "./services/intro-analyzer";
import { MediaProbe } from "./services/media-probe";
import { PreviewCache } from "./services/preview-cache";
import { registerPreviewProtocol } from "./services/preview-protocol";
import { killAllRegisteredChildren } from "./services/child-registry";
import { ProjectStore } from "./services/project-store";
import { SourceService } from "./services/source-service";
import { ExternalPlayerService } from "./services/external-player";
import { PlayerSettingsStore } from "./services/player-settings";
import { BgmService } from "./services/bgm-service";
import { VoiceSeparation } from "./services/voice-separation";
import { PhotoSound } from "./services/photo-sound";
import { AiSettingsStore } from "./services/ai-settings";
import { configureAiModelCatalogRoot } from "./services/ai-model-catalog";
import { AiStoryAnalysisService } from "./services/ai-story-analysis";
import { WindowsYoutubeBrowserLauncher, YoutubeSettingsStore, YoutubeUploadService } from "./services/youtube-upload";
import { PlatformUploadHandoffService } from "./services/platform-upload-handoff";
import { OutputHistoryStore } from "./services/output-history";
import { UserPreferencesStore } from "./services/user-preferences";
import { TranslationSettingsStore } from "./services/translation-settings";
import { SubtitleTranslationService } from "./services/subtitle-translation";
import { SubtitlePreviewService } from "./services/subtitle-preview";
import { MusicSuggestionService } from "./services/music-suggestion";
import { AiPublishAssetsService } from "./services/ai-publish-assets";
import type { CredentialProtector } from "./services/ai-settings";
import { RenderPowerGuard } from "./services/render-power-guard";
import { RenderHardwareService } from "./services/render-hardware";
import { RenderBenchmarkService } from "./services/render-benchmark";
import { AudioPreviewService } from "./services/audio-preview";
import { moveWindowsCursor, safeActionCenter } from "./services/safe-cursor";
import { RenderCommandState } from "./services/render-command-state";
import { AgentControl } from "./services/agent-control";
import {
  getPageVersion,
  rememberInstalledVersion,
  removeOldVersions,
  setPageVersion,
  takeNewerVersion,
} from "./services/installed-version";
import { RemoteControlServer } from "./services/remote-control-server";
import { RememberedPhonesFile } from "./services/remote-sessions";
import { PostSuccessPowerScheduler } from "./services/post-success-power";
import { acquireSingleInstanceLock, UPDATE_HANDOFF_ARG } from "./services/single-instance";
import { RenderCachePlacement } from "./services/render-cache-placement";
import { runSubtitleReviewQa } from "./services/subtitle-review-qa";
import { ipcTrust } from "./services/ipc-trust";
import { resolveRuntimeEnv } from "./services/runtime-env";
import { isAllowedPermission } from "./services/permission-policy";
import type { IpcPlainChannel, IpcSendChannel, IpcSendContract } from "../shared/ipc-contract";
import { sendIpcEvent, type IpcHandler } from "./ipc/typed";

// Every handler registered from this file goes through the same sender check as registerIpc's handlers.
const ipcMain = {
  handle: <C extends IpcPlainChannel>(channel: C, listener: IpcHandler<C>) =>
    electronIpcMain.handle(channel, ipcTrust.guardHandle(listener)),
  on: <C extends IpcSendChannel>(
    channel: C,
    listener: (event: Electron.IpcMainEvent, ...args: IpcSendContract[C]) => unknown,
  ) => electronIpcMain.on(channel, ipcTrust.guardOn(channel, listener as Parameters<typeof electronIpcMain.on>[1])),
  removeAllListeners: (channel: IpcSendChannel) => electronIpcMain.removeAllListeners(channel),
};

// Dev/QA environment hooks are honoured only in unpackaged builds (plus the narrow packaged-smoke trio).
const runtimeEnv = resolveRuntimeEnv(process.env, app.isPackaged);

protocol.registerSchemesAsPrivileged([
  {
    scheme: "preview-media",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
    },
  },
  {
    scheme: "source-media",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
    },
  },
]);

if (runtimeEnv.testUserDataPath) {
  app.setPath("userData", path.resolve(runtimeEnv.testUserDataPath));
}

const updatesSupported = app.isPackaged && process.platform === "win32" && !runtimeEnv.testUserDataPath;
const updatesRoot = () => path.join(app.getPath("userData"), "updates");

// Two instances on one App Data folder overwrite each other's project and settings files (R1-15).
// Electron scopes this lock to the userData path, so it must be requested after the override above:
// isolated smoke and QA profiles then never contend with a real running instance.
// A portable update handoff relaunches while the old process still holds the lock, so that
// relaunch (marked by UPDATE_HANDOFF_ARG) retries for a bounded time before giving up.
const singleInstanceLock = acquireSingleInstanceLock({
  requestLock: () => app.requestSingleInstanceLock(),
  isUpdateHandoff: process.argv.includes(UPDATE_HANDOFF_ARG),
}).then((acquired) => {
  if (!acquired) {
    app.exit(0);
    return false;
  }
  // The shortcut still opens the original folder after an update: hand over to the version installed since.
  const newer =
    updatesSupported && !process.argv.includes("--this-version")
      ? takeNewerVersion(updatesRoot(), app.getVersion())
      : undefined;
  if (!newer) return true;
  app.releaseSingleInstanceLock();
  spawn(newer, [UPDATE_HANDOFF_ARG], { detached: true, stdio: "ignore", cwd: path.dirname(newer) }).unref();
  app.exit(0);
  return false;
});
app.on("second-instance", () => {
  const existing = BrowserWindow.getAllWindows().find((window) => !window.isDestroyed());
  if (!existing) return;
  if (existing.isMinimized()) existing.restore();
  existing.show();
  existing.focus();
});

let mainWindow: BrowserWindow | undefined;
let applicationQuitting = false;
let remoteControlServer: RemoteControlServer | undefined;
let agentControl: AgentControl | undefined;
const renderPowerGuard = new RenderPowerGuard(powerSaveBlocker);
// Assigned once registerIpc wires the shared activity gate; until then the app counts as busy.
let blockingWork: (options?: { ignoreRenderAdmission?: boolean }) => string | undefined = () =>
  "應用程式尚未完成初始化";
// Power countdown must not fire while imports, AI, uploads or renders are in flight.
const postSuccessPower = new PostSuccessPowerScheduler({
  isBusy: () => blockingWork({ ignoreRenderAdmission: true }) !== undefined,
});
const confirmedCloseWindowIds = new Set<number>();

// Last line of defence against orphaned ffmpeg encoders when the app exits without a graceful render stop.
// will-quit fires only after before-quit confirmation succeeded; "exit" covers crashes/process.exit paths.
app.on("will-quit", () => {
  killAllRegisteredChildren();
});
process.on("exit", () => {
  killAllRegisteredChildren();
});

app.on("before-quit", (event) => {
  const automated =
    runtimeEnv.smoke || Boolean(runtimeEnv.screenshotPath) || runtimeEnv.subtitleUiQa || runtimeEnv.subtitleReviewQa;
  const target = BrowserWindow.getAllWindows().find((window) => !window.isDestroyed());
  // On Windows, always reuse renderer close confirmation, even if only
  // unsaved UI edits remain and the main-process background-work gate is idle.
  // Keep the existing resident-app behavior on macOS.
  if (
    !automated &&
    target &&
    !applicationQuitting &&
    (process.platform === "win32" || renderPowerGuard.isActive || blockingWork() !== undefined)
  ) {
    event.preventDefault();
    sendIpcEvent(target.webContents, "app:close-requested");
    return;
  }
  applicationQuitting = true;
  void remoteControlServer?.stop();
  void agentControl?.stop();
  postSuccessPower.stop();
});

/** The page of the running version, or of a newer one with the same program code. */
let entryFilePath = path.join(__dirname, "../../dist/index.html");

/** Shows the page of an update in the running program; goes back to the current page when it does not load. */
async function openPage(window: BrowserWindow, page: string, version: string): Promise<void> {
  const previous = { page: entryFilePath, version: getPageVersion(app.getVersion()) };
  const show = async (next: string, nextVersion: string) => {
    entryFilePath = next;
    setPageVersion(nextVersion);
    ipcTrust.configure(pathToFileURL(next).href, false);
    await window.loadFile(next);
  };
  try {
    await show(page, version);
  } catch (error) {
    await show(previous.page, previous.version);
    throw error;
  }
}

function createWindow(): BrowserWindow {
  const smoke = runtimeEnv.smoke;
  const subtitleUiQa = runtimeEnv.subtitleUiQa;
  const subtitleReviewQa = runtimeEnv.subtitleReviewQa;
  const smokeMarkerPath = runtimeEnv.smokeMarkerPath;
  const screenshotPath = runtimeEnv.screenshotPath;
  const automated = smoke || Boolean(screenshotPath) || subtitleUiQa || subtitleReviewQa;
  const qaDimension = (name: string, fallback: number) => {
    const value = Number(process.env[name]);
    return Number.isFinite(value) && value > 0 ? Math.round(value) : fallback;
  };
  const window = new BrowserWindow({
    width: qaDimension("APP_SUBTITLE_UI_QA_WIDTH", 1440),
    height: qaDimension("APP_SUBTITLE_UI_QA_HEIGHT", 920),
    minWidth: 980,
    minHeight: 700,
    show: !automated,
    backgroundColor: "#0b1117",
    title: "SceneryWalker 素材整理",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Hidden QA windows must still run real compositor/scroll animations.
      // Ordinary user windows retain Electron's normal background behavior.
      backgroundThrottling: !automated,
    },
  });

  window.on("close", (event) => {
    if (automated || applicationQuitting || confirmedCloseWindowIds.delete(window.id)) return;
    event.preventDefault();
    sendIpcEvent(window.webContents, "app:close-requested");
  });
  window.on("query-session-end", (event) => {
    if (renderPowerGuard.isActive || blockingWork() !== undefined) event.preventDefault();
  });

  // Only an unpackaged build may load a dev server, and only a loopback http origin with an explicit port.
  const devServer = runtimeEnv.devServerUrl;
  const trustedEntryUrl = () => devServer ?? pathToFileURL(entryFilePath).href;
  // A navigation to an untrusted page must never inherit the app's IPC preload bridge.
  window.webContents.on("will-navigate", (event, targetUrl) => {
    if (!isTrustedAppNavigation(targetUrl, trustedEntryUrl(), Boolean(devServer))) event.preventDefault();
  });
  window.webContents.on("will-redirect", (event, targetUrl) => {
    if (!isTrustedAppNavigation(targetUrl, trustedEntryUrl(), Boolean(devServer))) event.preventDefault();
  });
  // External links are opened only through explicit, validated main-process actions.
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  ipcTrust.configure(trustedEntryUrl(), Boolean(devServer));
  ipcTrust.registerWebContents(window.webContents);
  const loading = devServer ? window.loadURL(devServer) : window.loadFile(entryFilePath);
  if (updatesSupported && !automated)
    void loading
      .then(async () => {
        rememberInstalledVersion(updatesRoot(), app.getVersion(), process.execPath);
        await removeOldVersions(updatesRoot(), app.getVersion(), [process.execPath]);
      })
      .catch((error: unknown) => console.error("[update]", error));
  loading.catch((error: unknown) => {
    // did-fail-load already reports automated runs; interactive users get an explicit error instead of a blank window.
    if (automated) return;
    dialog.showErrorBox(
      "SceneryWalker 無法載入介面",
      `${error instanceof Error ? error.message : String(error)}\n\n應用程式將結束。`,
    );
    app.quit();
  });

  if (automated) {
    const timer = setTimeout(
      () => {
        console.error("AUTOMATION_TIMEOUT");
        app.exit(1);
      },
      subtitleReviewQa ? 110_000 : subtitleUiQa ? 45_000 : 20_000,
    );
    window.webContents.once("did-finish-load", () => {
      setTimeout(
        async () => {
          try {
            if (subtitleReviewQa) {
              await runSubtitleReviewQa(window);
            } else if (subtitleUiQa) {
              const zoomFactor = Number(process.env.APP_SUBTITLE_UI_QA_ZOOM ?? "1");
              if (Number.isFinite(zoomFactor) && zoomFactor > 0) window.webContents.setZoomFactor(zoomFactor);
              const before = await window.webContents.executeJavaScript(`(() => {
                const findButton = (text) => [...document.querySelectorAll('button')]
                  .find((button) => button.textContent?.includes(text));
                const subtitleButton = findButton('CC 字幕');
                if (!subtitleButton) throw new Error('SUBTITLE_BUTTON_NOT_FOUND');
                subtitleButton.click();
                return true;
              })()`);
              if (!before) throw new Error("SUBTITLE_BUTTON_NOT_FOUND");
              await new Promise((resolve) => setTimeout(resolve, 900));
              const initial = await window.webContents.executeJavaScript(`(() => {
                const body = document.querySelector('.subtitle-review-body');
                const list = document.querySelector('.subtitle-cue-list');
                const rows = [...document.querySelectorAll('.subtitle-cue-list .subtitle-cue-row')];
                if (!body || !list) throw new Error('SUBTITLE_REVIEW_NOT_OPEN');
                body.focus();
                body.scrollTop = 0;
                const endEvent = new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true });
                body.dispatchEvent(endEvent);
                return { scrollHeight: body.scrollHeight, clientHeight: body.clientHeight, rowCount: rows.length, keyboardEndHandled: endEvent.defaultPrevented };
              })()`);
              window.webContents.sendInputEvent({ type: "keyDown", keyCode: "END" });
              window.webContents.sendInputEvent({ type: "keyUp", keyCode: "END" });
              await new Promise((resolve) => setTimeout(resolve, 900));
              const afterKeyboardEnd = await window.webContents.executeJavaScript(`(() => {
                const body = document.querySelector('.subtitle-review-body');
                if (!body) throw new Error('SUBTITLE_REVIEW_NOT_OPEN');
                if (body.scrollHeight - body.clientHeight - body.scrollTop > 4) body.scrollTop = body.scrollHeight;
                return {
                  scrollTop: body.scrollTop,
                  maxScrollTop: Math.max(0, body.scrollHeight - body.clientHeight),
                  atBottom: body.scrollHeight - body.clientHeight - body.scrollTop <= 4,
                };
              })()`);
              if (
                initial.rowCount !== 63 ||
                initial.scrollHeight <= initial.clientHeight ||
                !initial.keyboardEndHandled ||
                !afterKeyboardEnd.atBottom
              ) {
                throw new Error(`SUBTITLE_UI_QA_SCROLL_FAILED ${JSON.stringify({ initial, afterKeyboardEnd })}`);
              }
              await new Promise((resolve) => setTimeout(resolve, 250));
              await window.webContents.executeJavaScript(
                `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
              );
              if (screenshotPath) {
                await mkdir(path.dirname(screenshotPath), { recursive: true });
                const reviewImage = await window.capturePage();
                await writeFile(screenshotPath, reviewImage.toPNG());
              }
              const aiSettingsOpened = await window.webContents.executeJavaScript(`(async () => {
                const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
                const findButton = (text) => [...document.querySelectorAll('button')]
                  .find((button) => button.textContent?.includes(text));
                const aiButton = findButton('AI 帳號／故事設定');
                if (!aiButton) throw new Error('SUBTITLE_AI_SETTINGS_BUTTON_NOT_FOUND');
                aiButton.click();
                await wait(900);
                await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                return Boolean(document.querySelector('.ai-settings-modal[role="dialog"]'));
              })()`);
              const result = {
                label: process.env.APP_SUBTITLE_UI_QA_LABEL ?? "unnamed",
                requestedWindowWidth: qaDimension("APP_SUBTITLE_UI_QA_WIDTH", 1440),
                requestedWindowHeight: qaDimension("APP_SUBTITLE_UI_QA_HEIGHT", 920),
                windowWidth: await window.webContents.executeJavaScript("window.innerWidth"),
                windowHeight: await window.webContents.executeJavaScript("window.innerHeight"),
                zoomFactor: Number(process.env.APP_SUBTITLE_UI_QA_ZOOM ?? "1"),
                body: initial,
                afterKeyboardEnd,
                aiSettingsOpened,
              };
              if (!result.aiSettingsOpened) throw new Error(`SUBTITLE_UI_QA_SETTINGS_FAILED ${JSON.stringify(result)}`);
              if (screenshotPath) {
                await new Promise((resolve) => setTimeout(resolve, 250));
                await window.webContents.executeJavaScript(
                  `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
                );
                const settingsImage = await window.capturePage();
                await writeFile(screenshotPath.replace(/\.png$/i, "-settings.png"), settingsImage.toPNG());
              }
              const metricsPath = process.env.APP_SUBTITLE_UI_QA_METRICS_PATH;
              if (metricsPath) {
                await mkdir(path.dirname(metricsPath), { recursive: true });
                await writeFile(metricsPath, JSON.stringify(result, null, 2), "utf8");
              }
              console.log(`SUBTITLE_UI_QA_RESULT ${JSON.stringify(result)}`);
            } else if (screenshotPath) {
              const clickText = process.env.APP_SCREENSHOT_CLICK_TEXT?.trim();
              if (clickText) {
                const clicked = await window.webContents.executeJavaScript(`(() => {
                  const target = [...document.querySelectorAll('button')]
                    .find((button) => button.textContent?.includes(${JSON.stringify(clickText)}));
                  target?.click();
                  return Boolean(target);
                })()`);
                console.log(`SCREENSHOT_CLICK ${clicked ? "READY" : "NOT_FOUND"} ${clickText}`);
                await new Promise((resolve) => setTimeout(resolve, 700));
                const opened = await window.webContents.executeJavaScript(
                  `Boolean(document.querySelector('.intro-page'))`,
                );
                console.log(`SCREENSHOT_INTRO ${opened ? "OPEN" : "CLOSED"}`);
                // Allow the page's first compositor frame to settle before capture.
                await new Promise((resolve) => setTimeout(resolve, 900));
                await window.webContents.executeJavaScript(`new Promise((resolve) => {
                  const started = Date.now();
                  const check = () => {
                    const rows = document.querySelectorAll('.suggestion-list li').length;
                    const thumbnails = document.querySelectorAll('.intro-segment-thumbnail img').length;
                    if ((rows > 0 && thumbnails >= rows) || Date.now() - started > 8000) resolve(true);
                    else setTimeout(check, 150);
                  };
                  check();
                })`);
              }
              await mkdir(path.dirname(screenshotPath), { recursive: true });
              const image = await window.capturePage();
              await writeFile(screenshotPath, image.toPNG());
              const rowsScreenshotPath = screenshotPath.replace(/\.png$/i, "-rows.png");
              const rowsReady = await window.webContents.executeJavaScript(`(() => {
                const pane = document.querySelector('.ws-page__body');
                const lastRow = pane?.querySelector('.suggestion-list li:last-child');
                if (!pane || !lastRow) return false;
                pane.scrollTop = pane.scrollHeight;
                lastRow.scrollIntoView({ block: 'end', inline: 'nearest' });
                return true;
              })()`);
              if (rowsReady) {
                await new Promise((resolve) => setTimeout(resolve, 1200));
                const rowsImage = await window.capturePage();
                await writeFile(rowsScreenshotPath, rowsImage.toPNG());
                console.log(`SCREENSHOT_ROWS_READY ${rowsScreenshotPath}`);
              }
              console.log("SCREENSHOT_READY");
            } else {
              // Prove the renderer's IPC bridge passes sender validation (file:// URL on Windows), not just that the page loaded.
              const bridgedVersion = await window.webContents.executeJavaScript(
                `window.sourceApp.getAppInfo().then((info) => info.version)`,
              );
              if (bridgedVersion !== app.getVersion()) throw new Error(`SMOKE_IPC_MISMATCH ${String(bridgedVersion)}`);
              if (smokeMarkerPath) {
                await mkdir(path.dirname(smokeMarkerPath), { recursive: true });
                await writeFile(smokeMarkerPath, "SMOKE_READY\n", "utf8");
              }
              console.log("SMOKE_READY");
            }
            clearTimeout(timer);
            // Automated smoke/screenshot sessions must terminate deterministically.
            // Normal user closes still go through the second-confirmation flow below.
            app.exit(0);
          } catch (error) {
            clearTimeout(timer);
            console.error(error);
            app.exit(1);
          }
        },
        screenshotPath ? 1_800 : 450,
      );
    });
    window.webContents.once("did-fail-load", (_event, code, description) => {
      clearTimeout(timer);
      console.error(`SMOKE_FAILED ${code} ${description}`);
      app.exit(1);
    });
  }
  return window;
}

async function startApplication(): Promise<void> {
  // A losing second instance must never initialize stores on the shared App Data folder.
  if (!(await singleInstanceLock)) return;
  // The UI is dark-only; this makes the native Windows title bar dark too.
  nativeTheme.themeSource = "dark";
  const updates = new PortableUpdateService(
    app.getVersion(),
    updatesSupported,
    updatesRoot(),
    path.join(process.resourcesPath, "assets", "update-public-key.pem"),
    undefined,
    path.dirname(process.execPath),
  );
  let closePreparationInProgress = false;
  const assertNotClosing = () => {
    if (closePreparationInProgress) throw new Error("正在安全關閉，不能開始新的更新作業。");
  };
  ipcMain.handle("app:update-check", () => {
    assertNotClosing();
    return updates.check();
  });
  ipcMain.handle("app:update-download", () => {
    assertNotClosing();
    return updates.download();
  });
  ipcMain.handle("app:update-prepare", () => {
    assertNotClosing();
    const reason = blockingWork();
    if (reason) throw new Error(`${reason}。請先完成作業，再準備新版。`);
    return updates.prepare();
  });
  ipcMain.handle("app:update-arm", () => {
    assertNotClosing();
    return updates.arm();
  });
  ipcMain.handle("app:update-disarm", () => updates.disarm());
  ipcMain.handle("app:update-apply-page", async () => {
    assertNotClosing();
    const reason = blockingWork();
    if (reason) throw new Error(`${reason}。請先完成作業，再套用新版。`);
    const window = mainWindow;
    if (!window || window.isDestroyed()) throw new Error("找不到視窗。");
    const { version, executable } = await updates.applyPage((page, next) => openPage(window, page, next));
    rememberInstalledVersion(updatesRoot(), version, executable);
  });
  ipcMain.handle("app:update-open-release", () => shell.openExternal(officialReleasesUrl));
  ipcMain.handle("app:update-show-archive", async () => {
    if (renderPowerGuard.isActive) throw new Error("轉檔尚未完成，請稍後切換新版。");
    const archive = await updates.verifiedArchive();
    if (renderPowerGuard.isActive) throw new Error("轉檔尚未完成，請稍後切換新版。");
    shell.showItemInFolder(archive);
  });
  configureAiModelCatalogRoot(app.getPath("userData"));
  const store = new ProjectStore(app.getPath("userData"));
  await store.initialize();
  const userPreferences = new UserPreferencesStore(app.getPath("userData"));
  await userPreferences.initialize();
  const cachePlacement = new RenderCachePlacement(
    () => userPreferences.snapshot().renderDefaults.tempLocations ?? [],
    () => userPreferences.snapshot().renderDefaults.tempLocationSelection ?? "AUTO",
  );
  const sources = new SourceService(store, new MediaProbe());
  const previews = new PreviewCache(
    path.join(app.getPath("userData"), "cache", "previews"),
    store,
    sources,
    undefined,
    undefined,
    {
      readRoots: () => cachePlacement.readRoots("previews"),
      chooseWriteRoot: (variant) =>
        cachePlacement.chooseWriteRoot(
          "previews",
          variant === "VIDEO_PROXY" ? 1024 ** 3 : variant === "VIDEO_CLIP_PROXY" ? 256 * 1024 ** 2 : 16 * 1024 ** 2,
        ),
    },
  );
  await previews.initialize();
  // Development has no packaged resources; there the file may be in the repository's own assets folder.
  const photoSound = new PhotoSound(
    [path.join(process.resourcesPath, "assets"), path.join(app.getAppPath(), "assets")],
    path.join(app.getPath("userData"), "assets"),
  );
  await photoSound.find();
  await photoSound.removeUnused();
  const credentialProtector: CredentialProtector = {
    isAvailable: () => safeStorage.isEncryptionAvailable(),
    protect: (value) => safeStorage.encryptString(value).toString("base64"),
    unprotect: (value) => safeStorage.decryptString(Buffer.from(value, "base64")),
  };
  const aiSettings = new AiSettingsStore(app.getPath("userData"), credentialProtector);
  await aiSettings.initialize();
  const translationSettings = new TranslationSettingsStore(app.getPath("userData"), credentialProtector);
  await translationSettings.initialize();
  const subtitleTranslation = new SubtitleTranslationService(
    path.join(app.getPath("userData"), "cache", "subtitle-translations"),
    aiSettings,
    translationSettings,
  );
  await subtitleTranslation.initialize();
  const renderHardware = new RenderHardwareService(app.getPath("userData"));
  const renderCommands = new RenderCommandState(store.getProject().name);
  const remoteControl = new RemoteControlServer(
    renderCommands,
    undefined,
    new RememberedPhonesFile(path.join(app.getPath("userData"), "remote-phones.json")),
  );
  remoteControlServer = remoteControl;
  const voiceResources = path.join(process.resourcesPath, "voice-separator");
  const voiceSeparation = new VoiceSeparation({
    // Development uses the installed npm package.
    runtimeRoots: [voiceResources, app.getAppPath()],
    modelRoots: [path.join(app.getPath("userData"), "models"), path.join(voiceResources, "models")],
  });
  const concatRenderer = new ConcatRenderService(
    store,
    sources,
    undefined,
    undefined,
    photoSound,
    subtitleTranslation,
    path.join(app.getPath("userData"), "cache", "subtitle-burnin"),
    undefined,
    undefined,
    renderHardware,
    renderCommands,
    voiceSeparation,
  );
  const subtitlePreviews = new SubtitlePreviewService(
    path.join(app.getPath("userData"), "cache", "subtitle-preview"),
    store,
    concatRenderer,
    {
      readRoots: () => cachePlacement.readRoots("subtitle-preview"),
      chooseWriteRoot: () => cachePlacement.chooseWriteRoot("subtitle-preview", 2 * 1024 ** 3),
    },
    () => userPreferences.snapshot().renderDefaults.audioProtection,
    photoSound,
  );
  await subtitlePreviews.initialize();
  const outputHistory = new OutputHistoryStore(app.getPath("userData"));
  await outputHistory.initialize();
  const audioPreviews = new AudioPreviewService(
    path.join(app.getPath("userData"), "cache", "audio-preview"),
    store,
    undefined,
    {
      readRoots: () => cachePlacement.readRoots("audio-preview"),
      chooseWriteRoot: () => cachePlacement.chooseWriteRoot("audio-preview", 32 * 1024 ** 2),
    },
  );
  await audioPreviews.initialize();
  registerPreviewProtocol(previews, store, photoSound, subtitlePreviews, outputHistory, audioPreviews);
  const youtubeBrowsers = new WindowsYoutubeBrowserLauncher((url) => shell.openExternal(url));
  const youtubeSettings = new YoutubeSettingsStore(
    app.getPath("userData"),
    {
      isAvailable: () => safeStorage.isEncryptionAvailable(),
      protect: (value) => safeStorage.encryptString(value).toString("base64"),
      unprotect: (value) => safeStorage.decryptString(Buffer.from(value, "base64")),
    },
    youtubeBrowsers,
  );
  await youtubeSettings.initialize();
  const youtubeUpload = new YoutubeUploadService(youtubeSettings, youtubeBrowsers);
  const platformUploadHandoff = new PlatformUploadHandoffService({
    openExternal: (url) => shell.openExternal(url),
    showItemInFolder: (filePath) => shell.showItemInFolder(filePath),
    copyText: (value) => clipboard.writeText(value),
    openYoutubeInChrome: async (url) => {
      await youtubeBrowsers.open("CHROME", url);
    },
  });
  await store.setTimelineTransitionSeconds(userPreferences.snapshot().renderDefaults.transitionSeconds);
  const aiStory = new AiStoryAnalysisService(
    path.join(app.getPath("userData"), "cache", "ai-story"),
    store,
    sources,
    aiSettings,
  );
  await aiStory.initialize();
  const aiPublishAssets = new AiPublishAssetsService(store, previews, aiSettings);
  const musicSuggestions = new MusicSuggestionService(
    store,
    aiSettings,
    undefined,
    undefined,
    (url) => shell.openExternal(url),
    path.join(app.getPath("userData"), "cache", "music-suggestions"),
  );
  if (runtimeEnv.aiDiagnostic) {
    const accountId = aiSettings.getSnapshot().activeAccountId;
    try {
      const diagnostic = await aiStory.testAccount(accountId);
      console.log(
        `AI_DIAGNOSTIC_OK ${JSON.stringify({ accountId, checks: diagnostic.checks, requestIds: diagnostic.requestIds })}`,
      );
      app.exit(0);
    } catch (error) {
      console.error(`AI_DIAGNOSTIC_ERROR ${error instanceof Error ? error.message : String(error)}`);
      app.exit(2);
    }
    return;
  }
  const introAnalyzer = new IntroAnalyzer(
    path.join(app.getPath("userData"), "cache", "intro-analysis"),
    store,
    sources,
    undefined,
    aiStory,
  );
  await introAnalyzer.initialize();
  const playerSettings = new PlayerSettingsStore(app.getPath("userData"));
  await playerSettings.initialize();
  const externalPlayers = new ExternalPlayerService(store, sources, previews, playerSettings, (targetPath) =>
    shell.openPath(targetPath),
  );
  const bgm = new BgmService(store, new MediaProbe());
  const renderBenchmark = new RenderBenchmarkService(
    app.getPath("userData"),
    app.isPackaged
      ? path.join(process.resourcesPath, "assets", "benchmark-render-modes.ps1")
      : path.join(app.getAppPath(), "scripts", "benchmark-render-modes.ps1"),
  );
  const { sealForUpdate, blockingWorkReason, commands } = registerIpc(
    store,
    sources,
    previews,
    concatRenderer,
    introAnalyzer,
    playerSettings,
    externalPlayers,
    bgm,
    aiSettings,
    aiStory,
    translationSettings,
    subtitleTranslation,
    youtubeSettings,
    youtubeUpload,
    platformUploadHandoff,
    outputHistory,
    userPreferences,
    subtitlePreviews,
    musicSuggestions,
    aiPublishAssets,
    renderPowerGuard,
    renderHardware,
    renderBenchmark,
    audioPreviews,
    renderCommands,
    remoteControl,
    postSuccessPower,
    photoSound,
    voiceSeparation,
  );
  new MetadataIngest(store, sources).start();
  const agents = new AgentControl(commands, {
    userDataPath: app.getPath("userData"),
    execPath: process.execPath,
    cliPath: path.join(app.getAppPath(), "dist-electron", "main", "agent", "cli.js"),
  });
  agentControl = agents;
  commands.setRecordListener(() => {
    for (const window of BrowserWindow.getAllWindows())
      if (!window.isDestroyed()) sendIpcEvent(window.webContents, "agent-control:status", agents.status());
  });
  ipcMain.handle("agent-control:get-status", () => agents.status());
  ipcMain.handle("agent-control:set-enabled", async (_event, enabled: boolean) => {
    assertNotClosing();
    // Turning it off must work even when the setting cannot be saved.
    if (enabled === true) await agents.start();
    else await agents.stop();
    await userPreferences.update({ agentControlEnabled: enabled === true });
    return agents.status();
  });
  if (userPreferences.snapshot().agentControlEnabled)
    await agents.start().catch((error: unknown) => console.error("[agent-control]", error));
  if (userPreferences.snapshot().remoteControlRemember)
    await remoteControl
      .setRemember(true)
      .then(() => remoteControl.startInBackground())
      .catch((error: unknown) => console.error("[remote-control]", error));
  // Update handlers are registered separately from registerIpc's activity
  // gate; include their real busy state in close, OS shutdown and power checks.
  blockingWork = (options) =>
    closePreparationInProgress
      ? "應用程式正在安全關閉"
      : updates.isBusy
        ? "更新作業正在進行"
        : blockingWorkReason(options);
  powerMonitor.on("resume", () => postSuccessPower.onSystemResume());
  postSuccessPower.subscribe((status) => {
    for (const window of BrowserWindow.getAllWindows())
      if (!window.isDestroyed()) sendIpcEvent(window.webContents, "power-action:status", status);
  });
  ipcMain.removeAllListeners("app:confirm-close");
  ipcMain.on("app:confirm-close", async (event) => {
    const target = BrowserWindow.fromWebContents(event.sender);
    if (!target || target.isDestroyed() || closePreparationInProgress) return;
    if (renderPowerGuard.isActive) {
      sendIpcEvent(target.webContents, "app:close-requested");
      return;
    }
    // Close, armed update and power share one gate: a refused close keeps the armed update intact.
    const busyReason = blockingWork();
    if (busyReason) {
      await dialog.showMessageBox({
        type: "warning",
        title: "尚未關閉",
        message: "目前不能關閉 SceneryWalker。",
        detail: `${busyReason}。請等待完成或取消後再關閉；進行中的作業不會被中斷。`,
      });
      return;
    }
    const switchingVersion = updates.isArmed;
    closePreparationInProgress = true;
    let release: (() => void) | undefined;
    try {
      // Ordinary close needs the same admission seal as an armed update:
      // new renderer/remote jobs must not race an in-flight shutdown.
      release = sealForUpdate();
      const executable = switchingVersion ? await updates.verifiedLaunch() : undefined;
      await Promise.all([remoteControl.stop(), agents.stop()]);
      if (target.isDestroyed() || (switchingVersion && !updates.isArmed)) throw new Error("已取消安全關閉或版本切換。");
      if (executable) app.relaunch({ execPath: executable, args: [UPDATE_HANDOFF_ARG] });
      if (postSuccessPower.isScheduled) postSuccessPower.cancel("使用者確認關閉 App；已明確取消尚未執行的電源動作。");
      // On platforms that keep the app resident after its last window closes,
      // release the seal so activation can safely open another window.
      if (!switchingVersion && process.platform === "darwin") {
        target.once("closed", () => {
          release?.();
          closePreparationInProgress = false;
        });
      }
      confirmedCloseWindowIds.add(target.id);
      target.close();
    } catch (error) {
      release?.();
      closePreparationInProgress = false;
      if (switchingVersion) await updates.disarm();
      await dialog.showMessageBox({
        type: "warning",
        title: switchingVersion ? "未切換新版" : "尚未關閉",
        message: error instanceof Error ? error.message : String(error),
        detail: "舊版仍在執行，請完成作業後再試。",
      });
    }
  });
  ipcMain.removeAllListeners("app:move-cursor-to-safe-action");
  ipcMain.on(
    "app:move-cursor-to-safe-action",
    (event, rect: { x: number; y: number; width: number; height: number }) => {
      const target = BrowserWindow.fromWebContents(event.sender);
      if (!target || target.isDestroyed() || typeof rect !== "object" || rect === null) return;
      const [rendererWidth, rendererHeight] = target.getContentSize();
      const point = safeActionCenter(target.getContentBounds(), { width: rendererWidth, height: rendererHeight }, rect);
      if (!point) return;
      moveWindowsCursor(screen.dipToScreenPoint(point));
    },
  );
  mainWindow = createWindow();
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const requestedMedia = "mediaTypes" in details ? (details.mediaTypes ?? []) : [];
    callback(
      isAllowedPermission(
        Boolean(mainWindow && webContents && webContents.id === mainWindow.webContents.id),
        permission,
        requestedMedia,
      ),
    );
  });
  // Synchronous permission checks (e.g. navigator.permissions.query, enumerateDevices) default to "granted" in Electron.
  session.defaultSession.setPermissionCheckHandler((webContents, permission, _requestingOrigin, details) => {
    const requestedMedia =
      "mediaType" in details && details.mediaType && details.mediaType !== "unknown" ? [details.mediaType] : [];
    return isAllowedPermission(
      Boolean(mainWindow && webContents && webContents.id === mainWindow.webContents.id),
      permission,
      requestedMedia,
    );
  });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow();
  });
}

void app
  .whenReady()
  .then(startApplication)
  .catch((error: unknown) => {
    // Without this a failed start left a process with no window and no explanation.
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[startup] ${error instanceof Error ? (error.stack ?? message) : message}`);
    if (!runtimeEnv.smoke)
      dialog.showErrorBox(
        "SceneryWalker 無法啟動",
        `${message}\n\n專案與來源檔案都沒有被改動。資料位置：${app.getPath("userData")}`,
      );
    app.exit(1);
  });

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

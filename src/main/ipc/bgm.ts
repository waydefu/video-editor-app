import { stat } from "node:fs/promises";
import path from "node:path";
import { app, BrowserWindow, clipboard, dialog, shell as electronShell } from "electron";
import type { BgmImportResult, BgmTrack, MusicSuggestionRequest } from "../../shared/domain";
import type { BgmService } from "../services/bgm-service";
import type { ExternalPlayerService } from "../services/external-player";
import type { MusicSuggestionService } from "../services/music-suggestion";
import type { ProjectStore } from "../services/project-store";
import type { UserPreferencesStore } from "../services/user-preferences";
import type { BackgroundJobRegistry } from "./background-jobs";
import type { ProjectAdmission } from "./project-admission";
import type { TypedIpcMain } from "./typed";

export interface BgmIpcDeps {
  ipcMain: TypedIpcMain;
  store: ProjectStore;
  admission: ProjectAdmission;
  backgroundJobs: BackgroundJobRegistry;
  userPreferences: UserPreferencesStore;
  bgm: BgmService;
  externalPlayers: ExternalPlayerService;
  musicSuggestions: MusicSuggestionService;
}

export interface BgmIpcStatus {
  importFiles: (paths: string[]) => Promise<BgmImportResult>;
  hasActiveMusicSuggestion: () => boolean;
}

/** Background-music library, track editing/playback helpers and AI music suggestions. */
export function registerBgmIpc(deps: BgmIpcDeps): BgmIpcStatus {
  const { ipcMain, store, admission, backgroundJobs, userPreferences, bgm, externalPlayers, musicSuggestions } = deps;
  const { runProjectScopedJob } = admission;
  const { begin: beginBackgroundJob, finish: finishBackgroundJob } = backgroundJobs;

  let musicSuggestionController: AbortController | undefined;
  ipcMain.handle("bgm:choose-files", async (event) => {
    const context = store.getProjectContext();
    const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const options: Electron.OpenDialogOptions = {
      title: "選擇 MP3 配樂",
      defaultPath: userPreferences.getLastDirectory("BGM", app.getPath("music")),
      properties: ["openFile", "multiSelections"],
      filters: [{ name: "MP3 音樂", extensions: ["mp3"] }],
    };
    const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths.length)
      return { cancelled: true, addedCount: 0, errors: [], project: store.getProject() };
    await userPreferences.rememberDirectory("BGM", result.filePaths[0]);
    return runProjectScopedJob(context, () => bgm.importSelected(result.filePaths, undefined, context));
  });
  ipcMain.handle("bgm:add-youtube-references", (_event, urls: string[]) => {
    const context = store.getProjectContext();
    return runProjectScopedJob(context, () => bgm.addYoutubeReferences(Array.isArray(urls) ? urls : [], context));
  });
  ipcMain.handle("bgm:resolve-reference", async (event, trackId: string, rightsConfirmed: boolean) => {
    if (!rightsConfirmed) throw new Error("請先確認音檔使用權，再指定本機 MP3。");
    const context = store.getProjectContext();
    const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const options: Electron.OpenDialogOptions = {
      title: "選擇自有或已授權的 MP3",
      defaultPath: userPreferences.getLastDirectory("BGM", app.getPath("music")),
      properties: ["openFile"],
      filters: [{ name: "MP3 音樂", extensions: ["mp3"] }],
    };
    const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths[0]) return null;
    await userPreferences.rememberDirectory("BGM", result.filePaths[0]);
    return runProjectScopedJob(context, () =>
      bgm.resolveReference(trackId, result.filePaths[0], rightsConfirmed, undefined, context),
    );
  });
  ipcMain.handleProject("bgm:sequence", () => store.sequenceBgmTracks());
  ipcMain.handleProject("project:set-source-audio-volume", (_event, volumePercent: number) =>
    store.setSourceAudioVolume(volumePercent),
  );
  ipcMain.handleProject("bgm:update", (_event, track: BgmTrack) => store.updateBgmTrack(track));
  ipcMain.handleProject("bgm:remove", (_event, trackId: string) => store.removeBgmTrack(trackId));
  ipcMain.handleProject("bgm:move", (_event, trackId: string, toIndex: number) => store.moveBgmTrack(trackId, toIndex));
  const getReadyBgmTrack = async (trackId: string) => {
    if (typeof trackId !== "string" || !trackId) throw new Error("配樂 ID 無效。");
    const track = store.getProject().bgmTracks.find((item) => item.id === trackId);
    if (!track) throw new Error("找不到這筆配樂。");
    if (track.resolutionStatus === "NEEDS_LOCAL_FILE" || !track.sourcePath || !path.isAbsolute(track.sourcePath))
      throw new Error("這筆配樂尚未指定可用的本機 MP3。");
    const file = await stat(track.sourcePath).catch(() => undefined);
    if (!file?.isFile()) throw new Error("配樂已移動、刪除或離線，請重新指定本機 MP3。");
    return track;
  };
  ipcMain.handle("bgm:play", async (_event, trackId: string) => {
    const track = await getReadyBgmTrack(trackId);
    const result = await externalPlayers.openFile(track.sourcePath);
    if (result.status === "USE_INTERNAL") throw new Error(result.message ?? "無法啟動外部播放器。");
    return result;
  });
  ipcMain.handle("bgm:reveal", async (_event, trackId: string) => {
    const track = await getReadyBgmTrack(trackId);
    electronShell.showItemInFolder(track.sourcePath);
  });
  ipcMain.handle("bgm:copy-path", async (_event, trackId: string) => {
    const track = await getReadyBgmTrack(trackId);
    clipboard.writeText(track.sourcePath);
  });
  ipcMain.handle("bgm:open-youtube-audio-library", async () => {
    await electronShell.openExternal("https://www.youtube.com/audiolibrary");
  });
  ipcMain.handleProject("bgm:ai-suggest", async (event, request: MusicSuggestionRequest) => {
    if (musicSuggestionController) throw new Error("AI 配樂建議正在產生中。");
    const controller = new AbortController();
    musicSuggestionController = controller;
    const backgroundJobId = beginBackgroundJob("MUSIC_SUGGESTIONS", "AI 配樂建議搜尋");
    const cancelIfRendererCloses = () => controller.abort();
    event.sender.once("destroyed", cancelIfRendererCloses);
    try {
      const result = await musicSuggestions.generate(request, controller.signal);
      await store.setMusicSuggestionResult(result);
      finishBackgroundJob(backgroundJobId, "COMPLETED", { detail: `已保存 ${result.suggestions.length} 筆建議` });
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
      if (musicSuggestionController === controller) musicSuggestionController = undefined;
    }
  });
  ipcMain.handle("bgm:ai-suggest-cancel", () => musicSuggestionController?.abort());
  ipcMain.handle("bgm:open-suggestion", (_event, url: string) => musicSuggestions.open(url));
  return {
    hasActiveMusicSuggestion: () => Boolean(musicSuggestionController),
    importFiles: (paths) => {
      const context = store.getProjectContext();
      return runProjectScopedJob(context, () => bgm.importSelected(paths, undefined, context));
    },
  };
}

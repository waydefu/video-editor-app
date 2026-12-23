import { getPageVersion } from "../services/installed-version";
import { app, BrowserWindow, dialog } from "electron";
import type {
  ExternalMediaTarget,
  ExternalPlayerId,
  ExternalPlayerSettingsUpdate,
  UserPreferencesUpdate,
} from "../../shared/domain";
import type { ExternalPlayerService } from "../services/external-player";
import type { PlayerSettingsStore } from "../services/player-settings";
import type { ProjectStore } from "../services/project-store";
import type { PostSuccessPowerScheduler } from "../services/post-success-power";
import { sanitizePostSuccessPowerPreference, type UserPreferencesStore } from "../services/user-preferences";
import type { RemoteControlServer } from "../services/remote-control-server";
import { validateRenderTemporaryFolder } from "../services/render-disk-space";
import type { BackgroundJobRegistry } from "./background-jobs";
import type { ProjectAdmission } from "./project-admission";
import type { VoiceSeparation } from "../services/voice-separation";
import type { TypedIpcMain } from "./typed";

export interface AppSettingsIpcDeps {
  ipcMain: TypedIpcMain;
  store: ProjectStore;
  admission: ProjectAdmission;
  backgroundJobs: BackgroundJobRegistry;
  userPreferences: UserPreferencesStore;
  postSuccessPower: PostSuccessPowerScheduler;
  remoteControl: RemoteControlServer;
  playerSettings: PlayerSettingsStore;
  externalPlayers: ExternalPlayerService;
  voiceSeparation: VoiceSeparation;
}

/** App info, power action, remote control, user preferences, background-job list and external player settings. */
export function registerAppSettingsIpc(deps: AppSettingsIpcDeps): void {
  const {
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
  } = deps;
  const { runProjectScopedJob } = admission;

  ipcMain.handle("app:get-info", () => ({ version: getPageVersion(app.getVersion()), productName: app.getName() }));
  ipcMain.handle("power-action:get-status", () => postSuccessPower.status());
  ipcMain.handle("power-action:cancel", () => postSuccessPower.cancel());
  ipcMain.handle("power-action:dismiss", () => postSuccessPower.dismiss());
  ipcMain.handle("voice-model:get-status", () => voiceSeparation.status());
  ipcMain.handle("voice-model:install", () => voiceSeparation.install());
  ipcMain.handle("remote-control:get-status", () => remoteControl.status());
  ipcMain.handle("remote-control:enable", () => remoteControl.start());
  ipcMain.handle("remote-control:set-remember", async (_event, remember) => {
    const status = await remoteControl.setRemember(remember);
    await userPreferences.update({ remoteControlRemember: remember });
    return status;
  });
  ipcMain.handle("remote-control:disable", async () => {
    // Stopping by hand also forgets the phones; it must work even when the setting cannot be saved.
    await remoteControl.stop();
    const status = await remoteControl.setRemember(false);
    await userPreferences.update({ remoteControlRemember: false });
    return status;
  });
  ipcMain.handle("remote-control:rotate-pairing", () => remoteControl.rotatePairing());
  ipcMain.handle("preferences:get", () => userPreferences.snapshot());
  ipcMain.handle("background:get-jobs", () => backgroundJobs.snapshot());
  ipcMain.handle("preferences:update", async (_event, update: UserPreferencesUpdate) => {
    // Render temp paths are created and written to; reject UNC/device paths and unwritable folders up front.
    const requestedTempFolders = [
      update?.renderDefaults?.renderTemporaryFolder,
      ...(update?.renderDefaults?.tempLocations ?? []).map((item) => item?.path),
    ].filter((value) => value !== undefined);
    for (const folder of requestedTempFolders) await validateRenderTemporaryFolder(folder as string);
    const requestedPower = update?.renderDefaults?.postSuccessPower;
    if (requestedPower !== undefined) {
      const scheduled = postSuccessPower.status();
      const preference = sanitizePostSuccessPowerPreference(requestedPower);
      // Cancelling a pending action is a safety decision, not a disk-write commit.
      // A full/slow settings disk must never leave an unwanted countdown armed.
      if (
        scheduled.state === "SCHEDULED" &&
        (!preference.enabled || preference.action !== scheduled.action || preference.trigger !== scheduled.trigger)
      )
        postSuccessPower.cancel("電源動作設定已變更；已安全取消先前排定的電源動作。");
    }
    const persist = () => userPreferences.update(update);
    if (update?.renderDefaults?.transitionSeconds !== undefined) {
      const transition = update.renderDefaults.transitionSeconds;
      return runProjectScopedJob(store.getProjectContext(), async () => {
        await store.setTimelineTransitionSeconds(transition);
        return persist();
      });
    }
    return persist();
  });
  ipcMain.handle("external-player:get-settings", () => playerSettings.snapshotWithCurrentAvailability());
  ipcMain.handle("external-player:update-settings", (_event, update: ExternalPlayerSettingsUpdate) =>
    playerSettings.update(update),
  );
  ipcMain.handle("external-player:choose-custom", async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const options: Electron.OpenDialogOptions = {
      title: "選擇外部播放器執行檔",
      defaultPath: userPreferences.getLastDirectory("CUSTOM_PLAYER", process.env.ProgramFiles || app.getPath("home")),
      properties: ["openFile"],
      filters: [{ name: "Windows 應用程式", extensions: ["exe"] }],
    };
    const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths[0]) return null;
    await userPreferences.rememberDirectory("CUSTOM_PLAYER", result.filePaths[0]);
    return playerSettings.addCustomPlayer(result.filePaths[0]);
  });
  ipcMain.handle("external-player:remove-custom", (_event, playerId: ExternalPlayerId) =>
    playerSettings.removeCustomPlayer(playerId),
  );
  ipcMain.handle("external-player:open", (_event, assetId: string, target: ExternalMediaTarget) =>
    externalPlayers.open(assetId, target),
  );
}

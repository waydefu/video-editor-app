import type { ProjectManifest } from "../../shared/domain";
import { UpdateCenter } from "../components/UpdateCenter";
import type { LeaveAction, SaveState } from "./types";

interface FileMenuProps {
  project: ProjectManifest;
  projectFilePath?: string;
  projectFileBusy: boolean;
  open: boolean;
  onToggle(): void;
  onRequestLeave(action: LeaveAction): void;
  onSave(saveAs: boolean): Promise<boolean>;
}

export function FileMenu({
  project,
  projectFilePath,
  projectFileBusy,
  open,
  onToggle,
  onRequestLeave,
  onSave,
}: FileMenuProps) {
  return (
    <div className="file-menu">
      <button
        className="file-menu-button"
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={projectFileBusy}
        onClick={onToggle}
      >
        檔案 ▾
      </button>
      {open && (
        <div className="file-menu-popover" role="menu">
          <div className="file-menu-project">
            <strong>{project.name}</strong>
            <small title={projectFilePath}>{projectFilePath ?? "尚未另存為專案檔"}</small>
          </div>
          <button role="menuitem" type="button" onClick={() => onRequestLeave("NEW")}>
            新增專案
          </button>
          <button role="menuitem" type="button" disabled={!projectFilePath} onClick={() => void onSave(false)}>
            儲存專案
          </button>
          <button role="menuitem" type="button" onClick={() => void onSave(true)}>
            另存專案…
          </button>
          <button role="menuitem" type="button" onClick={() => onRequestLeave("OPEN")}>
            開啟舊專案…
          </button>
        </div>
      )}
    </div>
  );
}

interface HistoryControlsProps {
  canUndo: boolean;
  canRedo: boolean;
  busy: boolean;
  onRun(direction: "UNDO" | "REDO"): void;
}

export function HistoryControls({ canUndo, canRedo, busy, onRun }: HistoryControlsProps) {
  return (
    <div className="history-controls" aria-label="復原與重做">
      <button type="button" disabled={busy || !canUndo} title="復原上一步（Ctrl+Z）" onClick={() => onRun("UNDO")}>
        ↶ 復原
      </button>
      <button type="button" disabled={busy || !canRedo} title="重做下一步（Ctrl+Y）" onClick={() => onRun("REDO")}>
        ↷ 重做
      </button>
    </div>
  );
}

export function SaveStateIndicator({ saveState, savedAt }: { saveState: SaveState; savedAt?: string }) {
  return (
    <span className={`save-state save-state-${saveState}`} role="status">
      {saveState === "SAVING"
        ? "保存中…"
        : saveState === "ERROR"
          ? "保存失敗"
          : `已保存${savedAt ? ` ${new Date(savedAt).toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit" })}` : ""}`}
    </span>
  );
}

export interface TopBarProps {
  fileMenu: FileMenuProps;
  history: HistoryControlsProps;
  appVersion?: string;
  uiZoom: number;
  saveState: SaveState;
  savedAt?: string;
  onOpenDisplaySettings(): void;
  onOpenAiSettings(): void;
  onOpenYoutubeSettings(): void;
  onOpenOutputHistory(): void;
  onOpenPlayerSettings(): void;
  onOpenRemoteControl(): void;
}

export function TopBar({
  fileMenu,
  history,
  appVersion,
  uiZoom,
  saveState,
  savedAt,
  onOpenDisplaySettings,
  onOpenAiSettings,
  onOpenYoutubeSettings,
  onOpenOutputHistory,
  onOpenPlayerSettings,
  onOpenRemoteControl,
}: TopBarProps) {
  return (
    <header className="topbar">
      <div className="topbar-left">
        <div className="brand-lockup">
          <span className="brand-mark">SW</span>
          <div>
            <strong>SceneryWalker</strong>
            <small>素材整理與預覽</small>
          </div>
        </div>
        <FileMenu {...fileMenu} />
      </div>
      <div className="topbar-actions">
        <HistoryControls {...history} />
        <UpdateCenter version={appVersion} />
        <button
          className="settings-button display-settings-button"
          type="button"
          aria-label="Aa 設定"
          title="介面文字與縮放設定"
          onClick={onOpenDisplaySettings}
        >
          Aa 設定 · {uiZoom}%
        </button>
        <button className="settings-button ai-settings-button" type="button" onClick={onOpenAiSettings}>
          ✦ AI 帳號／故事
        </button>
        <button className="settings-button youtube-settings-button" type="button" onClick={onOpenYoutubeSettings}>
          平台上傳設定
        </button>
        <button className="settings-button output-history-button" type="button" onClick={onOpenOutputHistory}>
          ▣ 預覽檔案庫
        </button>
        <button className="settings-button" type="button" onClick={onOpenPlayerSettings}>
          ⚙ 播放設定
        </button>
        <button className="settings-button remote-control-button" type="button" onClick={onOpenRemoteControl}>
          ◉ iPhone 遠端
        </button>
        <div className="protection-pill">
          <span>●</span>
          <div>
            <strong>來源唯讀保護已開啟</strong>
            <small>移除清單 ≠ 刪除檔案</small>
          </div>
        </div>
        <SaveStateIndicator saveState={saveState} savedAt={savedAt} />
      </div>
    </header>
  );
}

import {
  Check,
  CircleAlert,
  Clapperboard,
  FilePlus,
  FolderOpen,
  History,
  Library,
  LoaderCircle,
  Monitor,
  Play,
  Redo2,
  Save,
  SaveAll,
  Settings,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Undo2,
  Upload,
  RefreshCw,
} from "lucide-react";
import { useEffect, useState } from "react";
import type { ProjectManifest } from "../../shared/domain";
import { UpdateCenter } from "../components/UpdateCenter";
import { activeModal } from "../modal-focus";
import { MenuButton, type MenuEntry } from "../ui/MenuButton";
import type { LeaveAction, MainWorkspace, SaveState } from "./types";
import { WorkspaceNav } from "./WorkspaceNav";

const ICON = { size: 16, strokeWidth: 1.5, "aria-hidden": true } as const;

interface FileMenuProps {
  project: ProjectManifest;
  projectFilePath?: string;
  projectFileBusy: boolean;
  open: boolean;
  onToggle(): void;
  onRequestLeave(action: LeaveAction): void;
  onSave(saveAs: boolean): Promise<boolean>;
}

function FileMenu({
  project,
  projectFilePath,
  projectFileBusy,
  open,
  onToggle,
  onRequestLeave,
  onSave,
}: FileMenuProps) {
  // Ctrl+S saves to the current project file (same as 檔案 > 儲存專案); it never opens a dialog.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.altKey || event.shiftKey || event.metaKey || event.key.toLowerCase() !== "s") return;
      if (activeModal()) return;
      event.preventDefault();
      if (projectFilePath && !projectFileBusy) void onSave(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [projectFilePath, projectFileBusy, onSave]);

  const items: MenuEntry[] = [
    {
      kind: "header",
      id: "project",
      content: (
        <>
          <strong>{project.name}</strong>
          <small title={projectFilePath}>{projectFilePath ?? "尚未另存為專案檔"}</small>
        </>
      ),
    },
    { id: "new", label: "新增專案", icon: <FilePlus {...ICON} />, onSelect: () => onRequestLeave("NEW") },
    {
      id: "save",
      label: "儲存專案",
      icon: <Save {...ICON} />,
      shortcut: "Ctrl+S",
      disabled: !projectFilePath,
      onSelect: () => void onSave(false),
    },
    { id: "save-as", label: "另存專案…", icon: <SaveAll {...ICON} />, onSelect: () => void onSave(true) },
    { id: "open", label: "開啟舊專案…", icon: <FolderOpen {...ICON} />, onSelect: () => onRequestLeave("OPEN") },
    {
      id: "open-backup",
      label: "從自動備份開啟…",
      icon: <History {...ICON} />,
      onSelect: () => onRequestLeave("OPEN_BACKUP"),
    },
  ];

  return (
    <MenuButton
      label="檔案"
      items={items}
      disabled={projectFileBusy}
      open={open}
      onOpenChange={(next) => {
        if (next !== open) onToggle();
      }}
      triggerClassName="btn btn--secondary btn--md topbar-file-button"
    />
  );
}

interface HistoryControlsProps {
  canUndo: boolean;
  canRedo: boolean;
  busy: boolean;
  onRun(direction: "UNDO" | "REDO"): void;
}

function HistoryControls({ canUndo, canRedo, busy, onRun }: HistoryControlsProps) {
  return (
    <div className="history-controls" role="group" aria-label="復原與重做">
      <button
        type="button"
        className="btn btn--quiet btn--md"
        aria-label="復原"
        disabled={busy || !canUndo}
        title="復原上一步（Ctrl+Z）"
        aria-keyshortcuts="Control+Z"
        onClick={() => onRun("UNDO")}
      >
        <Undo2 size={16} strokeWidth={1.5} aria-hidden="true" />
        <span className="collapse-label">復原</span>
      </button>
      <button
        type="button"
        className="btn btn--quiet btn--md"
        aria-label="重做"
        disabled={busy || !canRedo}
        title="重做下一步（Ctrl+Y）"
        aria-keyshortcuts="Control+Y"
        onClick={() => onRun("REDO")}
      >
        <Redo2 size={16} strokeWidth={1.5} aria-hidden="true" />
        <span className="collapse-label">重做</span>
      </button>
    </div>
  );
}

function SaveStateIndicator({ saveState, savedAt }: { saveState: SaveState; savedAt?: string }) {
  const text =
    saveState === "SAVING"
      ? "保存中…"
      : saveState === "ERROR"
        ? "保存失敗"
        : `已保存${savedAt ? ` ${new Date(savedAt).toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit" })}` : ""}`;
  return (
    <span className={`save-state save-state-${saveState}`} role="status" title={text}>
      {saveState === "SAVING" ? (
        <LoaderCircle {...ICON} className="spin" />
      ) : saveState === "ERROR" ? (
        <CircleAlert {...ICON} />
      ) : (
        <Check {...ICON} />
      )}
      <span className="collapse-label">{text}</span>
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
  /** Workspace whose view is currently open; undefined when none (no step is highlighted). */
  activeWorkspace?: MainWorkspace;
  hasMainClips: boolean;
  /** A film is being made right now; percent once it is known. */
  output?: { percent?: number };
  onOpenWorkspace(workspace: MainWorkspace): void;
  onOpenConcatRender(): void;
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
  activeWorkspace,
  hasMainClips,
  output,
  onOpenWorkspace,
  onOpenConcatRender,
  onOpenDisplaySettings,
  onOpenAiSettings,
  onOpenYoutubeSettings,
  onOpenOutputHistory,
  onOpenPlayerSettings,
  onOpenRemoteControl,
}: TopBarProps) {
  const [updateOpen, setUpdateOpen] = useState(false);
  const [updateAvailable, setUpdateAvailable] = useState(false);

  const settingsItems: MenuEntry[] = [
    { id: "display", label: "顯示", icon: <Monitor {...ICON} />, hint: `${uiZoom}%`, onSelect: onOpenDisplaySettings },
    { id: "ai", label: "AI 帳號與故事", icon: <Sparkles {...ICON} />, onSelect: onOpenAiSettings },
    { id: "player", label: "播放設定", icon: <Play {...ICON} />, onSelect: onOpenPlayerSettings },
    { id: "platform", label: "平台上傳設定", icon: <Upload {...ICON} />, onSelect: onOpenYoutubeSettings },
    { id: "remote", label: "遠端控制", icon: <Smartphone {...ICON} />, onSelect: onOpenRemoteControl },
    { id: "sep-library", kind: "separator" },
    { id: "library", label: "預覽檔案庫", icon: <Library {...ICON} />, onSelect: onOpenOutputHistory },
    {
      id: "version",
      label: "版本與更新",
      icon: <RefreshCw {...ICON} />,
      hint: `v${appVersion ?? "…"}${updateAvailable ? " · 有新版" : ""}`,
      onSelect: () => setUpdateOpen(true),
    },
  ];

  return (
    <header className="topbar">
      <div className="topbar-left">
        <div className="brand-lockup">
          <span className="brand-mark" aria-hidden="true">
            SW
          </span>
          <strong className="brand-name collapse-label">SceneryWalker</strong>
        </div>
        <span className="topbar-project" title={fileMenu.projectFilePath ?? "尚未另存為專案檔"}>
          {fileMenu.project.name}
        </span>
        <FileMenu {...fileMenu} />
      </div>
      <WorkspaceNav project={fileMenu.project} active={activeWorkspace} onOpen={onOpenWorkspace} />
      <div className="topbar-actions">
        <HistoryControls {...history} />
        <span className="protection-chip" title="來源檔案以唯讀方式使用；從清單移除不會刪除原始檔案">
          <ShieldCheck {...ICON} />
          <span className="collapse-label collapse-label--wide">來源唯讀保護已開啟</span>
        </span>
        <SaveStateIndicator saveState={saveState} savedAt={savedAt} />
        <MenuButton
          label="設定"
          iconOnly
          icon={<Settings size={16} strokeWidth={1.5} aria-hidden="true" />}
          items={settingsItems}
          align="end"
          triggerClassName={`btn btn--quiet btn--icon btn--md${updateAvailable ? " has-badge" : ""}`}
        />
        <UpdateCenter
          version={appVersion}
          hideTrigger
          open={updateOpen}
          onOpenChange={setUpdateOpen}
          onAvailableChange={setUpdateAvailable}
        />
        <button
          type="button"
          className="btn btn--primary btn--md topbar-output"
          disabled={!hasMainClips}
          title={hasMainClips ? "把整支影片做成檔案" : "正片沒有可供輸出的保留影片片段"}
          onClick={onOpenConcatRender}
        >
          <Clapperboard {...ICON} />
          <span>
            {output ? `輸出中${output.percent === undefined ? "…" : ` ${Math.round(output.percent)}%`}` : "輸出影片"}
          </span>
        </button>
      </div>
    </header>
  );
}

import type { MainWorkspace } from "./types";

export const WORKSPACE_TABS: ReadonlyArray<{ id: MainWorkspace; label: string }> = [
  { id: "SOURCES", label: "01 素材與順序" },
  { id: "INTRO", label: "02 片頭" },
  { id: "BGM", label: "03 配樂" },
  { id: "SUBTITLES", label: "04 字幕" },
  { id: "WATERMARK", label: "05 浮水印" },
  { id: "OUTPUTS", label: "06 預覽輸出／成品庫" },
  { id: "PUBLISH", label: "07 發布設定" },
  { id: "AI_PUBLISH", label: "08 AI 發布素材" },
];

interface WorkspaceNavProps {
  active: MainWorkspace;
  onOpen(workspace: MainWorkspace): void;
}

export function WorkspaceNav({ active, onOpen }: WorkspaceNavProps) {
  return (
    <nav className="workspace-nav" aria-label="主要工作區">
      {WORKSPACE_TABS.map((tab) => (
        <button key={tab.id} className={active === tab.id ? "active" : ""} onClick={() => onOpen(tab.id)}>
          {tab.label}
        </button>
      ))}
    </nav>
  );
}

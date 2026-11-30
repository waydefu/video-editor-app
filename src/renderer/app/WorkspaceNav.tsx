import type { MainWorkspace } from "./types";

export const WORKSPACE_TABS: ReadonlyArray<{ id: MainWorkspace; step: string; label: string; short: string }> = [
  { id: "SOURCES", step: "01", label: "01 素材與順序", short: "素材" },
  { id: "INTRO", step: "02", label: "02 片頭", short: "片頭" },
  { id: "BGM", step: "03", label: "03 配樂", short: "配樂" },
  { id: "SUBTITLES", step: "04", label: "04 字幕", short: "字幕" },
  { id: "WATERMARK", step: "05", label: "05 浮水印", short: "浮水印" },
  { id: "OUTPUTS", step: "06", label: "06 預覽輸出／成品庫", short: "成品庫" },
  { id: "PUBLISH", step: "07", label: "07 發布設定", short: "發布" },
  { id: "AI_PUBLISH", step: "08", label: "08 AI 發布素材", short: "AI 素材" },
];

interface WorkspaceNavProps {
  /** The workspace whose view is open right now; undefined when none is (no step is marked). */
  active?: MainWorkspace;
  onOpen(workspace: MainWorkspace): void;
}

/**
 * Workflow step bar (01-08). The open step carries aria-current="page" plus a
 * heavier weight and underline, so the state never depends on color alone.
 * Below 1280px only the step numbers show; the full name stays in the
 * accessible name and the tooltip.
 */
export function WorkspaceNav({ active, onOpen }: WorkspaceNavProps) {
  return (
    <nav className="workspace-nav" aria-label="主要工作區">
      <ol>
        {WORKSPACE_TABS.map((tab) => (
          <li key={tab.id}>
            <button
              type="button"
              className={active === tab.id ? "workspace-step is-active" : "workspace-step"}
              aria-current={active === tab.id ? "page" : undefined}
              aria-label={tab.label}
              title={tab.label}
              onClick={() => onOpen(tab.id)}
            >
              <span className="workspace-step-num" aria-hidden="true">
                {tab.step}
              </span>
              <span className="workspace-step-label" aria-hidden="true">
                {tab.short}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}

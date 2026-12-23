import { Captions, Clapperboard, Music, PackageCheck, Scissors, type LucideIcon } from "lucide-react";
import type { ProjectManifest } from "../../shared/domain";
import type { MainWorkspace } from "./types";

interface WorkspaceTab {
  label: string;
  icon: LucideIcon;
  /** The first page opens with the tab; more than one are switched below the top bar. */
  pages: ReadonlyArray<{ id: MainWorkspace; label: string }>;
  /** This part of the film has something in it already. */
  done?(project: ProjectManifest): boolean;
}

const WORKSPACE_TABS: readonly WorkspaceTab[] = [
  {
    label: "剪輯",
    icon: Scissors,
    pages: [{ id: "SOURCES", label: "剪輯" }],
    done: (project) => project.timelineOrder.length > 0,
  },
  {
    label: "配樂",
    icon: Music,
    pages: [{ id: "BGM", label: "配樂" }],
    done: (project) => project.bgmTracks.length > 0,
  },
  {
    label: "字幕",
    icon: Captions,
    pages: [{ id: "SUBTITLES", label: "字幕" }],
    done: (project) => project.subtitleCues.some((cue) => cue.reviewStatus === "CONFIRMED"),
  },
  {
    label: "片頭",
    icon: Clapperboard,
    pages: [
      { id: "INTRO", label: "精彩片頭" },
      { id: "WATERMARK", label: "浮水印" },
    ],
    done: (project) => project.introSegments.length > 0,
  },
  {
    label: "成品",
    icon: PackageCheck,
    pages: [
      { id: "OUTPUTS", label: "成品庫" },
      { id: "PUBLISH", label: "發布設定" },
      { id: "AI_PUBLISH", label: "AI 發布素材" },
    ],
  },
];

const tabOf = (id: MainWorkspace | undefined) => WORKSPACE_TABS.find((tab) => tab.pages.some((page) => page.id === id));

interface WorkspaceNavProps {
  project: ProjectManifest;
  /** The page that is open right now; undefined when none is. */
  active?: MainWorkspace;
  onOpen(workspace: MainWorkspace): void;
}

/** The five parts of making a film. The open one carries aria-current, weight and underline, never colour alone. */
export function WorkspaceNav({ project, active, onOpen }: WorkspaceNavProps) {
  const current = tabOf(active);
  return (
    <nav className="workspace-nav" aria-label="主要工作區">
      <ol>
        {WORKSPACE_TABS.map((tab) => {
          const done = tab.done?.(project) ?? false;
          return (
            <li key={tab.label}>
              <button
                type="button"
                className={tab === current ? "workspace-step is-active" : "workspace-step"}
                aria-current={tab === current ? "page" : undefined}
                title={done ? `${tab.label}（已有內容）` : tab.label}
                onClick={() => {
                  if (tab !== current) onOpen(tab.pages[0].id);
                }}
              >
                <tab.icon size={18} strokeWidth={1.5} aria-hidden="true" />
                <span>{tab.label}</span>
                {done && <i className="workspace-step-done" aria-hidden="true" />}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** Pages that share one tab, e.g. 成品庫／發布設定／AI 發布素材. */
export function WorkspaceSubNav({ active, onOpen }: { active: MainWorkspace; onOpen(workspace: MainWorkspace): void }) {
  const tab = tabOf(active);
  if (!tab || tab.pages.length < 2) return null;
  return (
    <nav className="workspace-subnav" aria-label={`${tab.label}的頁面`}>
      {tab.pages.map((page) => (
        <button
          key={page.id}
          type="button"
          className={page.id === active ? "is-active" : undefined}
          aria-current={page.id === active ? "page" : undefined}
          onClick={() => onOpen(page.id)}
        >
          {page.label}
        </button>
      ))}
    </nav>
  );
}

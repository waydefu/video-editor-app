/**
 * Workspace contract (full-page workspaces switched from the tabs in the top bar).
 *
 * - `WorkspaceId` names the eight pages; `WorkspaceNav` groups them into five tabs. "SOURCES" (剪輯) is the home page and the default.
 * - `registry.tsx` maps every page but 剪輯, which the shell renders itself, to its component.
 * - A page that can hold unsaved edits calls `useWorkspaceLeaveGuard(guard)` (see leave-guard.tsx);
 *   the router awaits it before switching to another step, and the guard reuses `useConfirm()`.
 * - Esc never closes a page. Pages leave through the tabs or an explicit button calling `ctx.close()`.
 */
import type { ProjectManifest, SourceAsset, SubtitleTimelineScope } from "../../shared/domain";

export type WorkspaceId =
  "SOURCES" | "INTRO" | "BGM" | "SUBTITLES" | "WATERMARK" | "OUTPUTS" | "PUBLISH" | "AI_PUBLISH";

/** Resolve true to let the switch happen, false to stay on the page. */
export type LeaveGuard = () => boolean | Promise<boolean>;

/** Everything a workspace entry may need from the shell; extend here when a page needs more. */
export interface WorkspaceContext {
  project: ProjectManifest;
  timelineDurationMs: number;
  sortedVideos: SourceAsset[];
  registerLeaveGuard(guard: LeaveGuard | undefined): void;
  openMaterialAnalysis(asset: SourceAsset, scope: SubtitleTimelineScope): void;
  openAiSettings(): void;
  onUnsavedSubtitles(unsaved: boolean): void;
  onProjectUpdated(project: ProjectManifest): void;
  /** Go back to 剪輯 without consulting the guard (the page has already resolved its own). */
  close(): void;
  /** Switch step; asks the current page's leave guard first. */
  openWorkspace(id: WorkspaceId): void;
}

export interface WorkspaceEntryProps {
  ctx: WorkspaceContext;
}

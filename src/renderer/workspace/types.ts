/**
 * Workspace contract (full-page workspaces switched from the top step bar).
 *
 * - `WorkspaceId` names the eight steps. "SOURCES" (01 素材) is the home page and the default.
 * - `registry.tsx` maps every id to a `WorkspaceEntry`. To convert a legacy dialog into a page:
 *   1. make the component render `<WorkspacePage title actions aside>…</WorkspacePage>` instead of a modal frame,
 *   2. flip its registry entry from kind "dialog" to kind "page" (and drop its `isOpen`).
 *   Nothing else in the shell changes.
 * - A page that can hold unsaved edits calls `useWorkspaceLeaveGuard(guard)` (see leave-guard.tsx);
 *   the router awaits it before switching to another step, and the guard reuses `useConfirm()`.
 * - Esc never closes a page. Pages leave through the step bar or an explicit button calling `ctx.close()`.
 */
import type { ComponentType } from "react";
import type { ProjectManifest, SourceAsset } from "../../shared/domain";
import type { ProjectViews } from "../app/useProjectViews";

export type WorkspaceId =
  "SOURCES" | "INTRO" | "BGM" | "SUBTITLES" | "WATERMARK" | "OUTPUTS" | "PUBLISH" | "AI_PUBLISH";

/** Resolve true to let the switch happen, false to stay on the page. */
export type LeaveGuard = () => boolean | Promise<boolean>;

/** Everything a workspace entry may need from the shell; extend here when a page needs more. */
export interface WorkspaceContext {
  project: ProjectManifest;
  timelineDurationMs: number;
  sortedVideos: SourceAsset[];
  /** Legacy dialog state (flags and setters) for entries that still open dialogs. */
  views: ProjectViews;
  onProjectUpdated(project: ProjectManifest): void;
  /** Go back to 01 素材 without consulting the guard (the page has already resolved its own). */
  close(): void;
  /** Switch step; asks the current page's leave guard first. */
  openWorkspace(id: WorkspaceId): void;
}

export interface WorkspaceEntryProps {
  ctx: WorkspaceContext;
}

export type WorkspaceEntry =
  /** The 01 page: rendered by the shell itself (asset grid + timeline overview). */
  | { kind: "home" }
  /** A full page below the step bar (replaces the home content). */
  | { kind: "page"; Component: ComponentType<WorkspaceEntryProps> }
  /** Legacy modal over the home page; `isOpen` reads its flag from the views state. */
  | { kind: "dialog"; Component: ComponentType<WorkspaceEntryProps>; isOpen(views: ProjectViews): boolean };

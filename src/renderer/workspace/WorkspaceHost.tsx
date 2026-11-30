import { LeaveGuardContext } from "./leave-guard";
import { WORKSPACE_REGISTRY } from "./registry";
import type { WorkspaceContext, WorkspaceId } from "./types";

/** Renders the active page entry below the step bar; nothing for "home" and dialog entries. */
export function WorkspaceHost({ id, ctx }: { id: WorkspaceId; ctx: WorkspaceContext }) {
  const entry = WORKSPACE_REGISTRY[id];
  if (entry.kind !== "page") return null;
  const { Component } = entry;
  return (
    <LeaveGuardContext.Provider value={ctx.views.registerLeaveGuard}>
      <div className="ws-host">
        <Component ctx={ctx} />
      </div>
    </LeaveGuardContext.Provider>
  );
}

/** Mounts every legacy dialog entry whose flag is open (registry order = stacking order). */
export function WorkspaceDialogs({ ctx }: { ctx: WorkspaceContext }) {
  return (
    <>
      {Object.entries(WORKSPACE_REGISTRY).map(([id, entry]) =>
        entry.kind === "dialog" && entry.isOpen(ctx.views) ? <entry.Component key={id} ctx={ctx} /> : null,
      )}
    </>
  );
}

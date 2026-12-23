import { WorkspaceSubNav } from "../app/WorkspaceNav";
import { LeaveGuardContext } from "./leave-guard";
import { WORKSPACE_PAGES } from "./registry";
import type { WorkspaceContext, WorkspaceId } from "./types";

/** The open page with its sub-tabs; nothing for 剪輯, which the shell renders itself. */
export function WorkspaceHost({ id, ctx }: { id: WorkspaceId; ctx: WorkspaceContext }) {
  if (id === "SOURCES") return null;
  const Component = WORKSPACE_PAGES[id];
  return (
    <LeaveGuardContext.Provider value={ctx.registerLeaveGuard}>
      <div className="ws-host">
        <WorkspaceSubNav active={id} onOpen={ctx.openWorkspace} />
        <Component ctx={ctx} />
      </div>
    </LeaveGuardContext.Provider>
  );
}

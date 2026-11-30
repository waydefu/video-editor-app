import { useCallback, useRef, useState } from "react";
import type { LeaveGuard, WorkspaceId } from "./types";

/**
 * Holds which page is shown below the step bar ("SOURCES" by default) and the leave guard the
 * current page registered. `leave` resolves whether the page may be left (and never lets two
 * guard prompts overlap). Dialog-kind workspaces do not change `page`; they overlay the home page.
 */
export function useWorkspaceRouter() {
  const [page, setPage] = useState<WorkspaceId>("SOURCES");
  const guard = useRef<LeaveGuard | undefined>(undefined);
  const asking = useRef(false);
  const register = useCallback((next: LeaveGuard | undefined) => {
    guard.current = next;
  }, []);
  /** Synchronous `true` when no guard is registered, so unguarded switches never wait a tick. */
  const leave = useCallback((): true | Promise<boolean> => {
    const current = guard.current;
    if (!current) return true;
    if (asking.current) return Promise.resolve(false);
    asking.current = true;
    return Promise.resolve(current()).finally(() => {
      asking.current = false;
    });
  }, []);
  return { page, setPage, register, leave };
}

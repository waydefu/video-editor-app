import { createContext, useContext, useEffect, useRef } from "react";
import type { LeaveGuard } from "./types";

type Register = (guard: LeaveGuard | undefined) => void;

export const LeaveGuardContext = createContext<Register | undefined>(undefined);

/**
 * Register the page's unsaved-changes guard while it is mounted. The guard may open a
 * confirm dialog; resolving false keeps the user on the page. No-op outside the workspace host.
 */
export function useWorkspaceLeaveGuard(guard: LeaveGuard): void {
  const register = useContext(LeaveGuardContext);
  const latest = useRef(guard);
  latest.current = guard;
  useEffect(() => {
    register?.(() => latest.current());
    return () => register?.(undefined);
  }, [register]);
}

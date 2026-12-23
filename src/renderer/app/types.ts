import { userErrorMessage } from "../user-error";
import type { WorkspaceId } from "../workspace/types";

export type MainWorkspace = WorkspaceId;

export type SaveState = "SAVED" | "SAVING" | "ERROR";

/** Set while the unnamed-project leave guard dialog is open; names the action waiting behind it. */
export type LeaveAction = "NEW" | "OPEN" | "OPEN_BACKUP";

export interface AssetOutputRange {
  startMs: number;
  endMs: number;
  sourceDurationMs: number;
  insertedDurationMs: number;
}

export function errorMessage(reason: unknown): string {
  return userErrorMessage(reason);
}

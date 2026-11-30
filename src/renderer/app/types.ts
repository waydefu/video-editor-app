import { userErrorMessage } from "../user-error";
export type MainWorkspace =
  "SOURCES" | "INTRO" | "BGM" | "SUBTITLES" | "WATERMARK" | "OUTPUTS" | "PUBLISH" | "AI_PUBLISH";

export type SaveState = "SAVED" | "SAVING" | "ERROR";

/** Set while the unnamed-project leave guard dialog is open; names the action waiting behind it. */
export type LeaveAction = "NEW" | "OPEN";

export interface AssetOutputRange {
  startMs: number;
  endMs: number;
  sourceDurationMs: number;
  insertedDurationMs: number;
}

export function errorMessage(reason: unknown): string {
  return userErrorMessage(reason);
}

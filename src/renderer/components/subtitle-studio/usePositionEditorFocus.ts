import { useEffect } from "react";
import type { useStudioState } from "./useStudioState";

type FromStudioState = ReturnType<typeof useStudioState>;

/** Focuses the position editor dialog when it opens. */
export function usePositionEditorFocus(ctx: Pick<FromStudioState, "positionCueId" | "positionNudgeRef">) {
  const { positionCueId, positionNudgeRef } = ctx;
  useEffect(() => {
    if (!positionCueId) return;
    const frame = window.requestAnimationFrame(() => positionNudgeRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [positionCueId]);
}

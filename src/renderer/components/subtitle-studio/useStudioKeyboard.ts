import { useEffect } from "react";
import { isTextEditingTarget } from "./helpers";
import { adjacentCue } from "../../subtitle-playback";
import type { useStudioState } from "./useStudioState";
import type { useCuePersistence } from "./useCuePersistence";
import type { useCueEditing } from "./useCueEditing";
import type { useStudioNavigation } from "./useStudioNavigation";
import type { useStudioPlayback } from "./useStudioPlayback";

type FromStudioState = ReturnType<typeof useStudioState>;
type FromCuePersistence = ReturnType<typeof useCuePersistence>;
type FromCueEditing = ReturnType<typeof useCueEditing>;
type FromStudioNavigation = ReturnType<typeof useStudioNavigation>;
type FromStudioPlayback = ReturnType<typeof useStudioPlayback>;

/** Window keyboard shortcuts (Escape, Ctrl+Enter, Space, arrows, Delete). */
export function useStudioKeyboard(
  ctx: Pick<
    FromStudioState,
    | "activeSourcePreview"
    | "buildingPreview"
    | "busy"
    | "closePrompt"
    | "cues"
    | "cursor"
    | "forceReviewPrompt"
    | "generating"
    | "lineWidthCueId"
    | "localDirty"
    | "navigationCueId"
    | "playbackScope"
    | "playbackSegments"
    | "positionCueId"
    | "selected"
    | "selectedId"
    | "sourceSelection"
    | "standaloneDraft"
    | "standaloneWorkspace"
  > &
    Pick<FromCuePersistence, "requestClose" | "save"> &
    Pick<FromCueEditing, "deleteSelectedCue" | "selectCue"> &
    Pick<FromStudioNavigation, "jumpToProjectTime"> &
    Pick<FromStudioPlayback, "togglePlayback">,
) {
  const {
    activeSourcePreview,
    buildingPreview,
    busy,
    closePrompt,
    cues,
    cursor,
    deleteSelectedCue,
    forceReviewPrompt,
    generating,
    jumpToProjectTime,
    lineWidthCueId,
    localDirty,
    navigationCueId,
    playbackScope,
    playbackSegments,
    positionCueId,
    requestClose,
    save,
    selectCue,
    selected,
    selectedId,
    sourceSelection,
    standaloneDraft,
    standaloneWorkspace,
    togglePlayback,
  } = ctx;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target instanceof Element ? event.target : undefined;
      if (target?.closest("[role=dialog], [role=alertdialog]") && !target.closest(".subtitle-review-modal")) return;
      if (event.key === "Escape" && !closePrompt && !lineWidthCueId && !positionCueId && !forceReviewPrompt) {
        event.preventDefault();
        requestClose();
        return;
      }
      if (standaloneWorkspace || closePrompt || lineWidthCueId || positionCueId || forceReviewPrompt) return;
      const editing = isTextEditingTarget(event.target);
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault();
        if (localDirty && !busy && !generating && !buildingPreview) void save();
        return;
      }
      if (editing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      if (event.code === "Space" && !target?.closest("button, summary, a[href], video, [role=button]")) {
        event.preventDefault();
        togglePlayback();
      } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        jumpToProjectTime(cursor + (event.key === "ArrowLeft" ? -2_000 : 2_000));
      } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        event.preventDefault();
        const target = adjacentCue(cues, playbackScope, navigationCueId, event.key === "ArrowUp" ? -1 : 1);
        if (target) selectCue(target);
      } else if (event.key === "Delete" && selected) {
        event.preventDefault();
        void deleteSelectedCue();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    standaloneWorkspace,
    standaloneDraft,
    closePrompt,
    localDirty,
    lineWidthCueId,
    positionCueId,
    forceReviewPrompt,
    selected?.id,
    selectedId,
    navigationCueId,
    cues,
    cursor,
    playbackScope,
    playbackSegments,
    sourceSelection?.segmentId,
    activeSourcePreview?.url,
    busy,
    generating,
    buildingPreview,
  ]);
}

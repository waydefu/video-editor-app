import { useEffect } from "react";
import { reviewCueList } from "./helpers";
import type { useStudioState } from "./useStudioState";
import type { SubtitleStudioProps } from "./types";

type FromStudioState = ReturnType<typeof useStudioState>;

/** Reconciles the local draft with background project saves and keeps a valid selection. */
export function useSubtitleDraftSync(
  ctx: Pick<SubtitleStudioProps, "project"> &
    Pick<
      FromStudioState,
      | "draftBaseSignatureRef"
      | "localDirty"
      | "savedSubtitleSignatureRef"
      | "selected"
      | "selectionAnchorId"
      | "setCues"
      | "setCursor"
      | "setNotice"
      | "setSelectedId"
      | "setSelectedIds"
      | "subtitleSignature"
      | "visibleCues"
    >,
) {
  const {
    draftBaseSignatureRef,
    localDirty,
    project,
    savedSubtitleSignatureRef,
    selected,
    selectionAnchorId,
    setCues,
    setCursor,
    setNotice,
    setSelectedId,
    setSelectedIds,
    subtitleSignature,
    visibleCues,
  } = ctx;
  useEffect(() => {
    if (savedSubtitleSignatureRef.current === subtitleSignature) {
      savedSubtitleSignatureRef.current = undefined;
      draftBaseSignatureRef.current = subtitleSignature;
      return;
    }
    savedSubtitleSignatureRef.current = undefined;
    if (!localDirty) {
      draftBaseSignatureRef.current = subtitleSignature;
      const next = reviewCueList(project);
      setCues(next);
      // A background project save does not make the currently selected subtitle obsolete.
      // Preserve the selection if its cue still exists; otherwise choose the first available cue.
      const availableIds = new Set(next.map((cue) => cue.id));
      setSelectedId((current) => (current && availableIds.has(current) ? current : next[0]?.id));
      setSelectedIds((current) => {
        const retained = new Set([...current].filter((id) => availableIds.has(id)));
        return retained.size || !next[0] ? retained : new Set([next[0].id]);
      });
    } else if (draftBaseSignatureRef.current !== subtitleSignature) {
      setNotice("字幕或時間線在背景更新；目前未保存的編輯仍保留。為避免覆蓋新版字幕，請關閉後重新開啟字幕審核。");
    }
  }, [subtitleSignature]);

  useEffect(() => {
    if (selected) return;
    const first = visibleCues[0];
    setSelectedId(first?.id);
    setSelectedIds(first ? new Set([first.id]) : new Set());
    selectionAnchorId.current = first?.id;
    setCursor(first?.startMs ?? 0);
  }, [selected, visibleCues]);
}

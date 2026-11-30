import { cueScope } from "./helpers";
import type { useStudioState } from "./useStudioState";
import type { useCuePersistence } from "./useCuePersistence";
import type { SubtitleStudioProps } from "./types";
import { userErrorMessage } from "../../user-error";

type FromStudioState = ReturnType<typeof useStudioState>;
type FromCuePersistence = ReturnType<typeof useCuePersistence>;

/** Forced re-review and guided one-by-one proxy review. */
export function useReviewQueue(
  ctx: Pick<SubtitleStudioProps, "onProjectUpdated"> &
    Pick<
      FromStudioState,
      | "cues"
      | "localDirty"
      | "overlappingIds"
      | "reviewQueueIds"
      | "selected"
      | "selectedId"
      | "selectedScopes"
      | "selectedTextEditorRef"
      | "selectionAnchorId"
      | "setBusy"
      | "setCues"
      | "setCursor"
      | "setError"
      | "setForceReviewPrompt"
      | "setLocalDirty"
      | "setNotice"
      | "setReviewQueueIds"
      | "setSelectedId"
      | "setSelectedIds"
      | "setUseIntroTimelinePreview"
    > &
    Pick<FromCuePersistence, "setStatus">,
) {
  const {
    cues,
    localDirty,
    onProjectUpdated,
    overlappingIds,
    reviewQueueIds,
    selected,
    selectedId,
    selectedScopes,
    selectedTextEditorRef,
    selectionAnchorId,
    setBusy,
    setCues,
    setCursor,
    setError,
    setForceReviewPrompt,
    setLocalDirty,
    setNotice,
    setReviewQueueIds,
    setSelectedId,
    setSelectedIds,
    setStatus,
    setUseIntroTimelinePreview,
  } = ctx;
  const requestForceReReview = () => {
    if (localDirty) {
      setError("目前有尚未保存的字幕修改；請先保存，再執行強制重新校對。");
      return;
    }
    setError(undefined);
    setForceReviewPrompt(true);
  };

  const forceReReview = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const updated = await window.sourceApp.forceSubtitleReReview(selectedScopes);
      const nextCues = structuredClone(updated.subtitleCues);
      const reviewIds = nextCues
        .filter((cue) => selectedScopes.includes(cueScope(cue)) && cue.reviewStatus !== "REJECTED")
        .map((cue) => cue.id);
      const first = nextCues.find((cue) => cue.id === reviewIds[0]);
      onProjectUpdated(updated);
      setCues(nextCues);
      setSelectedId(first?.id);
      setSelectedIds(first ? new Set([first.id]) : new Set());
      selectionAnchorId.current = first?.id;
      setCursor(first?.startMs ?? 0);
      setUseIntroTimelinePreview(false);
      setReviewQueueIds(reviewIds);
      setLocalDirty(false);
      setForceReviewPrompt(false);
      setNotice(
        `已依目前片頭／正片順序、IN／OUT 與 ${updated.timelineTransitionSeconds} 秒疊化重新對位 ${reviewIds.length} 筆字幕；現在從第 1 筆開始逐筆核對 Proxy 畫面。`,
      );
    } catch (reason) {
      setError(userErrorMessage(reason));
    } finally {
      setBusy(false);
    }
  };

  const selectReviewCue = (id: string) => {
    const cue = cues.find((item) => item.id === id);
    if (!cue) return;
    setSelectedId(cue.id);
    setSelectedIds(new Set([cue.id]));
    selectionAnchorId.current = cue.id;
    setCursor(cue.startMs);
    setUseIntroTimelinePreview(false);
  };

  const advanceReview = () => {
    const currentIndex = reviewQueueIds.indexOf(selectedId ?? "");
    const nextId = reviewQueueIds[currentIndex >= 0 ? currentIndex + 1 : 0];
    if (nextId) selectReviewCue(nextId);
    else {
      setReviewQueueIds([]);
      setNotice("已完成這一輪逐筆畫面校對；每筆確認都已即時保存。 ");
    }
  };

  const confirmReviewAndAdvance = async () => {
    if (!selected) return;
    if (overlappingIds.has(selected.id)) {
      setError("這筆字幕仍與另一筆時間重疊；請先調整紅框字幕，再標記畫面一致。");
      return;
    }
    if (await setStatus(selected.id, "CONFIRMED")) advanceReview();
  };

  const editReviewCue = () => {
    if (!selected) return;
    setLocalDirty(true);
    setCues((current) =>
      current.map((cue) =>
        cue.id === selected.id ? { ...cue, reviewStatus: "DRAFT" as const, userEdited: true } : cue,
      ),
    );
    setNotice("這筆先保持待確認；請直接修改下方文字或頭尾時間，完成後按「修改完成，確認並下一筆」。");
    window.setTimeout(() => {
      selectedTextEditorRef.current?.focus();
      selectedTextEditorRef.current?.select();
    }, 0);
  };

  return {
    requestForceReReview,
    forceReReview,
    selectReviewCue,
    advanceReview,
    confirmReviewAndAdvance,
    editReviewCue,
  };
}

import { mergeVisualDraftCues, splitVisualDraftCue } from "./cue-operations";
import type { SubtitleCue, SubtitleVisualAnalysisOptions } from "../../../shared/domain";
import { cueScope } from "./helpers";
import type { useStudioState } from "./useStudioState";
import type { useCuePersistence } from "./useCuePersistence";
import { useConfirm } from "../../ui/ConfirmProvider";
import { userErrorMessage } from "../../user-error";

type FromStudioState = ReturnType<typeof useStudioState>;
type FromCuePersistence = ReturnType<typeof useCuePersistence>;

/** Merge, split, local correction and AI regeneration of visual draft cues. */
export function useVisualDraftTools(
  ctx: Pick<
    FromStudioState,
    | "busy"
    | "cues"
    | "localCorrectionText"
    | "selected"
    | "selectedIds"
    | "selectionAnchorId"
    | "setBusy"
    | "setError"
    | "setLocalCorrectionText"
    | "setSelectedId"
    | "setSelectedIds"
    | "visibleCues"
    | "visualDraftLanguage"
    | "visualProvider"
  > &
    Pick<FromCuePersistence, "persistCueList">,
) {
  const confirm = useConfirm();
  const {
    busy,
    cues,
    localCorrectionText,
    persistCueList,
    selected,
    selectedIds,
    selectionAnchorId,
    setBusy,
    setError,
    setLocalCorrectionText,
    setSelectedId,
    setSelectedIds,
    visibleCues,
    visualDraftLanguage,
    visualProvider,
  } = ctx;
  const isEditableVisualDraft = (cue: SubtitleCue | undefined): cue is SubtitleCue =>
    cue?.origin === "AI_VISUAL" && cue.reviewStatus === "DRAFT";

  const orderedActiveCues = visibleCues
    .filter((cue) => cueScope(cue) === (selected ? cueScope(selected) : "MAIN") && cue.reviewStatus !== "REJECTED")
    .sort((left, right) => left.startMs - right.startMs || left.endMs - right.endMs);

  const selectedCueIndex = selected ? orderedActiveCues.findIndex((cue) => cue.id === selected.id) : -1;

  const previousVisualDraft = selectedCueIndex > 0 ? orderedActiveCues[selectedCueIndex - 1] : undefined;

  const nextVisualDraft = selectedCueIndex >= 0 ? orderedActiveCues[selectedCueIndex + 1] : undefined;

  const canMergePrevious = isEditableVisualDraft(selected) && isEditableVisualDraft(previousVisualDraft);

  const canMergeNext = isEditableVisualDraft(selected) && isEditableVisualDraft(nextVisualDraft);

  const mergeVisualDraft = async (neighbor: SubtitleCue | undefined) => {
    if (!isEditableVisualDraft(selected) || !isEditableVisualDraft(neighbor) || busy) return;
    const { first, second, merged } = mergeVisualDraftCues(selected, neighbor);
    const next = cues.flatMap((cue) => (cue.id === first.id ? [merged] : cue.id === second.id ? [] : [cue]));
    const updated = await persistCueList(next, "相鄰畫面情境草稿已合併並保存；合併結果仍待確認。");
    if (updated) {
      setSelectedId(merged.id);
      setSelectedIds(new Set([merged.id]));
      selectionAnchorId.current = merged.id;
    }
  };

  const splitVisualDraft = async () => {
    if (!isEditableVisualDraft(selected) || busy) return;
    const split = splitVisualDraftCue(selected, () => crypto.randomUUID());
    if (!split) return;
    const { firstCue, secondCue } = split;
    const next = cues.flatMap((cue) => (cue.id === selected.id ? [firstCue, secondCue] : [cue]));
    const updated = await persistCueList(next, "畫面情境草稿已在時間中點拆分並保存；兩筆仍待確認。");
    if (updated) {
      setSelectedId(firstCue.id);
      setSelectedIds(new Set([firstCue.id]));
      selectionAnchorId.current = firstCue.id;
    }
  };

  const applyLocalVisualCorrection = async () => {
    if (!isEditableVisualDraft(selected) || busy) return;
    const correctedText = localCorrectionText.trim();
    if (!correctedText) {
      setError("請輸入要套用的字幕文字。");
      return;
    }
    const next = cues.map((cue) =>
      cue.id === selected.id ? { ...cue, text: correctedText, reviewStatus: "DRAFT" as const, userEdited: true } : cue,
    );
    if (await persistCueList(next, "已將本機輸入的修正文案保存為待確認草稿。")) {
      setLocalCorrectionText("");
    }
  };

  const regenerateSelectedVisualDrafts = async () => {
    const regenerate = window.sourceApp.regenerateSubtitleVisualCue;
    const instruction = localCorrectionText.trim();
    const targets = cues.filter((cue) => selectedIds.has(cue.id) && isEditableVisualDraft(cue)).slice(0, 10);
    if (!regenerate || !targets.length || !instruction || busy) return;
    const proceed = await confirm({
      title: "重新產生字幕草稿",
      message: `將為 ${targets.length} 筆草稿各取附近最多 3 張畫面並呼叫所選 AI 服務。`,
      confirmLabel: "開始重新產生",
      cancelLabel: "先返回",
    });
    if (!proceed) return;
    setBusy(true);
    setError(undefined);
    try {
      const replacements = new Map<string, Awaited<ReturnType<typeof regenerate>>>();
      for (const cue of targets)
        replacements.set(
          cue.id,
          await regenerate({
            cueId: cue.id,
            instruction,
            provider: visualProvider,
            displayLanguage: visualDraftLanguage as SubtitleVisualAnalysisOptions["displayLanguage"],
          }),
        );
      const next = cues.map((cue) =>
        replacements.has(cue.id)
          ? {
              ...cue,
              text: replacements.get(cue.id)!.text,
              reviewStatus: "DRAFT" as const,
              userEdited: true,
              aiConfidence: Math.round(replacements.get(cue.id)!.confidence * 100),
            }
          : cue,
      );
      await persistCueList(next, `已依指示重新產生 ${replacements.size} 筆畫面字幕草稿；仍需逐筆確認。`);
      setLocalCorrectionText("");
    } catch (reason) {
      setError(userErrorMessage(reason));
    } finally {
      setBusy(false);
    }
  };

  return {
    isEditableVisualDraft,
    orderedActiveCues,
    selectedCueIndex,
    previousVisualDraft,
    nextVisualDraft,
    canMergePrevious,
    canMergeNext,
    mergeVisualDraft,
    splitVisualDraft,
    applyLocalVisualCorrection,
    regenerateSelectedVisualDrafts,
  };
}

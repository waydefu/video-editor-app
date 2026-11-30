import type { ProjectManifest, SubtitleCue, SubtitleCueReviewStatus } from "../../../shared/domain";
import { projectSubtitleSnapshotToken } from "../../../shared/subtitle-snapshot-token";
import type { useStudioState } from "./useStudioState";
import type { SubtitleStudioProps } from "./types";
import { userErrorMessage } from "../../user-error";

type FromStudioState = ReturnType<typeof useStudioState>;

/** Cue list persistence (stale-snapshot guard), review status, save and close guard. */
export function useCuePersistence(
  ctx: Pick<SubtitleStudioProps, "onClose" | "onOpenAiSettings" | "onProjectUpdated"> &
    Pick<
      FromStudioState,
      | "busy"
      | "closePrompt"
      | "cues"
      | "draftBaseSignatureRef"
      | "latestSubtitleSignatureRef"
      | "localDirty"
      | "overlappingIds"
      | "savedSubtitleSignatureRef"
      | "setBusy"
      | "setClosePrompt"
      | "setCues"
      | "setError"
      | "setLocalDirty"
      | "setNotice"
      | "standaloneDraft"
      | "subtitleSignature"
    >,
) {
  const {
    busy,
    closePrompt,
    cues,
    draftBaseSignatureRef,
    latestSubtitleSignatureRef,
    localDirty,
    onClose,
    onOpenAiSettings,
    onProjectUpdated,
    overlappingIds,
    savedSubtitleSignatureRef,
    setBusy,
    setClosePrompt,
    setCues,
    setError,
    setLocalDirty,
    setNotice,
    standaloneDraft,
    subtitleSignature,
  } = ctx;
  const patchCue = (id: string, field: "startMs" | "endMs" | "text", value: string | number) => {
    setLocalDirty(true);
    setCues((current) =>
      current.map((cue) =>
        cue.id === id
          ? { ...cue, userEdited: true, [field]: field === "text" ? value : Math.round(Number(value) * 1000) }
          : cue,
      ),
    );
  };

  const persistCueList = async (
    nextCues: SubtitleCue[],
    successMessage: string,
    keepBusy = false,
  ): Promise<ProjectManifest | undefined> => {
    if (
      latestSubtitleSignatureRef.current !== draftBaseSignatureRef.current ||
      latestSubtitleSignatureRef.current !== subtitleSignature
    ) {
      setError("字幕或時間線已有新版，不能覆蓋背景更新。請保留需要的文字後關閉並重新開啟字幕審核。");
      return undefined;
    }
    setBusy(true);
    setError(undefined);
    try {
      const updated = await window.sourceApp.setSubtitleCues(nextCues, subtitleSignature);
      const signature = projectSubtitleSnapshotToken(updated);
      savedSubtitleSignatureRef.current = signature;
      // IPC may broadcast this save before resolving. In that case the prop
      // already holds our result, so don't mistake it for an external edit.
      if (latestSubtitleSignatureRef.current === signature) draftBaseSignatureRef.current = signature;
      onProjectUpdated(updated);
      setCues(structuredClone(updated.subtitleCues));
      setLocalDirty(false);
      setNotice(successMessage);
      return updated;
    } catch (reason) {
      setError(userErrorMessage(reason));
      return undefined;
    } finally {
      if (!keepBusy) setBusy(false);
    }
  };

  const setStatus = async (id: string, reviewStatus: SubtitleCueReviewStatus): Promise<boolean> => {
    if (reviewStatus === "CONFIRMED" && overlappingIds.has(id)) {
      setError("這筆字幕仍與另一筆時間重疊；請先調整紅框字幕的開始／結束時間，再確認。");
      return false;
    }
    setError(undefined);
    setLocalDirty(true);
    const next = cues.map((cue) => (cue.id === id ? { ...cue, reviewStatus } : cue));
    const message =
      reviewStatus === "CONFIRMED"
        ? "這筆字幕的文字、時間與確認狀態已立即保存。"
        : reviewStatus === "REJECTED"
          ? "已排除這筆字幕並立即保存；不會匯出到 SRT。"
          : "已改回待確認並立即保存。";
    return Boolean(await persistCueList(next, message));
  };

  const save = async (): Promise<boolean> => {
    return Boolean(await persistCueList(cues, "所有尚未確認的文字／時間修改已保存，並綁定目前 timeline revision。"));
  };

  const requestClose = (destination: "close" | "settings" = "close") => {
    if (standaloneDraft.busy || busy) return;
    if (localDirty || standaloneDraft.dirty) setClosePrompt(destination);
    else if (destination === "settings") onOpenAiSettings();
    else onClose();
  };

  const leaveReview = () => {
    if (closePrompt === "settings") onOpenAiSettings();
    else onClose();
  };

  return { patchCue, persistCueList, setStatus, save, requestClose, leaveReview };
}

import { SafeDefaultButton } from "../SafeDefaultButton";
import type { SubtitleStudioModel } from "./useSubtitleStudioModel";

/** Unsaved-changes close guard. */
export function ClosePromptDialog({
  busy,
  leaveReview,
  localDirty,
  save,
  setClosePrompt,
  standaloneDraft,
  standaloneDraftRef,
}: Pick<
  SubtitleStudioModel,
  "busy" | "leaveReview" | "localDirty" | "save" | "setClosePrompt" | "standaloneDraft" | "standaloneDraftRef"
>) {
  return (
    <div className="inline-close-guard" role="alertdialog" aria-modal="true" aria-label="字幕未保存">
      <strong>字幕有未保存修改</strong>
      <p>要先保存再離開，還是放棄這次修改？</p>
      <button
        className="primary-button"
        disabled={busy || standaloneDraft.busy}
        onClick={async () => {
          if (standaloneDraft.dirty && !(await standaloneDraftRef.current?.save())) return;
          if (localDirty && !(await save())) return;
          leaveReview();
        }}
      >
        保存並離開
      </button>
      <button
        className="danger-secondary-button"
        disabled={busy || standaloneDraft.busy}
        onClick={() => {
          leaveReview();
        }}
      >
        放棄並離開
      </button>
      <SafeDefaultButton
        className="secondary-button"
        disabled={busy || standaloneDraft.busy}
        onClick={() => setClosePrompt(undefined)}
      >
        返回編輯
      </SafeDefaultButton>
    </div>
  );
}

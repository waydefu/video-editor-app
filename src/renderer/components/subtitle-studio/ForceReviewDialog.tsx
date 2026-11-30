import { SafeDefaultButton } from "../SafeDefaultButton";
import type { SubtitleStudioModel } from "./useSubtitleStudioModel";

/** Confirmation before forcing a timeline re-review. */
export function ForceReviewDialog({
  busy,
  forceReReview,
  setForceReviewPrompt,
}: Pick<SubtitleStudioModel, "busy" | "forceReReview" | "setForceReviewPrompt">) {
  return (
    <div className="inline-close-guard" role="alertdialog" aria-modal="true" aria-label="強制重新校對字幕">
      <strong>依目前片頭／正片主軸逐筆重新校對？</strong>
      <p>
        App 會先依目前順序、IN／OUT 與疊化時間刷新字幕對位，再以短區段 Proxy
        逐筆詢問「一致」或「不一致，修改」。字幕文字不會刪除。
      </p>
      <button className="primary-button" disabled={busy} onClick={() => void forceReReview()}>
        確認，開始逐筆校對
      </button>
      <SafeDefaultButton className="secondary-button" disabled={busy} onClick={() => setForceReviewPrompt(false)}>
        取消，不重設
      </SafeDefaultButton>
    </div>
  );
}

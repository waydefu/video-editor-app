import type { PostSuccessPowerStatus } from "../../shared/domain";
import { SafeDefaultButton } from "../components/SafeDefaultButton";
import type { LeaveAction } from "./types";

interface LeaveProjectDialogProps {
  action: LeaveAction;
  busy: boolean;
  onCancel(): void;
  onSaveFirst(): void;
  onDiscard(): void;
}

/** Unnamed-project leave guard for 新增專案 / 開啟舊專案. */
export function LeaveProjectDialog({ action, busy, onCancel, onSaveFirst, onDiscard }: LeaveProjectDialogProps) {
  return (
    <div className="modal-backdrop" role="presentation">
      <section
        className="confirm-remove-modal"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-leave-project-title"
        aria-describedby="confirm-leave-project-description"
      >
        <header>
          <span className="eyebrow">{action === "NEW" ? "NEW PROJECT" : "OPEN PROJECT"}</span>
          <h2 id="confirm-leave-project-title">
            {action === "NEW" ? "要捨棄目前尚未儲存的專案嗎？" : "要捨棄目前尚未儲存的專案，開啟其他專案嗎？"}
          </h2>
        </header>
        <div id="confirm-leave-project-description">
          <p>
            <strong>
              目前專案還沒有另存成專案檔，{action === "NEW" ? "新增專案" : "開啟其他專案"}後這份內容將被捨棄。
            </strong>
          </p>
          <p>建議先使用「另存專案…」保留目前的編輯內容。來源影片與照片不會被刪除或修改。</p>
        </div>
        <footer>
          <SafeDefaultButton className="secondary-button" type="button" onClick={onCancel}>
            取消
          </SafeDefaultButton>
          <button className="primary-button" type="button" disabled={busy} onClick={onSaveFirst}>
            先另存專案…
          </button>
          <button className="danger-button" type="button" disabled={busy} onClick={onDiscard}>
            {action === "NEW" ? "捨棄並新增" : "捨棄並開啟"}
          </button>
        </footer>
      </section>
    </div>
  );
}

interface CloseConfirmDialogProps {
  renderInProgress: boolean;
  powerActionStatus: PostSuccessPowerStatus;
  /** True while the subtitle workspace is open with edits that were not saved. */
  subtitlesUnsaved: boolean;
  onContinue(): void;
  onConfirmClose(): void;
}

/** Second, friendly confirmation after the OS asked the window to close. */
export function CloseConfirmDialog({
  renderInProgress,
  powerActionStatus,
  subtitlesUnsaved,
  onContinue,
  onConfirmClose,
}: CloseConfirmDialogProps) {
  return (
    <div className="modal-backdrop close-confirm-backdrop" role="presentation">
      <section className="close-confirm-modal" role="dialog" aria-modal="true" aria-label="再次確認關閉軟體">
        <div className="close-confirm-mascot" aria-hidden="true">
          🎬<span>✨</span>
        </div>
        <span className="eyebrow">ONE MORE CHECK</span>
        <h2>
          {renderInProgress
            ? "轉檔完成前不能關閉"
            : powerActionStatus.state === "SCHEDULED"
              ? "關閉會取消自動電源倒數"
              : subtitlesUnsaved
                ? "請先處理尚未儲存的字幕"
                : "今天的剪輯先保存到這裡嗎？"}
        </h2>
        <p>
          {renderInProgress
            ? "目前仍在產出影片，Windows 防睡眠保護已開啟。請等待完成，或先回到轉檔頁取消並等候不完整檔清理完畢。"
            : powerActionStatus.state === "SCHEDULED"
              ? `目前仍有 ${powerActionStatus.secondsRemaining ?? 0} 秒電源動作倒數。若確認關閉 App，會明確取消這次倒數，不會靜默消失。`
              : subtitlesUnsaved
                ? "返回字幕審核，儲存或放棄修改後再關閉。"
                : "專案會保留目前設定，來源影片與照片不會被修改。真的要關閉 SceneryWalker 嗎？"}
        </p>
        <div>
          <SafeDefaultButton className="primary-button" type="button" onClick={onContinue}>
            繼續剪輯
          </SafeDefaultButton>
          <button
            className="secondary-button"
            type="button"
            disabled={renderInProgress || subtitlesUnsaved}
            onClick={onConfirmClose}
          >
            確定關閉
          </button>
        </div>
      </section>
    </div>
  );
}

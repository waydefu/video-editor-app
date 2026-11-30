import { SUBTITLE_WRAP_MANUAL_MAX, SUBTITLE_WRAP_MANUAL_MIN } from "../../../shared/subtitle-text";
import { SafeDefaultButton } from "../SafeDefaultButton";
import type { SubtitleStudioModel } from "./useSubtitleStudioModel";

/** Per-cue line width dialog. */
export function LineWidthDialog({
  busy,
  lineWidthDraft,
  saveLineWidth,
  setLineWidthCueId,
  setLineWidthDraft,
}: Pick<SubtitleStudioModel, "busy" | "lineWidthDraft" | "saveLineWidth" | "setLineWidthCueId" | "setLineWidthDraft">) {
  return (
    <div className="inline-close-guard subtitle-line-width-dialog" role="dialog" aria-label="調整單筆字幕行寬">
      <strong>調整這一筆字幕的每行字數</strong>
      <p>中文預設 12；英文或中英混合預設 20。可直接輸入，或用鍵盤 ↑／↓ 微調。</p>
      <label>
        每行字數
        <input
          autoFocus
          aria-label="單筆字幕每行字數"
          type="number"
          min={SUBTITLE_WRAP_MANUAL_MIN}
          max={SUBTITLE_WRAP_MANUAL_MAX}
          step="1"
          value={lineWidthDraft}
          onChange={(event) => setLineWidthDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") void saveLineWidth(false);
          }}
        />
        字
      </label>
      <button className="primary-button" disabled={busy} onClick={() => void saveLineWidth(false)}>
        儲存這一筆
      </button>
      <button className="secondary-button" disabled={busy} onClick={() => void saveLineWidth(true)}>
        恢復中文 12／英文或混合 20 自動預設
      </button>
      <SafeDefaultButton className="secondary-button" disabled={busy} onClick={() => setLineWidthCueId(undefined)}>
        取消，不修改
      </SafeDefaultButton>
    </div>
  );
}

import { cueOrigin, cueScope, statusLabel } from "./helpers";
import { TimecodeInput } from "../TimecodeInput";
import type { SubtitleStudioModel } from "./useSubtitleStudioModel";

/** Editor for the selected cue, AI evidence and visual draft tools. */
export function CueReviewEditor({
  applyLocalVisualCorrection,
  buildingPreview,
  busy,
  canMergeNext,
  canMergePrevious,
  confirmReviewAndAdvance,
  deleteSelectedCue,
  generating,
  isEditableVisualDraft,
  localCorrectionText,
  mergeVisualDraft,
  nextVisualDraft,
  overlappingIds,
  patchCue,
  previousVisualDraft,
  regenerateSelectedVisualDrafts,
  reviewQueueIds,
  selected,
  selectedTextEditorRef,
  selectedTimelineDurationMs,
  setLocalCorrectionText,
  setStatus,
  setVisualDraftLanguage,
  splitVisualDraft,
  visualDraftLanguage,
}: Omit<
  Pick<
    SubtitleStudioModel,
    | "applyLocalVisualCorrection"
    | "buildingPreview"
    | "busy"
    | "canMergeNext"
    | "canMergePrevious"
    | "confirmReviewAndAdvance"
    | "deleteSelectedCue"
    | "generating"
    | "isEditableVisualDraft"
    | "localCorrectionText"
    | "mergeVisualDraft"
    | "nextVisualDraft"
    | "overlappingIds"
    | "patchCue"
    | "previousVisualDraft"
    | "regenerateSelectedVisualDrafts"
    | "reviewQueueIds"
    | "selected"
    | "selectedTextEditorRef"
    | "selectedTimelineDurationMs"
    | "setLocalCorrectionText"
    | "setStatus"
    | "setVisualDraftLanguage"
    | "splitVisualDraft"
    | "visualDraftLanguage"
  >,
  "selected"
> & { selected: NonNullable<SubtitleStudioModel["selected"]> }) {
  return (
    <section className={`cue-review-editor ${overlappingIds.has(selected.id) ? "has-time-overlap" : ""}`}>
      <header>
        <div>
          <span className={`review-status status-${selected.reviewStatus ?? "CONFIRMED"}`}>
            {statusLabel(selected.reviewStatus)}
          </span>
          <strong>
            {cueScope(selected) === "INTRO" ? "片頭" : "正片"} · {cueOrigin(selected)}
          </strong>
          {selected.speaker && <small>說話者：{selected.speaker}</small>}
        </div>
        <button
          type="button"
          className="danger-text"
          disabled={busy || generating || buildingPreview}
          onClick={() => void deleteSelectedCue()}
        >
          刪除這筆（Delete）
        </button>
      </header>
      <div className="cue-fields">
        <label>
          開始（分:秒.毫秒）
          <TimecodeInput
            label="字幕開始"
            valueMs={selected.startMs}
            maxMs={selectedTimelineDurationMs}
            onChange={(value) => patchCue(selected.id, "startMs", value / 1000)}
          />
        </label>
        <label>
          結束（分:秒.毫秒）
          <TimecodeInput
            label="字幕結束"
            valueMs={selected.endMs}
            maxMs={selectedTimelineDurationMs}
            onChange={(value) => patchCue(selected.id, "endMs", value / 1000)}
          />
        </label>
        <label className="cue-text-field">
          字幕文字
          <textarea
            ref={selectedTextEditorRef}
            value={selected.text}
            onChange={(event) => patchCue(selected.id, "text", event.target.value)}
          />
        </label>
      </div>
      {isEditableVisualDraft(selected) && (
        <section className="cue-visual-draft-tools" aria-label="AI 畫面情境草稿工具">
          <h3>畫面情境草稿調整</h3>
          <label>
            字幕語言（也用於下一次畫面分析）
            <select
              aria-label="修正文案語言"
              value={visualDraftLanguage}
              onChange={(event) => setVisualDraftLanguage(event.target.value)}
            >
              <option value="zh-TW">繁體中文</option>
              <option value="zh-CN">簡體中文</option>
              <option value="en">English</option>
              <option value="ja">日本語</option>
              <option value="ko">한국어</option>
            </select>
          </label>
          <label>
            修正內容／AI 指示（「套用本機」不呼叫 AI；「重新產生」才會呼叫）
            <textarea
              aria-label="本機修正指示"
              value={localCorrectionText}
              onChange={(event) => setLocalCorrectionText(event.target.value)}
              placeholder="輸入這筆字幕的最終文案"
            />
          </label>
          <div className="cue-review-actions">
            <button
              type="button"
              disabled={busy || !localCorrectionText.trim()}
              onClick={() => void applyLocalVisualCorrection()}
            >
              套用本機修正文案
            </button>
            <button
              type="button"
              disabled={busy || !localCorrectionText.trim() || !window.sourceApp.regenerateSubtitleVisualCue}
              onClick={() => void regenerateSelectedVisualDrafts()}
            >
              依指示用附近畫面重新產生（最多 10 筆）
            </button>
            <button
              type="button"
              disabled={busy || !canMergePrevious}
              onClick={() => void mergeVisualDraft(previousVisualDraft)}
            >
              與前一筆畫面草稿合併
            </button>
            <button
              type="button"
              disabled={busy || !canMergeNext}
              onClick={() => void mergeVisualDraft(nextVisualDraft)}
            >
              與下一筆畫面草稿合併
            </button>
            <button
              type="button"
              disabled={busy || selected.text.trim().length < 2 || selected.endMs - selected.startMs < 2}
              onClick={() => void splitVisualDraft()}
            >
              在時間中點拆分
            </button>
          </div>
        </section>
      )}
      {(selected.visualSummary ||
        selected.eventSummary ||
        selected.peopleSummary?.length ||
        selected.locationSummary?.length ||
        selected.animalSpecies?.length) && (
        <div className="ai-evidence">
          <h3>AI 判斷依據（請人工核對）</h3>
          <dl>
            {selected.visualSummary && (
              <>
                <dt>畫面</dt>
                <dd>{selected.visualSummary}</dd>
              </>
            )}
            {selected.eventSummary && (
              <>
                <dt>事件</dt>
                <dd>{selected.eventSummary}</dd>
              </>
            )}
            {selected.peopleSummary?.length ? (
              <>
                <dt>人物</dt>
                <dd>{selected.peopleSummary.join("、")}</dd>
              </>
            ) : null}
            {selected.locationSummary?.length ? (
              <>
                <dt>地點</dt>
                <dd>{selected.locationSummary.join("、")}</dd>
              </>
            ) : null}
            {selected.animalSpecies?.length ? (
              <>
                <dt>物種</dt>
                <dd>{selected.animalSpecies.join("、")}</dd>
              </>
            ) : null}
            {selected.speciesExplanation ? (
              <>
                <dt>物種說明</dt>
                <dd>{selected.speciesExplanation}</dd>
              </>
            ) : null}
          </dl>
          <div className="ai-score-row">
            <span>
              主題相關 <strong>{selected.topicRelevanceScore ?? "–"}</strong>
            </span>
            <span>
              聲畫符合 <strong>{selected.transcriptVisualMatchScore ?? "–"}</strong>
            </span>
            <span>
              AI 信心 <strong>{selected.aiConfidence ?? "–"}</strong>
            </span>
          </div>
          {selected.aiWarnings?.length ? (
            <ul>
              {selected.aiWarnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          ) : null}
        </div>
      )}
      <div className="cue-review-actions">
        <button
          type="button"
          className="reject-cue"
          disabled={busy}
          onClick={() => void setStatus(selected.id, "REJECTED")}
        >
          排除並保存
        </button>
        <button type="button" disabled={busy} onClick={() => void setStatus(selected.id, "DRAFT")}>
          改回待確認並保存
        </button>
        {reviewQueueIds.includes(selected.id) ? (
          <button type="button" className="confirm-cue" disabled={busy} onClick={() => void confirmReviewAndAdvance()}>
            ✓ 修改完成、保存並下一筆
          </button>
        ) : (
          <button
            type="button"
            className="confirm-cue"
            disabled={busy}
            onClick={() => void setStatus(selected.id, "CONFIRMED")}
          >
            ✓ 確認並立即保存
          </button>
        )}
      </div>
    </section>
  );
}

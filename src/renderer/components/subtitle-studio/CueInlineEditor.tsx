import { useEffect, type KeyboardEvent } from "react";
import {
  SUBTITLE_WRAP_MANUAL_MAX,
  SUBTITLE_WRAP_MANUAL_MIN,
  defaultSubtitleLineWidth,
} from "../../../shared/subtitle-text";
import type { SubtitleCue } from "../../../shared/domain";
import {
  IconArrowDown,
  IconArrowLeftRight,
  IconArrowUp,
  IconBan,
  IconCheck,
  IconMove,
  IconTrash,
} from "../../ui/icons";
import { TimecodeInput } from "../TimecodeInput";
import { cueOrigin, cueScope, formatCueDuration } from "./helpers";
import type { SubtitleStudioModel } from "./useSubtitleStudioModel";

export type CueInlineEditorModel = Pick<
  SubtitleStudioModel,
  | "applyLocalVisualCorrection"
  | "buildingPreview"
  | "busy"
  | "canMergeNext"
  | "canMergePrevious"
  | "deleteCueIds"
  | "generating"
  | "isEditableVisualDraft"
  | "localCorrectionText"
  | "mergeVisualDraft"
  | "moveCueAndSave"
  | "nextVisualDraft"
  | "openLineWidthEditor"
  | "openPositionEditor"
  | "overlappingIds"
  | "patchCue"
  | "previousVisualDraft"
  | "regenerateSelectedVisualDrafts"
  | "reviewQueueIds"
  | "selectedTextEditorRef"
  | "selectedTimelineDurationMs"
  | "setLocalCorrectionText"
  | "setStatus"
  | "setVisualDraftLanguage"
  | "splitVisualDraft"
  | "subtitleStyle"
  | "visualDraftLanguage"
>;

/**
 * The current cue, expanded inside the list: text, times, per-cue actions, AI evidence and the
 * visual-draft tools. Only this one row carries a textarea, so the list stays one line per cue.
 */
export function CueInlineEditor({
  cue,
  index,
  canMoveUp,
  canMoveDown,
  confirmAndNext,
  model,
}: {
  cue: SubtitleCue;
  index: number;
  canMoveUp: boolean;
  canMoveDown: boolean;
  confirmAndNext(): void;
  model: CueInlineEditorModel;
}) {
  const {
    applyLocalVisualCorrection,
    buildingPreview,
    busy,
    canMergeNext,
    canMergePrevious,
    deleteCueIds,
    generating,
    isEditableVisualDraft,
    localCorrectionText,
    mergeVisualDraft,
    moveCueAndSave,
    nextVisualDraft,
    openLineWidthEditor,
    openPositionEditor,
    overlappingIds,
    patchCue,
    previousVisualDraft,
    regenerateSelectedVisualDrafts,
    reviewQueueIds,
    selectedTextEditorRef,
    selectedTimelineDurationMs,
    setLocalCorrectionText,
    setStatus,
    setVisualDraftLanguage,
    splitVisualDraft,
    subtitleStyle,
    visualDraftLanguage,
  } = model;
  const disabled = busy || generating || buildingPreview;
  const movable = cue.reviewStatus !== "REJECTED";
  const lineWidth = cue.lineWidthChars ?? defaultSubtitleLineWidth(cue.text);
  const posY = cue.position?.yPercent ?? subtitleStyle.verticalPositionPercent;
  const metaTitle = `${cueScope(cue) === "INTRO" ? "片頭" : "正片"} · 時長 ${formatCueDuration(cue.startMs, cue.endMs)} · ${cueOrigin(cue)} · 每行 ${lineWidth} 字 · 位置 X ${cue.position?.xPercent ?? 50}%／Y ${posY}%`;
  const inReviewQueue = reviewQueueIds.includes(cue.id);

  // The expanded row is the one being worked on: keep it in view when the selection moves.
  useEffect(() => {
    selectedTextEditorRef.current?.closest(".subtitle-cue-row")?.scrollIntoView?.({ block: "nearest" });
  }, [cue.id]);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter confirms and moves on; Shift+Enter keeps a manual line break; IME composition is left alone.
    if (event.key !== "Enter" || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.nativeEvent.isComposing || disabled || overlappingIds.has(cue.id)) return;
    event.preventDefault();
    confirmAndNext();
  };

  return (
    <div className="cue-editor">
      <textarea
        ref={selectedTextEditorRef}
        className="cue-editor__text"
        aria-label={`直接編輯第 ${index + 1} 筆字幕`}
        value={cue.text}
        rows={2}
        disabled={disabled}
        spellCheck
        title="直接修改文字；Enter 確認並下一筆，Shift＋Enter 換行。"
        onChange={(event) => patchCue(cue.id, "text", event.target.value)}
        onKeyDown={onKeyDown}
      />
      <div className="cue-editor__timing">
        <span className="cue-editor__times">
          <span title="開始時間">
            <TimecodeInput
              label="字幕開始"
              valueMs={cue.startMs}
              maxMs={selectedTimelineDurationMs}
              onChange={(value) => patchCue(cue.id, "startMs", value / 1000)}
            />
          </span>
          <span aria-hidden="true">→</span>
          <span title="結束時間">
            <TimecodeInput
              label="字幕結束"
              valueMs={cue.endMs}
              maxMs={selectedTimelineDurationMs}
              onChange={(value) => patchCue(cue.id, "endMs", value / 1000)}
            />
          </span>
        </span>
        <small className="cue-editor__meta" title={metaTitle}>
          {cueScope(cue) === "INTRO" ? "片頭" : "正片"} · 時長 {formatCueDuration(cue.startMs, cue.endMs)} ·{" "}
          <span>{cueOrigin(cue)}</span>
          {cue.speaker ? <> · 說話者 {cue.speaker}</> : null} · 每行 {lineWidth} 字
          {cue.lineWidthChars === undefined ? "（自動）" : "（單筆）"} · 位置 X {cue.position?.xPercent ?? 50}%／Y{" "}
          {posY}%
        </small>
      </div>
      <div className="cue-editor__actions">
        <div className="cue-editor__tools" role="group" aria-label={`第 ${index + 1} 筆字幕操作`}>
          <button
            type="button"
            className="btn btn--quiet btn--sm btn--icon"
            aria-label={`上移第 ${index + 1} 筆字幕`}
            title="上移：交換到上一筆的時間位置；兩筆會改回待確認並立即保存。"
            disabled={disabled || !movable || !canMoveUp}
            onClick={() => void moveCueAndSave(cue.id, -1)}
          >
            <IconArrowUp />
          </button>
          <button
            type="button"
            className="btn btn--quiet btn--sm btn--icon"
            aria-label={`下移第 ${index + 1} 筆字幕`}
            title="下移：交換到下一筆的時間位置；兩筆會改回待確認並立即保存。"
            disabled={disabled || !movable || !canMoveDown}
            onClick={() => void moveCueAndSave(cue.id, 1)}
          >
            <IconArrowDown />
          </button>
          <button
            type="button"
            className="btn btn--quiet btn--sm btn--icon"
            aria-label={`調整第 ${index + 1} 筆字幕每行字數`}
            title={`行寬：可用鍵盤上下鍵或直接輸入 ${SUBTITLE_WRAP_MANUAL_MIN}–${SUBTITLE_WRAP_MANUAL_MAX}；只改這一筆。`}
            disabled={disabled}
            onClick={() => openLineWidthEditor(cue)}
          >
            <IconArrowLeftRight />
          </button>
          <button
            type="button"
            className="btn btn--quiet btn--sm btn--icon"
            aria-label={`調整第 ${index + 1} 筆字幕畫面位置`}
            title="位置：用方向鍵微調 1%；Shift＋方向鍵調整 5%。"
            disabled={disabled}
            onClick={() => openPositionEditor(cue)}
          >
            <IconMove />
          </button>
          <button
            type="button"
            className="btn btn--quiet btn--sm btn--icon btn--danger"
            aria-label="刪除這筆字幕"
            title={`刪除字幕（Delete）：${cue.text}`}
            disabled={disabled}
            onClick={() =>
              void deleteCueIds(new Set([cue.id]), `這筆${cueScope(cue) === "INTRO" ? "片頭" : "正片"}字幕`)
            }
          >
            <IconTrash />
          </button>
        </div>
        <button
          type="button"
          className="btn btn--quiet btn--sm"
          aria-label="排除"
          title="排除這筆字幕並保存；不會匯出到 SRT。"
          disabled={busy}
          onClick={() => void setStatus(cue.id, "REJECTED")}
        >
          <IconBan />
          <span className="btn-label">排除</span>
        </button>
        <button
          type="button"
          className="btn btn--secondary btn--sm cue-editor__confirm"
          aria-label={inReviewQueue ? "修改完成、保存並下一筆" : "確認並下一筆"}
          disabled={disabled || overlappingIds.has(cue.id)}
          onClick={confirmAndNext}
        >
          <IconCheck />
          確認並下一筆
          <kbd>Enter</kbd>
        </button>
      </div>
      {isEditableVisualDraft(cue) && (
        <details className="cue-visual-draft-details">
          <summary>畫面情境草稿調整</summary>
          <section className="cue-visual-draft-tools" aria-label="AI 畫面情境草稿工具">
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
            <div className="cue-visual-draft-tools__actions">
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                disabled={busy || !localCorrectionText.trim()}
                onClick={() => void applyLocalVisualCorrection()}
              >
                套用本機修正文案
              </button>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                disabled={busy || !localCorrectionText.trim() || !window.sourceApp.regenerateSubtitleVisualCue}
                onClick={() => void regenerateSelectedVisualDrafts()}
              >
                依指示用附近畫面重新產生（最多 10 筆）
              </button>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                disabled={busy || !canMergePrevious}
                onClick={() => void mergeVisualDraft(previousVisualDraft)}
              >
                與前一筆畫面草稿合併
              </button>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                disabled={busy || !canMergeNext}
                onClick={() => void mergeVisualDraft(nextVisualDraft)}
              >
                與下一筆畫面草稿合併
              </button>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                disabled={busy || cue.text.trim().length < 2 || cue.endMs - cue.startMs < 2}
                onClick={() => void splitVisualDraft()}
              >
                在時間中點拆分
              </button>
            </div>
          </section>
        </details>
      )}
      {(cue.visualSummary ||
        cue.eventSummary ||
        cue.peopleSummary?.length ||
        cue.locationSummary?.length ||
        cue.animalSpecies?.length) && (
        <details className="ai-evidence">
          <summary>AI 判斷依據（請人工核對）</summary>
          <dl>
            {cue.visualSummary && (
              <>
                <dt>畫面</dt>
                <dd>{cue.visualSummary}</dd>
              </>
            )}
            {cue.eventSummary && (
              <>
                <dt>事件</dt>
                <dd>{cue.eventSummary}</dd>
              </>
            )}
            {cue.peopleSummary?.length ? (
              <>
                <dt>人物</dt>
                <dd>{cue.peopleSummary.join("、")}</dd>
              </>
            ) : null}
            {cue.locationSummary?.length ? (
              <>
                <dt>地點</dt>
                <dd>{cue.locationSummary.join("、")}</dd>
              </>
            ) : null}
            {cue.animalSpecies?.length ? (
              <>
                <dt>物種</dt>
                <dd>{cue.animalSpecies.join("、")}</dd>
              </>
            ) : null}
            {cue.speciesExplanation ? (
              <>
                <dt>物種說明</dt>
                <dd>{cue.speciesExplanation}</dd>
              </>
            ) : null}
          </dl>
          <div className="ai-score-row">
            <span>
              主題相關 <strong>{cue.topicRelevanceScore ?? "–"}</strong>
            </span>
            <span>
              聲畫符合 <strong>{cue.transcriptVisualMatchScore ?? "–"}</strong>
            </span>
            <span>
              AI 信心 <strong>{cue.aiConfidence ?? "–"}</strong>
            </span>
          </div>
          {cue.aiWarnings?.length ? (
            <ul>
              {cue.aiWarnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          ) : null}
        </details>
      )}
    </div>
  );
}

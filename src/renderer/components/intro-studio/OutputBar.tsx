import { INTRO_EDIT_MIN_SEGMENT_MS, INTRO_MAX_SEGMENTS, INTRO_MIN_SEGMENT_MS } from "../../../shared/domain";
import { formatDuration } from "../../format";
import { IconClapperboard, IconWarning } from "../../ui/icons";
import type { IntroStudioModel } from "./useIntroStudioModel";

/** Page header actions: Shorts and the page's one primary action. */
export function OutputActions({
  busy,
  introLimitExceeded,
  parsedTargetDurationMs,
  setShowOutput,
  setShowShorts,
  suggestions,
}: Pick<
  IntroStudioModel,
  "busy" | "introLimitExceeded" | "parsedTargetDurationMs" | "setShowOutput" | "setShowShorts" | "suggestions"
>) {
  return (
    <div className="intro-output-actions">
      <button
        className="btn btn--secondary btn--md"
        type="button"
        disabled={busy || suggestions.length === 0}
        onClick={() => setShowShorts(true)}
      >
        製作 Shorts
      </button>
      <button
        className="btn btn--secondary btn--md"
        type="button"
        disabled={busy || !suggestions.length || introLimitExceeded || parsedTargetDurationMs === undefined}
        onClick={() => setShowOutput(true)}
      >
        <IconClapperboard /> 輸出片頭預覽
      </button>
    </div>
  );
}

/** One-line footer note; warnings stay as separate alerts so they are never lost. */
export function OutputNote({
  effectiveTargetDurationMs,
  hasInvalidSegmentDuration,
  introDurationWarning,
  introLimitExceeded,
  outputSegmentMaxMs,
  outputTotalDurationMs,
  suggestions,
  warningSuggestions,
}: Pick<
  IntroStudioModel,
  | "effectiveTargetDurationMs"
  | "hasInvalidSegmentDuration"
  | "introDurationWarning"
  | "introLimitExceeded"
  | "outputSegmentMaxMs"
  | "outputTotalDurationMs"
  | "suggestions"
  | "warningSuggestions"
>) {
  return (
    <div className="intro-output-note">
      <p
        className="ws-note"
        title="輸出頁可選真正 3840 × 2160 MP4；低於 4K 的來源只能等比例升頻，不能恢復原本不存在的細節。"
      >
        {suggestions.length
          ? `${suggestions.length} / ${INTRO_MAX_SEGMENTS} 段 · 實際輸出約 ${formatDuration(outputTotalDurationMs)} / ${formatDuration(effectiveTargetDurationMs)} · 建議每段 ${formatDuration(INTRO_MIN_SEGMENT_MS)}–${formatDuration(outputSegmentMaxMs)} · 本機畫面統計不等於 OpenAI 比對，結果仍需人工確認`
          : "請先分析或手動加入至少一段"}
      </p>
      {warningSuggestions.length > 0 && (
        <p className="intro-note-warning">
          <IconWarning size={14} />有 {warningSuggestions.length}{" "}
          段超出建議長度；只以橘色提醒，預覽與輸出都保留所選時間。
        </p>
      )}
      {introDurationWarning && (
        <p className="intro-note-warning is-duration-warning" role="alert">
          <IconWarning size={14} />
          已超過 3 分鐘，仍可繼續使用；片頭檢看範圍超過 3 分鐘只是警示，不會阻擋預覽。
        </p>
      )}
      {introLimitExceeded && (
        <p className="intro-note-warning" role="status">
          <IconWarning size={14} />
          {hasInvalidSegmentDuration
            ? `片段必須大於 0 秒；目前最小編輯步進為 ${INTRO_EDIT_MIN_SEGMENT_MS / 1000} 秒。`
            : suggestions.length > INTRO_MAX_SEGMENTS
              ? `超過 ${INTRO_MAX_SEGMENTS} 段上限。`
              : "依每段上限截取後，仍超過目前設定的片頭目標時間。"}
        </p>
      )}
    </div>
  );
}

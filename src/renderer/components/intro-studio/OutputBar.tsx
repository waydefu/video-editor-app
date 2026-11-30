import { INTRO_EDIT_MIN_SEGMENT_MS, INTRO_MAX_SEGMENTS, INTRO_MIN_SEGMENT_MS } from "../../../shared/domain";
import { formatDuration } from "../../format";
import type { IntroStudioModel } from "./useIntroStudioModel";

/** Totals, Shorts and output actions. */
export function OutputBar({
  busy,
  effectiveTargetDurationMs,
  hasInvalidSegmentDuration,
  introDurationWarning,
  introLimitExceeded,
  outputSegmentMaxMs,
  outputTotalDurationMs,
  parsedTargetDurationMs,
  setShowOutput,
  setShowShorts,
  suggestions,
  warningSuggestions,
}: Pick<
  IntroStudioModel,
  | "busy"
  | "effectiveTargetDurationMs"
  | "hasInvalidSegmentDuration"
  | "introDurationWarning"
  | "introLimitExceeded"
  | "outputSegmentMaxMs"
  | "outputTotalDurationMs"
  | "parsedTargetDurationMs"
  | "setShowOutput"
  | "setShowShorts"
  | "suggestions"
  | "warningSuggestions"
>) {
  return (
    <div className={`intro-output-bar ${introDurationWarning ? "has-duration-warning" : ""}`}>
      <div>
        <strong>Intro 預覽輸出</strong>
        <span>
          {suggestions.length
            ? `${suggestions.length} / ${INTRO_MAX_SEGMENTS} 段 · 檢看與實際輸出約 ${formatDuration(outputTotalDurationMs)} / ${formatDuration(effectiveTargetDurationMs)} · 建議每段 ${formatDuration(INTRO_MIN_SEGMENT_MS)}–${formatDuration(outputSegmentMaxMs)}`
            : "請先分析或手動加入至少一段"}
        </span>
        <small className="four-k-note">
          輸出頁可選真正 3840 × 2160 MP4；低於 4K 的來源只能等比例升頻，不能恢復原本不存在的細節。
        </small>
        {warningSuggestions.length > 0 && (
          <small className="segment-cap-warning-text">
            有 {warningSuggestions.length} 段超出建議長度；只以橘色提醒，預覽與輸出都保留所選時間。
          </small>
        )}
        {introDurationWarning && (
          <small className="duration-warning-text">片頭檢看範圍已超過 3 分鐘；這是警示，不會阻擋預覽。</small>
        )}
        {introLimitExceeded && (
          <small>
            {hasInvalidSegmentDuration
              ? `片段必須大於 0 秒；目前最小編輯步進為 ${INTRO_EDIT_MIN_SEGMENT_MS / 1000} 秒。`
              : suggestions.length > INTRO_MAX_SEGMENTS
                ? `超過 ${INTRO_MAX_SEGMENTS} 段上限。`
                : "依每段上限截取後，仍超過目前設定的片頭目標時間。"}
          </small>
        )}
      </div>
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
          className="btn btn--primary btn--md"
          type="button"
          disabled={busy || !suggestions.length || introLimitExceeded || parsedTargetDurationMs === undefined}
          onClick={() => setShowOutput(true)}
        >
          產出 Intro 預覽
        </button>
      </div>
    </div>
  );
}

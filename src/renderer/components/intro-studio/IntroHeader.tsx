import type { IntroStudioModel } from "./useIntroStudioModel";

/** Title, loop mode, duration plan and analysis actions. */
export function IntroHeader({
  analyzing,
  applyDurationPlan,
  busy,
  loopMode,
  runAnalysis,
  segmentMaxSecondsText,
  setLoopMode,
  setSegmentMaxSecondsText,
  setTargetDurationText,
  suggestions,
  targetDurationText,
}: Pick<
  IntroStudioModel,
  | "analyzing"
  | "applyDurationPlan"
  | "busy"
  | "loopMode"
  | "runAnalysis"
  | "segmentMaxSecondsText"
  | "setLoopMode"
  | "setSegmentMaxSecondsText"
  | "setTargetDurationText"
  | "suggestions"
  | "targetDurationText"
>) {
  return (
    <div className="intro-studio-header">
      <div className="intro-header-actions">
        <fieldset className="intro-loop-mode" aria-label="片頭播放循環方式">
          <legend>播放方式</legend>
          <label>
            <input
              type="radio"
              name="intro-loop-mode"
              value="ALL"
              checked={loopMode === "ALL"}
              onChange={() => setLoopMode("ALL")}
            />{" "}
            整體循環
          </label>
          <label>
            <input
              type="radio"
              name="intro-loop-mode"
              value="SINGLE"
              checked={loopMode === "SINGLE"}
              onChange={() => setLoopMode("SINGLE")}
            />{" "}
            單段循環
          </label>
        </fieldset>
        <label className="intro-duration-setting">
          <span>片頭最長時間</span>
          <input
            aria-label="片頭最長時間（分鐘:秒數）"
            value={targetDurationText}
            placeholder="1:30"
            disabled={busy}
            onChange={(event) => setTargetDurationText(event.target.value)}
          />
        </label>
        <label className="intro-duration-setting">
          <span>每段最高秒數</span>
          <input
            aria-label="片頭每段最高秒數"
            type="number"
            min="3"
            max="22"
            step="0.5"
            value={segmentMaxSecondsText}
            disabled={busy}
            onChange={(event) => setSegmentMaxSecondsText(event.target.value)}
          />
        </label>
        {!analyzing && (
          <button
            className="btn btn--secondary btn--md"
            type="button"
            disabled={busy}
            onClick={() => void applyDurationPlan()}
          >
            套用上限並均衡
          </button>
        )}
        {!analyzing && (
          <button
            className="btn btn--secondary btn--md"
            type="button"
            disabled={busy}
            onClick={() => void runAnalysis()}
          >
            {suggestions.length ? "套用時間並重新分析" : "開始分析"}
          </button>
        )}
      </div>
    </div>
  );
}

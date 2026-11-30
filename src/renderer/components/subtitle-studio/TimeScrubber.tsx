import { formatDuration } from "../../format";
import { adjacentCue } from "../../subtitle-playback";
import type { SubtitleStudioModel } from "./useSubtitleStudioModel";

/** Playback position, transport buttons and rate. */
export function TimeScrubber({
  activeOverlayCue,
  activeSourcePreview,
  buildIntroPreview,
  buildingPreview,
  cues,
  cursor,
  displayedDurationMs,
  generating,
  introPreview,
  jumpToCue,
  jumpToProjectTime,
  navigationCueId,
  playbackRate,
  playbackScope,
  previewPlaying,
  project,
  returnToCurrentCue,
  scrubberMaximumMs,
  scrubberMinimumMs,
  setPlaybackRate,
  setPreviewError,
  setUseIntroTimelinePreview,
  togglePlayback,
  useIntroTimelinePreview,
  videoRef,
}: Pick<
  SubtitleStudioModel,
  | "activeOverlayCue"
  | "activeSourcePreview"
  | "buildIntroPreview"
  | "buildingPreview"
  | "cues"
  | "cursor"
  | "displayedDurationMs"
  | "generating"
  | "introPreview"
  | "jumpToCue"
  | "jumpToProjectTime"
  | "navigationCueId"
  | "playbackRate"
  | "playbackScope"
  | "previewPlaying"
  | "project"
  | "returnToCurrentCue"
  | "scrubberMaximumMs"
  | "scrubberMinimumMs"
  | "setPlaybackRate"
  | "setPreviewError"
  | "setUseIntroTimelinePreview"
  | "togglePlayback"
  | "useIntroTimelinePreview"
  | "videoRef"
>) {
  return (
    <div className="subtitle-time-scrubber">
      <button type="button" disabled={!activeSourcePreview && !introPreview} onClick={togglePlayback}>
        {previewPlaying ? "❚❚ 暫停" : "▶ 播放"}
      </button>
      <span>
        {useIntroTimelinePreview ? "片頭" : playbackScope === "INTRO" ? "片頭片段" : "正片"} {formatDuration(cursor)} /{" "}
        {formatDuration(displayedDurationMs)}
      </span>
      <label>
        速度
        <select
          aria-label="字幕預覽播放速度"
          value={playbackRate}
          onChange={(event) => {
            const rate = Number(event.target.value);
            setPlaybackRate(rate);
            if (videoRef.current) videoRef.current.playbackRate = rate;
          }}
        >
          <option value="0.5">0.5×</option>
          <option value="0.75">0.75×</option>
          <option value="1">1×</option>
          <option value="1.25">1.25×</option>
          <option value="1.5">1.5×</option>
          <option value="2">2×</option>
        </select>
      </label>
      <input
        aria-label="字幕預覽時間"
        type="range"
        min={scrubberMinimumMs}
        max={Math.max(scrubberMinimumMs + 1, scrubberMaximumMs)}
        step="50"
        value={Math.max(scrubberMinimumMs, Math.min(cursor, scrubberMaximumMs))}
        onChange={(event) => {
          const value = Number(event.target.value);
          jumpToProjectTime(value);
        }}
      />
      <div className="subtitle-review-playback-buttons" role="group" aria-label="字幕預覽定位">
        <button
          type="button"
          aria-label="上一筆字幕"
          disabled={(!activeSourcePreview && !introPreview) || !adjacentCue(cues, playbackScope, navigationCueId, -1)}
          onClick={() => {
            const target = adjacentCue(cues, playbackScope, navigationCueId, -1);
            if (target) jumpToCue(target);
          }}
        >
          上一筆字幕
        </button>
        <button
          type="button"
          aria-label="下一筆字幕"
          disabled={(!activeSourcePreview && !introPreview) || !adjacentCue(cues, playbackScope, navigationCueId, 1)}
          onClick={() => {
            const target = adjacentCue(cues, playbackScope, navigationCueId, 1);
            if (target) jumpToCue(target);
          }}
        >
          下一筆字幕
        </button>
        <button
          type="button"
          aria-label="倒退兩秒"
          disabled={!activeSourcePreview && !introPreview}
          onClick={() => jumpToProjectTime(cursor - 2_000)}
        >
          −2 秒
        </button>
        <button
          type="button"
          aria-label="前進兩秒"
          disabled={!activeSourcePreview && !introPreview}
          onClick={() => jumpToProjectTime(cursor + 2_000)}
        >
          +2 秒
        </button>
        <button type="button" aria-label="回到目前字幕" disabled={!activeOverlayCue} onClick={returnToCurrentCue}>
          回到目前字幕
        </button>
      </div>
      <div className="subtitle-preview-mode">
        {project.introSegments.length > 0 && (
          <button
            type="button"
            disabled={buildingPreview || generating}
            onClick={() =>
              introPreview
                ? setUseIntroTimelinePreview((current) => !current)
                : void buildIntroPreview().catch((reason: unknown) =>
                    setPreviewError(reason instanceof Error ? reason.message : String(reason)),
                  )
            }
          >
            {useIntroTimelinePreview ? "改看單筆來源" : introPreview ? "播放片頭 480P" : "建立片頭 480P"}
          </button>
        )}
      </div>
    </div>
  );
}

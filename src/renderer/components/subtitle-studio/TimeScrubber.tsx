import { useEffect, useState } from "react";
import { formatDuration } from "../../format";
import { adjacentCue } from "../../subtitle-playback";
import {
  IconClapperboard,
  IconLocateFixed,
  IconPause,
  IconPlay,
  IconRepeat,
  IconSkipBack,
  IconSkipForward,
  IconType,
} from "../../ui/icons";
import { userErrorMessage } from "../../user-error";
import { cueScope } from "./helpers";
import { StylePanel } from "./StylePanel";
import type { SubtitleStudioModel } from "./useSubtitleStudioModel";

/** Transport under the viewer: seek bar, −2s／+2s, previous／next cue, loop, rate and the style popover. */
export function TimeScrubber({
  activeOverlayCue,
  activeSourcePreview,
  buildIntroPreview,
  buildingPreview,
  busy,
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
  saveStyle,
  scrubberMaximumMs,
  scrubberMinimumMs,
  selected,
  setPlaybackRate,
  setPreviewError,
  setSubtitleStyle,
  setUseIntroTimelinePreview,
  subtitleStyle,
  togglePlayback,
  useIntroTimelinePreview,
  videoRef,
}: Pick<
  SubtitleStudioModel,
  | "activeOverlayCue"
  | "activeSourcePreview"
  | "buildIntroPreview"
  | "buildingPreview"
  | "busy"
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
  | "saveStyle"
  | "scrubberMaximumMs"
  | "scrubberMinimumMs"
  | "selected"
  | "setPlaybackRate"
  | "setPreviewError"
  | "setSubtitleStyle"
  | "setUseIntroTimelinePreview"
  | "subtitleStyle"
  | "togglePlayback"
  | "useIntroTimelinePreview"
  | "videoRef"
>) {
  const [loopCue, setLoopCue] = useState(false);
  const canPlay = Boolean(activeSourcePreview || introPreview);
  const previous = adjacentCue(cues, playbackScope, navigationCueId, -1);
  const next = adjacentCue(cues, playbackScope, navigationCueId, 1);

  // Loop the current cue: when playback runs past its end, jump back to its start and keep playing.
  // The cursor only updates a few times a second, so the loop can overshoot by a fraction of a second.
  useEffect(() => {
    if (!loopCue || !previewPlaying || !selected || cueScope(selected) !== playbackScope) return;
    if (cursor < selected.endMs) return;
    jumpToProjectTime(selected.startMs, playbackScope);
    void videoRef.current?.play().catch(() => undefined);
  }, [loopCue, previewPlaying, selected?.id, selected?.startMs, selected?.endMs, cursor, playbackScope]);

  return (
    <div className="subtitle-time-scrubber">
      <input
        className="subtitle-time-scrubber__seek"
        aria-label="字幕預覽時間"
        type="range"
        min={scrubberMinimumMs}
        max={Math.max(scrubberMinimumMs + 1, scrubberMaximumMs)}
        step="50"
        value={Math.max(scrubberMinimumMs, Math.min(cursor, scrubberMaximumMs))}
        onChange={(event) => jumpToProjectTime(Number(event.target.value))}
      />
      <div className="subtitle-time-scrubber__row">
        <span className="subtitle-time-scrubber__clock">
          <strong>{formatDuration(cursor)}</strong>
          <small>
            {useIntroTimelinePreview ? "片頭" : playbackScope === "INTRO" ? "片頭片段" : "正片"} /{" "}
            {formatDuration(displayedDurationMs)}
          </small>
        </span>
        <div className="subtitle-review-playback-buttons" role="group" aria-label="字幕預覽定位">
          <button
            type="button"
            className="btn btn--quiet btn--sm"
            aria-label="倒退兩秒"
            disabled={!canPlay}
            onClick={() => jumpToProjectTime(cursor - 2_000)}
          >
            −2 秒
          </button>
          <button
            type="button"
            className="btn btn--quiet btn--sm btn--icon"
            aria-label="上一筆字幕"
            title="上一筆字幕"
            disabled={!canPlay || !previous}
            onClick={() => previous && jumpToCue(previous)}
          >
            <IconSkipBack />
          </button>
          <button
            type="button"
            className="btn btn--secondary btn--icon subtitle-play-button"
            aria-label={previewPlaying ? "暫停" : "播放"}
            title={previewPlaying ? "暫停（空白鍵）" : "播放（空白鍵）"}
            disabled={!canPlay}
            onClick={togglePlayback}
          >
            {previewPlaying ? <IconPause /> : <IconPlay />}
          </button>
          <button
            type="button"
            className="btn btn--quiet btn--sm btn--icon"
            aria-label="下一筆字幕"
            title="下一筆字幕"
            disabled={!canPlay || !next}
            onClick={() => next && jumpToCue(next)}
          >
            <IconSkipForward />
          </button>
          <button
            type="button"
            className="btn btn--quiet btn--sm"
            aria-label="前進兩秒"
            disabled={!canPlay}
            onClick={() => jumpToProjectTime(cursor + 2_000)}
          >
            +2 秒
          </button>
        </div>
        <div className="subtitle-time-scrubber__right">
          <button
            type="button"
            className="btn btn--quiet btn--sm btn--icon"
            aria-label="回到目前字幕"
            title="回到目前字幕：列表捲回播放中的那一筆"
            disabled={!activeOverlayCue}
            onClick={returnToCurrentCue}
          >
            <IconLocateFixed />
          </button>
          <button
            type="button"
            className={`btn btn--quiet btn--sm btn--icon${loopCue ? " is-on" : ""}`}
            aria-label="循環目前字幕"
            aria-pressed={loopCue}
            title="循環播放目前這一筆字幕"
            disabled={!canPlay || !selected}
            onClick={() => setLoopCue((on) => !on)}
          >
            <IconRepeat />
          </button>
          <select
            className="subtitle-rate"
            aria-label="字幕預覽播放速度"
            title="播放速度"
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
          <details className="subtitle-style-pop">
            <summary
              className="btn btn--quiet btn--sm btn--icon"
              aria-label="字幕格式與片頭預覽"
              title="字幕格式與片頭預覽"
            >
              <IconType />
            </summary>
            <div className="subtitle-pop-body">
              <StylePanel
                busy={busy}
                saveStyle={saveStyle}
                setSubtitleStyle={setSubtitleStyle}
                subtitleStyle={subtitleStyle}
              />
              {project.introSegments.length > 0 && (
                <button
                  type="button"
                  className="btn btn--secondary btn--sm"
                  aria-label={
                    useIntroTimelinePreview ? "改看單筆來源" : introPreview ? "播放片頭 480P" : "建立片頭 480P"
                  }
                  disabled={buildingPreview || generating}
                  onClick={() =>
                    introPreview
                      ? setUseIntroTimelinePreview((current) => !current)
                      : void buildIntroPreview().catch((reason: unknown) => setPreviewError(userErrorMessage(reason)))
                  }
                >
                  <IconClapperboard />
                  <span>
                    {useIntroTimelinePreview ? "改看單筆來源" : introPreview ? "播放片頭 480P" : "建立片頭 480P"}
                  </span>
                </button>
              )}
            </div>
          </details>
        </div>
      </div>
    </div>
  );
}

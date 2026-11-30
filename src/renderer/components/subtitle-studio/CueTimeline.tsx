import type { MouseEvent } from "react";
import { formatDuration } from "../../format";
import { cueScope, statusLabel } from "./helpers";
import type { SubtitleStudioModel } from "./useSubtitleStudioModel";

/** "0:05" style ruler label; formatDuration(0) would print a dash. */
const tickLabel = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
const TICK_STEPS_S = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];

/**
 * Cue blocks on the playback scope's time axis, coloured by review status. Click a block to select
 * it and jump there; click empty track to seek. (No waveform and no edge dragging: neither exists in
 * the studio, trimming stays in the cue editor.)
 */
export function CueTimeline({
  cues,
  cursor,
  displayedDurationMs,
  jumpToCue,
  jumpToProjectTime,
  playbackScope,
  selected,
}: Pick<
  SubtitleStudioModel,
  "cues" | "cursor" | "displayedDurationMs" | "jumpToCue" | "jumpToProjectTime" | "playbackScope" | "selected"
>) {
  const duration = Math.max(1, displayedDurationMs);
  const pct = (ms: number) => `${Math.max(0, Math.min(100, (ms / duration) * 100))}%`;
  const scoped = cues.filter((cue) => cueScope(cue) === playbackScope);
  const stepMs = (TICK_STEPS_S.find((step) => duration / 1000 / step <= 12) ?? 3600) * 1000;
  const ticks = Array.from({ length: Math.floor(duration / stepMs) + 1 }, (_, i) => i * stepMs);
  const seek = (event: MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width > 0) jumpToProjectTime(((event.clientX - rect.left) / rect.width) * duration);
  };
  return (
    <section className="subtitle-timeline" aria-label="字幕時間軸">
      <header>
        <h2>時間軸</h2>
        <small>點字幕方塊選取並跳到該筆；點空白處定位</small>
        <span className="subtitle-timeline__legend" aria-hidden="true">
          <i className="is-confirmed" />
          已確認
          <i className="is-draft" />
          待確認
          <i className="is-rejected" />
          已排除
        </span>
      </header>
      <div className="subtitle-timeline__track" onClick={seek}>
        <div className="subtitle-timeline__ruler" aria-hidden="true">
          {ticks.map((tick) => (
            <span key={tick} style={{ left: pct(tick) }}>
              {tickLabel(tick)}
            </span>
          ))}
        </div>
        <div className="subtitle-timeline__cues">
          {scoped.map((cue) => (
            <button
              type="button"
              key={cue.id}
              className={`subtitle-timeline__block status-${cue.reviewStatus ?? "CONFIRMED"}${
                cue.id === selected?.id ? " is-selected" : ""
              }`}
              style={{ left: pct(cue.startMs), width: `max(3px, calc(${pct(cue.endMs)} - ${pct(cue.startMs)}))` }}
              data-label={cue.text}
              aria-label={`時間軸字幕 ${cue.text}（${statusLabel(cue.reviewStatus)}）`}
              title={`${formatDuration(cue.startMs)} · ${cue.text}`}
              onClick={(event) => {
                event.stopPropagation();
                jumpToCue(cue);
              }}
            />
          ))}
        </div>
        <i className="subtitle-timeline__playhead" style={{ left: pct(cursor) }} aria-hidden="true" />
      </div>
    </section>
  );
}

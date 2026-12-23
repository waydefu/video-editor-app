import { useEffect, useMemo, type ReactNode } from "react";
import type { ProjectManifest } from "../../../shared/domain";
import { useFilm, type FilmClock } from "../../film/film-clock";
import { clipIndexAt, filmClips, type TimelineOverviewModel } from "../../film/film-model";
import { FilmStage } from "../../film/FilmStage";
import { formatMinuteSecondInput } from "../../format";
import { shortcutKey } from "../../film/shortcuts";
import { IconMaximize, IconPause, IconPlay, IconSkipBack, IconSkipForward } from "../../ui/icons";

interface FilmViewerProps {
  project: ProjectManifest;
  film: TimelineOverviewModel;
  clock: FilmClock;
  selectedAssetId: string;
  /** The clip under the playhead changed because the film was played or the playhead moved. */
  onClipReached(assetId: string): void;
  onEnlarge(): void;
  /** Tools of the selected clip, below the transport. */
  children?: ReactNode;
}

function FilmBar({ film, clock }: { film: TimelineOverviewModel; clock: FilmClock }) {
  const timeMs = useFilm(clock, (state) => Math.round(state.timeMs / 50) * 50);
  const total = Math.max(1, film.totalMs);
  return (
    <div className="film-bar" style={{ "--at": `${Math.min(100, (timeMs / total) * 100)}%` } as React.CSSProperties}>
      <div className="film-bar__clips" aria-hidden="true">
        {filmClips(film).map((clip) => (
          <i
            key={clip.key}
            style={{
              left: `${(clip.startMs / total) * 100}%`,
              width: `${((clip.endMs - clip.startMs) / total) * 100}%`,
            }}
          />
        ))}
      </div>
      <input
        type="range"
        aria-label="播放進度"
        aria-valuetext={formatMinuteSecondInput(timeMs)}
        min={0}
        max={total}
        step={50}
        value={Math.min(timeMs, total)}
        onChange={(event) => clock.seek(Number(event.target.value))}
      />
    </div>
  );
}

function FilmTime({ film, clock }: { film: TimelineOverviewModel; clock: FilmClock }) {
  const tenths = useFilm(clock, (state) => Math.floor(state.timeMs / 100));
  return (
    <span className="sw-timecode" aria-label="目前時間">
      <b>{formatMinuteSecondInput(tenths * 100)}</b> / {formatMinuteSecondInput(film.totalMs)}
    </span>
  );
}

/** Center of 剪輯: the whole film, played from the preview copies, with the selected clip's tools under it. */
export function FilmViewer({
  project,
  film,
  clock,
  selectedAssetId,
  onClipReached,
  onEnlarge,
  children,
}: FilmViewerProps) {
  const clips = useMemo(() => filmClips(film), [film]);
  const playing = useFilm(clock, (state) => state.playing);
  const index = useFilm(clock, (state) => clipIndexAt(clips, state.timeMs));
  // Listens to the playhead itself, not to the clip it is over: when the film is edited under a resting playhead,
  // the selection must stay on the clip that was edited.
  useEffect(
    () =>
      clock.subscribe(() => {
        const { timeMs, peek } = clock.get();
        const assetId = clips[clipIndexAt(clips, timeMs)]?.assetId;
        if (!peek && assetId && assetId !== selectedAssetId) onClipReached(assetId);
      }),
    [clock, clips, selectedAssetId, onClipReached],
  );
  // The film became shorter than the position (a clip was removed or trimmed).
  useEffect(() => {
    if (clock.get().timeMs > film.totalMs) clock.seek(Math.max(0, film.totalMs - 1));
  }, [clock, film.totalMs]);
  useEffect(() => () => clock.pause(), [clock]);

  const step = (delta: -1 | 1) => {
    const { timeMs } = clock.get();
    const current = clips[index];
    // Like every player: back goes to the start of this clip first.
    const target = delta < 0 && current && timeMs - current.startMs > 1_000 ? current : clips[index + delta];
    if (target) clock.seek(target.startMs);
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (shortcutKey(event) !== " ") return;
      event.preventDefault();
      clock.toggle(film.totalMs);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [clock, film.totalMs]);

  return (
    <section className="sw-viewer" aria-label="預覽">
      {clips.length ? (
        <FilmStage project={project} film={film} clips={clips} clock={clock} />
      ) : (
        <div className="film-stage">
          <p className="film-message">把素材放進影片後，會在這裡連續播放。</p>
        </div>
      )}
      <div className="sw-viewer__transport">
        <FilmBar film={film} clock={clock} />
        <div className="sw-viewer__controls">
          <FilmTime film={film} clock={clock} />
          <div className="sw-viewer__buttons">
            <button
              className="btn btn--quiet btn--icon"
              type="button"
              title="上一段"
              aria-label="上一段"
              disabled={!clips.length}
              onClick={() => step(-1)}
            >
              <IconSkipBack />
            </button>
            <button
              className="sw-play"
              type="button"
              title={playing ? "暫停（空白鍵）" : "播放整支影片（空白鍵）"}
              aria-label={playing ? "暫停" : "播放"}
              disabled={!clips.length}
              onClick={() => clock.toggle(film.totalMs)}
            >
              {playing ? <IconPause /> : <IconPlay />}
            </button>
            <button
              className="btn btn--quiet btn--icon"
              type="button"
              title="下一段"
              aria-label="下一段"
              disabled={index >= clips.length - 1}
              onClick={() => step(1)}
            >
              <IconSkipForward />
            </button>
          </div>
          <button
            className="btn btn--quiet btn--sm sw-viewer__enlarge"
            type="button"
            title="放大檢視這一段（剪掉中間、局部放大）"
            onClick={onEnlarge}
          >
            <IconMaximize />
            放大檢視
          </button>
        </div>
      </div>
      {children}
    </section>
  );
}

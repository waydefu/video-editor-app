import { useEffect, useMemo, useRef, useState } from "react";
import {
  type BgmTrack,
  type InsertionAudioPlanItem,
  type ProjectManifest,
  type SourceAsset,
  type SubtitleCue,
  type SubtitlePreviewStyle,
} from "../../shared/domain";
import { buildInsertionAudioPlan, photoSoundDelayMs } from "../../shared/insertion-audio-plan";
import { resolveCueSubtitleWrapLimit, resolveSubtitleCuePosition, wrapSubtitleText } from "../../shared/subtitle-text";
import { buildOverlayStyle } from "../components/subtitle-studio/cue-operations";
import { DEFAULT_STYLE } from "../components/subtitle-studio/helpers";
import { useFilm, type FilmClock, type FilmPeek } from "./film-clock";
import { clipIndexAt, type FilmClip, type OverviewBlock, type TimelineOverviewModel } from "./film-model";
import { FrameAt } from "./FrameAt";
import { useProxyUrl, useThumbnailUrl } from "./media-urls";
import { playMainStartCue } from "./start-cue";
import { StartCardPicture, useStartCardLayer } from "./StartCardPicture";
import { useSoundUrls } from "./sound-urls";

const clampVolume = (percent: number) => Math.max(0, Math.min(1, percent / 100));
/** Media elements report time in coarse steps; only a clear difference is worth a seek. */
const PLAYING_DRIFT_S = 0.3;
const PAUSED_DRIFT_S = 0.02;

function place(player: HTMLMediaElement, seconds: number, tolerance: number): void {
  if (Math.abs(player.currentTime - seconds) > tolerance) player.currentTime = seconds;
}

function start(player: HTMLMediaElement): void {
  if (!player.paused) return;
  // jsdom returns nothing from play(); a refused start is retried on the next frame.
  void player.play()?.catch(() => undefined);
}

interface Layer {
  clip: FilmClip;
  asset?: SourceAsset;
  element?: HTMLElement;
  failed?: boolean;
}

/** One clip's picture. The clip on screen and the next one are both mounted, so the cut does not wait for loading. */
function ClipLayer({
  layer,
  cardBackground,
  current,
  onError,
}: {
  layer: Layer;
  /** The source behind the text when this is the start card. */
  cardBackground?: SourceAsset;
  current: boolean;
  onError(message: string | undefined): void;
}) {
  const { url, error } = useProxyUrl(layer.asset);
  const poster = useThumbnailUrl(url ? undefined : layer.asset);
  const cardLayer = useStartCardLayer(layer.clip.card?.options);
  layer.failed = Boolean(error) || !layer.asset;
  useEffect(() => {
    onError(error);
  }, [error]);
  const register = (element: HTMLElement | null) => {
    layer.element = element ?? undefined;
  };
  if (layer.clip.card)
    return (
      <div ref={register} className="film-layer">
        <StartCardPicture
          card={layer.clip.card.options}
          layer={cardLayer}
          background={cardBackground}
          backgroundMs={layer.clip.card.background?.atMs ?? 0}
        />
      </div>
    );
  if (!layer.asset || (!url && !current)) return null;
  // The first time, making the small copy of a long video takes a while.
  if (!url)
    return (
      <>
        {poster && <img className="film-layer" src={poster} alt="" />}
        {!error && (
          <p className="film-message is-waiting" role="status">
            正在準備預覽…
          </p>
        )}
      </>
    );
  return layer.asset.kind === "IMAGE" ? (
    <img ref={register} className="film-layer" src={url} alt={layer.asset.fileName} />
  ) : (
    <video
      ref={register}
      className="film-layer"
      src={url}
      preload="auto"
      playsInline
      aria-label={`素材預覽 ${layer.asset.fileName}`}
    />
  );
}

function PeekLayer({ asset, peek }: { asset?: SourceAsset; peek: FilmPeek }) {
  const { url } = useProxyUrl(asset);
  return url && asset?.kind === "IMAGE" ? (
    <img className="film-layer is-peek" src={url} alt={asset.fileName} />
  ) : (
    <FrameAt className="film-layer is-peek" url={url} atMs={peek.sourceMs} />
  );
}

/** The look chosen in 字幕; read again whenever the film is shown, so a change made there is picked up. */
function useSubtitleStyle(): SubtitlePreviewStyle {
  const [style, setStyle] = useState<SubtitlePreviewStyle>(DEFAULT_STYLE);
  useEffect(() => {
    let active = true;
    window.sourceApp
      .getUserPreferences()
      .then((preferences) => active && preferences.subtitlePreviewStyle && setStyle(preferences.subtitlePreviewStyle))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  return style;
}

function Caption({ film, cues, clock }: { film: TimelineOverviewModel; cues: SubtitleCue[]; clock: FilmClock }) {
  const style = useSubtitleStyle();
  const shown = useFilm(clock, ({ timeMs, peek }) =>
    peek
      ? undefined
      : film.cues.find((cue) => cue.status === "CONFIRMED" && timeMs >= cue.startMs && timeMs < cue.endMs)?.key,
  );
  const cue = shown === undefined ? undefined : cues.find((item) => item.id === shown);
  if (!cue) return null;
  const position = resolveSubtitleCuePosition(cue.position, style.verticalPositionPercent, 854, 480);
  const lines = wrapSubtitleText(
    cue.text,
    resolveCueSubtitleWrapLimit(cue.lineWidthChars, style.maxCharactersPerLine, cue.text),
  );
  return (
    <div className="subtitle-overlay-preview film-caption" style={buildOverlayStyle(position, style, 100 / 480)}>
      {lines.join("\n")}
    </div>
  );
}

/** Loudness of the clip's own sound at a moment of its source. */
function originalVolume(layer: Layer, sourceMs: number, sourcePercent: number, own?: InsertionAudioPlanItem) {
  const gates = own ? own.gates : layer.asset?.mainAudioGates;
  if (gates?.original === false) return 0;
  const segment = layer.asset?.volumeSegments?.find((item) => sourceMs >= item.startMs && sourceMs < item.endMs);
  return clampVolume(((segment?.volumePercent ?? 100) * sourcePercent) / 100);
}

function musicVolume(track: BgmTrack, block: OverviewBlock, timeMs: number): number {
  const fadeIn = track.fadeInMs ? (timeMs - block.startMs) / track.fadeInMs : 1;
  const fadeOut = track.fadeOutMs ? (block.endMs - timeMs) / track.fadeOutMs : 1;
  return clampVolume(track.volumePercent * Math.max(0, Math.min(1, fadeIn, fadeOut)));
}

export interface FilmStageProps {
  project: ProjectManifest;
  film: TimelineOverviewModel;
  clips: FilmClip[];
  clock: FilmClock;
}

/**
 * Plays the finished film from the small preview copies: cuts, cross-fades, clip volume, music, photo sound and
 * confirmed subtitles. The picture's own clock leads; everything else follows it. Colour, zoom, ducking and
 * loudness are only applied by the real output.
 */
export function FilmStage({ project, film, clips, clock }: FilmStageProps) {
  const sounds = useSoundUrls();
  const assets = useMemo(() => new Map(project.sources.map((asset) => [asset.id, asset] as const)), [project.sources]);
  // Intro clips and insertions carry their own music, photo sound and switches.
  const ownAudio = useMemo(
    () =>
      new Map(
        buildInsertionAudioPlan(project, { purpose: "CONCAT", prependIntro: true }).items.map((item) => [
          item.instanceId,
          item,
        ]),
      ),
    [project],
  );
  const index = useFilm(clock, ({ timeMs }) => clipIndexAt(clips, timeMs));
  const peek = useFilm(clock, (state) => state.peek);
  const playing = useFilm(clock, (state) => state.playing);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});

  // The previous clip stays for its cross-fade, the next one loads ahead.
  const layers = useRef(new Map<string, Layer>());
  const mounted = [index - 1, index, index + 1].flatMap((position) => {
    const clip = clips[position];
    if (!clip) return [];
    const layer = layers.current.get(clip.key) ?? { clip };
    layer.clip = clip;
    layer.asset = assets.get(clip.sourceId);
    layers.current.set(clip.key, layer);
    return [layer];
  });
  for (const key of layers.current.keys())
    if (!mounted.some((layer) => layer.clip.key === key)) layers.current.delete(key);

  const music = useRef(new Map<string, HTMLAudioElement>());
  const ownMusic = useRef<HTMLAudioElement>(null);
  const photoSound = useRef<HTMLAudioElement>(null);
  const activeAudio = clips[index]?.audioInstanceId ? ownAudio.get(clips[index].audioInstanceId!) : undefined;
  const ownTrack = activeAudio?.bgmEnabled
    ? project.bgmTracks.find((track) => track.id === activeAudio.bgmTrackId)
    : undefined;

  /** Puts every element where the film is; returns the film time the leading picture is really at. */
  const sync = (timeMs: number, running: boolean, elapsedMs: number): number => {
    const position = clipIndexAt(clips, timeMs);
    const active = clips[position];
    if (!active) return timeMs;
    const tolerance = running ? PLAYING_DRIFT_S : PAUSED_DRIFT_S;
    let next = timeMs;
    let waiting = false;
    for (const layer of layers.current.values()) {
      const { clip, element } = layer;
      const leading = clip === active;
      const showing = timeMs >= clip.startMs && timeMs < clip.endMs;
      const before = clips[position - 1];
      const fade =
        leading && before && before.endMs > active.startMs && timeMs < before.endMs
          ? (timeMs - active.startMs) / (before.endMs - active.startMs)
          : 1;
      if (element) {
        element.style.opacity = leading ? String(fade) : showing ? "1" : "0";
        element.style.zIndex = leading ? "2" : "1";
      }
      if (layer.asset?.kind !== "VIDEO") {
        if (leading && running) next = timeMs + elapsedMs;
        continue;
      }
      const video = element as HTMLVideoElement | undefined;
      if (!video) {
        // A clip that cannot be shown must not stop the film.
        if (leading && layer.failed) next = timeMs + elapsedMs;
        else if (leading) waiting = true;
        continue;
      }
      const sourceMs = clip.sourceInMs + timeMs - clip.startMs;
      if (!showing && !leading) {
        video.pause();
        if (timeMs < clip.startMs) place(video, clip.sourceInMs / 1000, PAUSED_DRIFT_S);
        continue;
      }
      const own = clip.audioInstanceId ? ownAudio.get(clip.audioInstanceId) : undefined;
      const volume = originalVolume(layer, sourceMs, project.sourceAudioVolumePercent ?? 100, own);
      video.volume = volume * (leading ? fade : 1 - fade);
      if (!leading && running && !video.paused) continue;
      if (!running) {
        video.pause();
        if (video.readyState > 0) place(video, sourceMs / 1000, tolerance);
        continue;
      }
      if (video.ended) {
        next = timeMs + elapsedMs;
        continue;
      }
      if (video.paused || video.seeking || video.readyState < 3) {
        if (video.paused && video.readyState > 0) place(video, sourceMs / 1000, 0.05);
        start(video);
        waiting = leading;
        continue;
      }
      if (leading) {
        const actual = clip.startMs + video.currentTime * 1000 - clip.sourceInMs;
        // The user moved the playhead: bring the picture there instead of following it.
        if (Math.abs(actual - timeMs) > PLAYING_DRIFT_S * 1000 + elapsedMs) video.currentTime = sourceMs / 1000;
        else next = Math.max(timeMs, actual);
      }
    }

    const audible = running && !waiting;
    const allowMusic = assets.get(active.sourceId)?.mainAudioGates?.bgm !== false || active.audioInstanceId;
    for (const block of film.bgm) {
      const player = music.current.get(block.key);
      const track = project.bgmTracks.find((item) => item.id === block.key);
      if (!player || !track) continue;
      if (!audible || timeMs < block.startMs || timeMs >= block.endMs) {
        player.pause();
        continue;
      }
      player.volume = allowMusic ? musicVolume(track, block, timeMs) : 0;
      place(player, (track.sourceInMs + timeMs - block.startMs) / 1000, PLAYING_DRIFT_S);
      start(player);
    }
    if (ownMusic.current && ownTrack) {
      const from = activeAudio?.bgmSourcePositionMs ?? ownTrack.sourceInMs;
      place(ownMusic.current, (from + timeMs - active.startMs) / 1000, PLAYING_DRIFT_S);
      if (audible) start(ownMusic.current);
      else ownMusic.current.pause();
    }
    return waiting ? timeMs : next;
  };
  const latestSync = useRef(sync);
  latestSync.current = sync;

  useEffect(() => {
    let frame = 0;
    let last = performance.now();
    const step = (now: number) => {
      const elapsed = Math.min(250, now - last);
      last = now;
      const state = clock.get();
      if (state.playing) {
        const next = latestSync.current(state.timeMs, true, elapsed);
        // `sync` may have waited while the user moved the playhead; only move on from where this frame started.
        if (clock.get() === state && next !== state.timeMs) clock.advance(Math.min(next, film.totalMs));
        if (next >= film.totalMs - 20) clock.pause();
      }
      frame = requestAnimationFrame(step);
    };
    if (playing) frame = requestAnimationFrame(step);
    // Paused: line everything up once per change instead of on every frame.
    const align = () => {
      if (!clock.get().playing) latestSync.current(clock.get().timeMs, false, 0);
    };
    align();
    const unsubscribe = clock.subscribe(align);
    // A picture that finishes loading while paused has not been placed yet.
    const settle = playing ? 0 : window.setInterval(align, 250);
    return () => {
      cancelAnimationFrame(frame);
      unsubscribe();
      window.clearInterval(settle);
    };
  }, [clock, playing, film.totalMs]);

  const soundAtMs = (() => {
    const clip = clips[index];
    if (!clip) return 0;
    const delayMs = activeAudio
      ? (activeAudio.sfxDelayMs ?? 0)
      : photoSoundDelayMs(project, clip.endMs - clip.startMs, project.timelineTransitionSeconds * 1000);
    // The next clip takes over the moment this one starts to fade out, so the latest sound starts just before it.
    const next = clips[index + 1];
    return delayMs ? Math.min(clip.startMs + delayMs, next ? next.startMs - 50 : Infinity) : 0;
  })();
  const soundDue = useFilm(clock, ({ timeMs }) => timeMs >= soundAtMs);
  // The shutter belongs to the moment a photo appears (plus the chosen delay), not to every redraw.
  const photoSoundKey = (() => {
    const clip = clips[index];
    const asset = clip && assets.get(clip.sourceId);
    if (!playing || !soundDue || asset?.kind !== "IMAGE") return undefined;
    const enabled = activeAudio
      ? activeAudio.sfxEnabled
      : asset.photoSoundEnabled !== false && asset.mainAudioGates?.sfx !== false;
    return enabled ? clip.key : undefined;
  })();
  useEffect(() => {
    const player = photoSound.current;
    if (!player || !photoSoundKey) return;
    player.volume = clampVolume(activeAudio?.sfxVolumePercent ?? 70);
    player.currentTime = 0;
    start(player);
  }, [photoSoundKey]);
  // Not tied to the photo: like in the export, a longer sound goes on over the next clip.
  useEffect(() => {
    if (!playing) photoSound.current?.pause();
  }, [playing]);

  const startCue = Boolean(playing && clips[index]?.textLines && project.mainStartCue.enabled);
  useEffect(() => {
    if (startCue) playMainStartCue(project.mainStartCue.durationMs);
  }, [startCue]);

  useEffect(() => {
    if (ownMusic.current) ownMusic.current.volume = clampVolume(activeAudio?.bgmVolumePercent ?? 28);
  }, [activeAudio?.instanceId, activeAudio?.bgmVolumePercent, ownTrack?.id]);

  const current = clips[index];
  const error = !peek && current ? errors[current.key] : undefined;
  return (
    <div className="film-stage" onClick={() => clock.toggle(film.totalMs)}>
      <div className="film-frame">
        {mounted.map((layer) => (
          <ClipLayer
            key={layer.clip.key}
            layer={layer}
            cardBackground={assets.get(layer.clip.card?.background?.assetId ?? "")}
            current={!peek && layer.clip === clips[index]}
            onError={(message) => setErrors((known) => ({ ...known, [layer.clip.key]: message }))}
          />
        ))}
        {peek && <PeekLayer key={peek.assetId} asset={assets.get(peek.assetId)} peek={peek} />}
        <Caption film={film} cues={project.subtitleCues} clock={clock} />
      </div>
      {error && (
        <p className="film-message" role="alert">
          {error}
        </p>
      )}
      {film.bgm.map((block) => (
        <audio
          key={block.key}
          ref={(element) => {
            if (element) music.current.set(block.key, element);
            else music.current.delete(block.key);
          }}
          src={sounds.bgm(block.key)}
          preload="metadata"
        />
      ))}
      <audio ref={photoSound} src={sounds.photo} preload="auto" />
      {ownTrack && <audio key={activeAudio!.instanceId} ref={ownMusic} src={sounds.bgm(ownTrack.id)} preload="auto" />}
    </div>
  );
}

import { useEffect, useState, type RefObject } from "react";
import type { PreviewRange, SourceAsset } from "../../../shared/domain";
import { DEFAULT_IMAGE_DURATION_MS } from "../../../shared/domain";
import { formatMinuteSecondInput } from "../../format";
import { IconChevronLeft, IconChevronRight, IconMaximize, IconPanelRight, IconPause, IconPlay } from "../../ui/icons";
import { userErrorMessage } from "../../user-error";

interface ClipViewerProps {
  asset: SourceAsset;
  videoRef: RefObject<HTMLVideoElement | null>;
  range?: PreviewRange;
  originalMuted: boolean;
  /** Set by the card's play button: start playback as soon as the preview is ready. */
  autoPlay: boolean;
  onAutoPlayHandled(): void;
  inspectorOpen: boolean;
  onToggleInspector(): void;
  hasPrevious: boolean;
  hasNext: boolean;
  onStep(delta: -1 | 1): void;
  onEnlarge(): void;
}

/** Wait before asking for a proxy so arrowing through the grid does not start a transcode per card. */
const PREVIEW_DELAY_MS = 200;

/**
 * Center column of 01 素材: plays the selected clip with the same preview files the enlarge dialog uses
 * (VIDEO_PROXY / IMAGE_PREVIEW), restricted to the clip's IN/OUT.
 */
export function ClipViewer({
  asset,
  videoRef,
  range,
  originalMuted,
  autoPlay,
  onAutoPlayHandled,
  inspectorOpen,
  onToggleInspector,
  hasPrevious,
  hasNext,
  onStep,
  onEnlarge,
}: ClipViewerProps) {
  const isVideo = asset.kind === "VIDEO";
  const [previewUrl, setPreviewUrl] = useState<string>();
  const [posterUrl, setPosterUrl] = useState<string>();
  const [error, setError] = useState<string>();
  const [playing, setPlaying] = useState(false);
  const [currentMs, setCurrentMs] = useState(0);
  const durationMs = asset.mediaInfo?.durationMs ?? 0;

  useEffect(() => {
    setPreviewUrl(undefined);
    setError(undefined);
    setPlaying(false);
    setCurrentMs(range?.inMs ?? 0);
    const variant = isVideo ? "VIDEO_PROXY" : "IMAGE_PREVIEW";
    let active = true;
    let completed = false;
    const timer = window.setTimeout(() => {
      void window.sourceApp
        .ensurePreview(asset.id, variant)
        .then((result) => {
          if (!active) return;
          completed = true;
          setPreviewUrl(result.url);
        })
        .catch((reason: unknown) => {
          if (!active || (reason instanceof Error && reason.name === "AbortError")) return;
          setError(userErrorMessage(reason));
        });
    }, PREVIEW_DELAY_MS);
    void window.sourceApp
      .ensurePreview(asset.id, "THUMBNAIL")
      .then((result) => active && setPosterUrl(result.url))
      .catch(() => undefined);
    setPosterUrl(undefined);
    return () => {
      active = false;
      window.clearTimeout(timer);
      if (!completed) void window.sourceApp.cancelPreview(asset.id, variant);
    };
  }, [asset.id, isVideo]);

  useEffect(() => {
    if (!autoPlay || !previewUrl) return;
    onAutoPlayHandled();
    void videoRef.current?.play().catch(() => undefined);
  }, [autoPlay, previewUrl, videoRef, onAutoPlayHandled]);

  const togglePlayback = () => {
    const player = videoRef.current;
    if (!player) return;
    if (player.paused) void player.play().catch(() => undefined);
    else player.pause();
  };

  const seek = (ms: number) => {
    const player = videoRef.current;
    if (player) player.currentTime = ms / 1000;
    setCurrentMs(ms);
  };

  const inPercent = durationMs && range ? (range.inMs / durationMs) * 100 : 0;
  const outPercent = durationMs && range ? (range.outMs / durationMs) * 100 : 100;

  return (
    <section className="sw-viewer" aria-label="檢視器">
      <header className="sw-panel-header">
        <h2>檢視器</h2>
        <span className="sw-viewer__name" title={asset.fileName}>
          {asset.fileName}
        </span>
        <button
          className="btn btn--quiet btn--sm btn--icon"
          type="button"
          title="放大檢視（含片段排除、局部放大）"
          aria-label="放大檢視"
          onClick={onEnlarge}
        >
          <IconMaximize />
        </button>
        <button
          className="btn btn--secondary btn--sm sw-drawer-toggle"
          type="button"
          aria-expanded={inspectorOpen}
          aria-controls="sw-inspector-pane"
          onClick={onToggleInspector}
        >
          <IconPanelRight />
          片段設定
        </button>
      </header>
      <div className="sw-viewer__stage">
        {error ? (
          <p className="sw-viewer__message is-error" role="alert">
            {error}
          </p>
        ) : isVideo && previewUrl ? (
          <video
            ref={videoRef}
            className="sw-viewer__media"
            src={previewUrl}
            poster={posterUrl}
            muted={originalMuted}
            playsInline
            preload="metadata"
            aria-label={`素材預覽 ${asset.fileName}`}
            onClick={togglePlayback}
            onLoadedMetadata={(event) => {
              const start = (range?.inMs ?? 0) / 1000;
              event.currentTarget.currentTime = start;
              setCurrentMs(range?.inMs ?? 0);
            }}
            onPlay={(event) => {
              setPlaying(true);
              const time = event.currentTarget.currentTime * 1000;
              if (range && (time < range.inMs || time >= range.outMs))
                event.currentTarget.currentTime = range.inMs / 1000;
            }}
            onPause={() => setPlaying(false)}
            onTimeUpdate={(event) => {
              const player = event.currentTarget;
              if (range && player.currentTime * 1000 >= range.outMs) {
                player.pause();
                player.currentTime = range.inMs / 1000;
              }
              setCurrentMs(Math.round(player.currentTime * 1000));
            }}
          />
        ) : !isVideo && previewUrl ? (
          <img className="sw-viewer__media" src={previewUrl} alt={asset.fileName} />
        ) : posterUrl ? (
          <img className="sw-viewer__media" src={posterUrl} alt="" />
        ) : (
          <p className="sw-viewer__message">載入預覽中…</p>
        )}
      </div>
      <div className="sw-viewer__transport">
        {isVideo ? (
          <>
            <input
              className="sw-viewer__scrub"
              type="range"
              aria-label="播放進度"
              min={0}
              max={Math.max(durationMs, 1)}
              step={100}
              value={Math.min(currentMs, Math.max(durationMs, 1))}
              disabled={!previewUrl}
              style={{ "--in": `${inPercent}%`, "--out": `${outPercent}%` } as React.CSSProperties}
              onChange={(event) => seek(Number(event.target.value))}
            />
            <div className="sw-viewer__controls">
              <span className="sw-timecode" aria-label="目前時間">
                <b>{formatMinuteSecondInput(currentMs)}</b> / {formatMinuteSecondInput(durationMs)}
              </span>
              <div className="sw-viewer__buttons">
                <button
                  className="btn btn--quiet btn--icon"
                  type="button"
                  title="上一個片段"
                  aria-label="上一個片段"
                  disabled={!hasPrevious}
                  onClick={() => onStep(-1)}
                >
                  <IconChevronLeft />
                </button>
                <button
                  className="sw-play"
                  type="button"
                  title={playing ? "暫停" : "播放"}
                  aria-label={playing ? "暫停" : "播放"}
                  disabled={!previewUrl}
                  onClick={togglePlayback}
                >
                  {playing ? <IconPause /> : <IconPlay />}
                </button>
                <button
                  className="btn btn--quiet btn--icon"
                  type="button"
                  title="下一個片段"
                  aria-label="下一個片段"
                  disabled={!hasNext}
                  onClick={() => onStep(1)}
                >
                  <IconChevronRight />
                </button>
              </div>
              <span className="sw-timecode sw-timecode--range">
                使用 {formatMinuteSecondInput(range ? range.outMs - range.inMs : durationMs)}
              </span>
            </div>
          </>
        ) : (
          <div className="sw-viewer__controls">
            <span className="sw-timecode">顯示 {(asset.imageDurationMs ?? DEFAULT_IMAGE_DURATION_MS) / 1000} 秒</span>
            <div className="sw-viewer__buttons">
              <button
                className="btn btn--quiet btn--icon"
                type="button"
                aria-label="上一個片段"
                disabled={!hasPrevious}
                onClick={() => onStep(-1)}
              >
                <IconChevronLeft />
              </button>
              <button
                className="btn btn--quiet btn--icon"
                type="button"
                aria-label="下一個片段"
                disabled={!hasNext}
                onClick={() => onStep(1)}
              >
                <IconChevronRight />
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

import type { CSSProperties } from "react";
import { projectClockToSourceMs } from "../../subtitle-playback";
import { resolveCueSubtitleWrapLimit, wrapSubtitleText } from "../../../shared/subtitle-text";
import type { SubtitleStudioModel } from "./useSubtitleStudioModel";

/** Proxy video / image stage with subtitle overlay. */
export function VideoStage({
  activeOverlayCue,
  activeSourcePreview,
  continuePlaybackRef,
  cursor,
  handleTimeUpdate,
  handoffSegmentIdRef,
  introPreview,
  overlayStyle,
  playbackRate,
  playbackSegments,
  previewError,
  selected,
  setPreviewPlaying,
  sourceSelection,
  subtitleStyle,
  togglePlayback,
  useIntroTimelinePreview,
  videoRef,
}: Pick<
  SubtitleStudioModel,
  | "activeOverlayCue"
  | "activeSourcePreview"
  | "continuePlaybackRef"
  | "cursor"
  | "handleTimeUpdate"
  | "handoffSegmentIdRef"
  | "introPreview"
  | "overlayStyle"
  | "playbackRate"
  | "playbackSegments"
  | "previewError"
  | "selected"
  | "setPreviewPlaying"
  | "sourceSelection"
  | "subtitleStyle"
  | "togglePlayback"
  | "useIntroTimelinePreview"
  | "videoRef"
>) {
  const info = sourceSelection?.asset.mediaInfo;
  const ratio = !useIntroTimelinePreview && info?.width && info?.height ? info.width / info.height : 16 / 9;
  return (
    <section className="subtitle-video-stage">
      {!useIntroTimelinePreview && !selected && (
        <div className="large-loading">
          <p>從左側選取一筆字幕，或產生 480P 片頭預覽。</p>
        </div>
      )}
      {!useIntroTimelinePreview && selected && sourceSelection && !activeSourcePreview && !previewError && (
        <div className="large-loading">
          <span className="spinner" />
          <p>正在準備唯讀 proxy 預覽…</p>
        </div>
      )}
      {previewError && (
        <div className="preview-error">
          <strong>影像預覽提示</strong>
          <p>{previewError}</p>
        </div>
      )}
      {!useIntroTimelinePreview && selected && !sourceSelection && (
        <div className="large-loading">
          <p>這筆字幕尚無可直接播放的影片來源；片頭可先建立整體 480P 代理。</p>
        </div>
      )}
      <div className="subtitle-video-frame" style={{ "--frame-ratio": ratio } as CSSProperties}>
        {useIntroTimelinePreview && introPreview && (
          <video
            key={introPreview.url}
            ref={videoRef}
            src={introPreview.url}
            preload="auto"
            aria-label="480P 片頭字幕同步預覽"
            onClick={togglePlayback}
            onPlay={() => setPreviewPlaying(true)}
            onPause={() => setPreviewPlaying(false)}
            onTimeUpdate={() => handleTimeUpdate(false)}
          />
        )}
        {!useIntroTimelinePreview && selected && sourceSelection?.asset.kind === "IMAGE" && activeSourcePreview && (
          <img
            className="subtitle-source-image"
            src={activeSourcePreview.url}
            alt={`字幕對應畫面 ${sourceSelection.asset.fileName}`}
          />
        )}
        {!useIntroTimelinePreview && selected && sourceSelection?.asset.kind === "VIDEO" && activeSourcePreview && (
          <video
            key={`${activeSourcePreview.url}:${sourceSelection.segmentId}`}
            ref={videoRef}
            src={activeSourcePreview.url}
            preload="auto"
            aria-label="字幕快速區段 Proxy 預覽"
            onClick={togglePlayback}
            onLoadedMetadata={(event) => {
              const previewStartMs =
                activeSourcePreview.variant === "VIDEO_CLIP_PROXY"
                  ? (activeSourcePreview.sourceStartMs ?? sourceSelection.sourceStartMs)
                  : 0;
              const segment = playbackSegments.find((item) => item.id === sourceSelection.segmentId);
              const sourceTimeMs = segment ? projectClockToSourceMs(segment, cursor) : sourceSelection.sourceStartMs;
              event.currentTarget.playbackRate = playbackRate;
              event.currentTarget.currentTime = Math.max(0, (sourceTimeMs - previewStartMs) / 1000);
              if (continuePlaybackRef.current) {
                void event.currentTarget.play().catch(() => undefined);
              }
            }}
            onPlay={(event) => {
              continuePlaybackRef.current = false;
              handoffSegmentIdRef.current = undefined;
              setPreviewPlaying(true);
              const previewStartMs =
                activeSourcePreview.variant === "VIDEO_CLIP_PROXY"
                  ? (activeSourcePreview.sourceStartMs ?? sourceSelection.sourceStartMs)
                  : 0;
              const sourceTimeMs = previewStartMs + event.currentTarget.currentTime * 1000;
              if (sourceTimeMs < sourceSelection.sourceStartMs || sourceTimeMs >= sourceSelection.sourceEndMs)
                event.currentTarget.currentTime = Math.max(0, (sourceSelection.sourceStartMs - previewStartMs) / 1000);
            }}
            onPause={() => setPreviewPlaying(false)}
            onCanPlay={(event) => {
              if (continuePlaybackRef.current) void event.currentTarget.play().catch(() => undefined);
            }}
            onTimeUpdate={() => handleTimeUpdate(false)}
            onEnded={() => handleTimeUpdate(true)}
          />
        )}
        {activeOverlayCue && (
          <div className="subtitle-overlay-preview" style={overlayStyle}>
            {wrapSubtitleText(
              activeOverlayCue.text,
              resolveCueSubtitleWrapLimit(
                activeOverlayCue.lineWidthChars,
                subtitleStyle.maxCharactersPerLine,
                activeOverlayCue.text,
              ),
            ).map((line, index, lines) => (
              <span key={index}>
                {line}
                {index < lines.length - 1 && <br />}
              </span>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

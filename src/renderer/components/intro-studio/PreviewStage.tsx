import type { IntroStudioModel } from "./useIntroStudioModel";
import { userErrorMessage } from "../../user-error";
import { useSoundUrls } from "../../film/sound-urls";

/** Selected segment preview with error recovery. */
export function PreviewStage({
  activeColorPreset,
  advanceIntroPlayback,
  insertionBgmRef,
  insertionSfxRef,
  keepWithinSelected,
  loopMode,
  preview,
  previewError,
  previewPlaying,
  proxyFallbackSegmentId,
  selected,
  selectedActiveZoom,
  selectedAsset,
  selectedDisplayHeight,
  selectedDisplayWidth,
  selectedInsertionAudio,
  selectedInsertionBgm,
  setImageLoopCycle,
  setPreview,
  setPreviewCurrentMs,
  setPreviewError,
  setPreviewPlaying,
  setPreviewRetry,
  setProxyFallbackSegmentId,
  toggleIntroPlayback,
  videoRef,
}: Pick<
  IntroStudioModel,
  | "activeColorPreset"
  | "advanceIntroPlayback"
  | "insertionBgmRef"
  | "insertionSfxRef"
  | "keepWithinSelected"
  | "loopMode"
  | "preview"
  | "previewError"
  | "previewPlaying"
  | "proxyFallbackSegmentId"
  | "selected"
  | "selectedActiveZoom"
  | "selectedAsset"
  | "selectedDisplayHeight"
  | "selectedDisplayWidth"
  | "selectedInsertionAudio"
  | "selectedInsertionBgm"
  | "setImageLoopCycle"
  | "setPreview"
  | "setPreviewCurrentMs"
  | "setPreviewError"
  | "setPreviewPlaying"
  | "setPreviewRetry"
  | "setProxyFallbackSegmentId"
  | "toggleIntroPlayback"
  | "videoRef"
>) {
  const sounds = useSoundUrls();
  return (
    <div className="intro-preview-stage">
      {!selected && (
        <div className="large-loading">
          <p>尚未選取片段。</p>
        </div>
      )}
      {selected && !preview && !previewError && (
        <div className="large-loading">
          <span className="spinner" />
          <p>{proxyFallbackSegmentId === selected.id ? "正在建立此區間的快速短代理…" : "正在開啟唯讀原始素材…"}</p>
        </div>
      )}
      {previewError && (
        <div className="preview-error">
          <strong>片段無法預覽</strong>
          <p>{previewError}</p>
          <div>
            {selectedAsset?.kind === "VIDEO" && proxyFallbackSegmentId !== selected?.id && (
              <button
                type="button"
                onClick={() => {
                  setPreviewError(undefined);
                  setProxyFallbackSegmentId(selected?.id);
                }}
              >
                改用快速短代理
              </button>
            )}
            {selectedAsset?.kind === "VIDEO" && proxyFallbackSegmentId === selected?.id && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setPreviewError(undefined);
                    setPreviewRetry((value) => value + 1);
                  }}
                >
                  重試短代理
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPreviewError(undefined);
                    setProxyFallbackSegmentId(undefined);
                  }}
                >
                  改回原始素材
                </button>
              </>
            )}
            {selectedAsset?.kind === "VIDEO" && (
              <button
                type="button"
                onClick={() =>
                  void window.sourceApp
                    .openExternalMedia(selectedAsset.id, "ORIGINAL")
                    .catch((reason: unknown) => setPreviewError(userErrorMessage(reason)))
                }
              >
                用外部播放器查看原檔
              </button>
            )}
          </div>
        </div>
      )}
      {selected && selectedAsset && preview && (
        <div
          className={`intro-preview-aspect-frame ${selectedDisplayWidth >= selectedDisplayHeight ? "is-landscape" : "is-portrait"}`}
          style={
            {
              "--preview-aspect": `${selectedDisplayWidth} / ${selectedDisplayHeight}`,
            } as React.CSSProperties
          }
        >
          {selectedInsertionAudio?.sfxEnabled && selectedAsset.kind === "IMAGE" && (
            <audio ref={insertionSfxRef} src={sounds.photo} preload="auto" />
          )}
          {selectedInsertionBgm && selectedInsertionAudio?.bgmEnabled && (
            <audio
              ref={insertionBgmRef}
              src={sounds.bgm(selectedInsertionBgm.id)}
              preload="auto"
              onLoadedMetadata={(event) => {
                event.currentTarget.currentTime =
                  (selectedInsertionAudio.bgmSourcePositionMs ?? selectedInsertionBgm.sourceInMs) / 1000;
              }}
              onTimeUpdate={(event) => {
                if (event.currentTarget.currentTime >= selectedInsertionBgm.sourceOutMs / 1000 - 0.03)
                  event.currentTarget.currentTime = selectedInsertionBgm.sourceInMs / 1000;
              }}
              onEnded={(event) => {
                event.currentTarget.currentTime = selectedInsertionBgm.sourceInMs / 1000;
                if (previewPlaying) void event.currentTarget.play().catch(() => undefined);
              }}
            />
          )}
          {selectedAsset.kind === "VIDEO" && preview.mode !== "IMAGE" && (
            <>
              <video
                className="intro-material-preview"
                key={`${preview.url}:${selected.id}`}
                ref={videoRef}
                src={preview.url}
                muted={selectedInsertionAudio?.gates.original === false}
                autoPlay
                preload="metadata"
                aria-label={`片頭素材預覽 ${selected.fileName}`}
                style={{
                  aspectRatio: `${selectedDisplayWidth} / ${selectedDisplayHeight}`,
                  filter: activeColorPreset.cssFilter,
                  transform: selectedActiveZoom ? `scale(${selectedActiveZoom.zoomPercent / 100})` : "scale(1)",
                  transformOrigin: selectedActiveZoom
                    ? `${selectedActiveZoom.centerXPercent}% ${selectedActiveZoom.centerYPercent}%`
                    : "50% 50%",
                }}
                onClick={toggleIntroPlayback}
                onError={() => {
                  setPreview(undefined);
                  setPreviewError(
                    preview.mode === "ORIGINAL"
                      ? "內建播放器無法直接解碼這支原始影片；可改用快速短代理，避免長時間空轉。"
                      : "快速短代理無法建立或解碼；可重試、改回原始素材，或使用外部播放器查看原檔。",
                  );
                }}
                onLoadedMetadata={(event) => {
                  event.currentTarget.currentTime = preview.mode === "ORIGINAL" ? selected.inMs / 1000 : 0;
                  setPreviewCurrentMs(selected.inMs);
                  void event.currentTarget.play().catch(() => undefined);
                }}
                onPlay={() => setPreviewPlaying(true)}
                onPause={() => setPreviewPlaying(false)}
                onEnded={advanceIntroPlayback}
                onTimeUpdate={(event) => {
                  const sourceMs =
                    preview.mode === "ORIGINAL"
                      ? Math.round(event.currentTarget.currentTime * 1000)
                      : selected.inMs + Math.round(event.currentTarget.currentTime * 1000);
                  setPreviewCurrentMs(sourceMs);
                  keepWithinSelected();
                }}
              />
              <span
                className={`intro-preview-source-badge ${preview.mode === "ORIGINAL" ? "is-original" : "is-proxy"}`}
              >
                {preview.mode === "ORIGINAL" ? "原始素材 · 唯讀播放" : "快速短代理 · fallback"} ·{" "}
                {loopMode === "ALL" ? "整體循環" : "單段循環"}
              </span>
            </>
          )}
          {/* Right after switching, `preview` is still the previous clip's. */}
          {selectedAsset.kind === "IMAGE" && preview.mode === "IMAGE" && (
            <img
              className="intro-material-preview intro-image-preview"
              src={preview.url}
              alt={`片頭照片預覽 ${selected.fileName}`}
              style={{
                aspectRatio: `${selectedDisplayWidth} / ${selectedDisplayHeight}`,
                filter: activeColorPreset.cssFilter,
              }}
              onLoad={() => {
                setPreviewPlaying(true);
                setImageLoopCycle((value) => value + 1);
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}

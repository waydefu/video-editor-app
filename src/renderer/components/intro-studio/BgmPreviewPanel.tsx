import type { IntroStudioModel } from "./useIntroStudioModel";

/** BGM synchronized 480P preview. */
export function BgmPreviewPanel({
  bgmPreview,
  bgmPreviewProgress,
  bgmPreviewRef,
  buildBgmSynchronizedPreview,
  buildingBgmPreview,
  includeBgmPreview,
}: Pick<
  IntroStudioModel,
  | "bgmPreview"
  | "bgmPreviewProgress"
  | "bgmPreviewRef"
  | "buildBgmSynchronizedPreview"
  | "buildingBgmPreview"
  | "includeBgmPreview"
>) {
  return (
    <section className="intro-bgm-preview-panel" aria-label="片頭配樂同步預覽">
      <header>
        <label title="建立共用 480P 檢看檔，精確套用配樂 Timeline／source IN-OUT／淡入淡出／音量，以及素材原音比例與 limiter。">
          <input
            type="checkbox"
            checked={includeBgmPreview}
            disabled={buildingBgmPreview}
            onChange={(event) => void buildBgmSynchronizedPreview(event.target.checked)}
          />
          <span>
            <strong>看片頭時套用配樂</strong>
            <small>
              建立共用 480P 檢看檔，精確套用配樂 Timeline／source IN-OUT／淡入淡出／音量，以及素材原音比例與 limiter。
            </small>
          </span>
        </label>
        {includeBgmPreview && bgmPreview && (
          <button type="button" disabled={buildingBgmPreview} onClick={() => void buildBgmSynchronizedPreview(true)}>
            重新建立
          </button>
        )}
      </header>
      {buildingBgmPreview && (
        <div className="intro-bgm-building" aria-live="polite">
          <span className="spinner" />
          <div>
            <strong>正在建立配樂同步預覽…</strong>
            <progress max="100" value={bgmPreviewProgress?.percent ?? 0} />
          </div>
          <span>{Math.round(bgmPreviewProgress?.percent ?? 0)}%</span>
          <button
            type="button"
            className="cancel-button"
            onClick={() => void window.sourceApp.cancelSubtitleIntroPreview()}
          >
            取消
          </button>
        </div>
      )}
      {includeBgmPreview && bgmPreview && !buildingBgmPreview && (
        <div className="intro-bgm-player">
          <video
            ref={bgmPreviewRef}
            key={bgmPreview.url}
            src={bgmPreview.url}
            controls
            loop
            preload="metadata"
            aria-label="片頭配樂同步 480P 預覽"
          />
          <p title={bgmPreview.outputPath}>{bgmPreview.outputPath}</p>
        </div>
      )}
    </section>
  );
}

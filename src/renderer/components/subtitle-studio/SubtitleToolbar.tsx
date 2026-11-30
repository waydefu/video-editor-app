import { formatDuration } from "../../format";
import type { SubtitleStudioModel } from "./useSubtitleStudioModel";

/** Status counters plus the AI / scope / import actions row. */
export function SubtitleToolbar({
  aiRegenerationMode,
  analysisVideo,
  buildingPreview,
  busy,
  canGenerate,
  chooseAnalysisVideo,
  counts,
  generate,
  generating,
  importFile,
  includeSpeechTranscription,
  project,
  requestClose,
  requestForceReReview,
  reviewableVisibleCues,
  scope,
  setAiRegenerationMode,
  setIncludeSpeechTranscription,
  setTargetCueCount,
  targetCueCount,
  timelineDurationMs,
  updateScope,
}: Pick<
  SubtitleStudioModel,
  | "aiRegenerationMode"
  | "analysisVideo"
  | "buildingPreview"
  | "busy"
  | "canGenerate"
  | "chooseAnalysisVideo"
  | "counts"
  | "generate"
  | "generating"
  | "importFile"
  | "includeSpeechTranscription"
  | "project"
  | "requestClose"
  | "requestForceReReview"
  | "reviewableVisibleCues"
  | "scope"
  | "setAiRegenerationMode"
  | "setIncludeSpeechTranscription"
  | "setTargetCueCount"
  | "targetCueCount"
  | "timelineDurationMs"
  | "updateScope"
>) {
  return (
    <div className="subtitle-studio-toolbar">
      <div>
        <span>
          <strong>{counts.draft}</strong> 待確認
        </span>
        <span>
          <strong>{counts.confirmed}</strong> 已確認
        </span>
        <span>
          <strong>{counts.rejected}</strong> 已排除
        </span>
      </div>
      <div className="subtitle-ai-actions">
        <div className="subtitle-analysis-video" aria-label="AI 字幕分析影片">
          <span className="subtitle-analysis-video__label">分析影片</span>
          <strong className="subtitle-analysis-video__name" title={analysisVideo?.fileName}>
            {analysisVideo?.fileName ?? "尚未找到可用的成功成品"}
          </strong>
          {analysisVideo?.durationMs ? (
            <small className="subtitle-analysis-video__meta">
              <span>{formatDuration(analysisVideo.durationMs)}</span>
              <span>
                {analysisVideo.width}×{analysisVideo.height}
              </span>
              <span>{analysisVideo.frameRate ?? "FPS ?"}</span>
              <span>{analysisVideo.videoCodec ?? "codec ?"}</span>
            </small>
          ) : null}
          {analysisVideo?.outputPath ? (
            <details>
              <summary>完整檔案資訊</summary>
              <small>{analysisVideo.outputPath}</small>
              <small>
                {analysisVideo.sizeBytes ? `${(analysisVideo.sizeBytes / 1024 ** 3).toFixed(2)} GiB` : "大小未知"} ·
                建立 {analysisVideo.createdAt ?? "未知"} · 修改 {analysisVideo.modifiedAt ?? "未知"}
              </small>
            </details>
          ) : null}
          <button className="btn btn--secondary btn--sm" type="button" onClick={() => void chooseAnalysisVideo()}>
            選擇影片／重新分析
          </button>
        </div>
        <fieldset className="subtitle-scope">
          <legend>產生／顯示範圍</legend>
          <label>
            <input
              aria-label="片頭字幕"
              type="checkbox"
              checked={scope.intro}
              disabled={!project.introSegments.length}
              onChange={(event) => updateScope("intro", event.target.checked)}
            />{" "}
            片頭
          </label>
          <label>
            <input
              aria-label="正片字幕"
              type="checkbox"
              checked={scope.main}
              disabled={timelineDurationMs <= 0}
              onChange={(event) => updateScope("main", event.target.checked)}
            />{" "}
            正片
          </label>
        </fieldset>
        <button
          className="secondary-button"
          type="button"
          disabled={generating || busy}
          onClick={() => void importFile()}
        >
          ⇧ 匯入 SRT
        </button>
        <button
          className="secondary-button force-subtitle-review-button"
          type="button"
          disabled={generating || buildingPreview || busy || !reviewableVisibleCues.length}
          onClick={requestForceReReview}
        >
          ↻ 強制重新校對
        </button>
        <label>
          <input
            aria-label="同時分析素材語音"
            type="checkbox"
            checked={includeSpeechTranscription}
            onChange={(event) => setIncludeSpeechTranscription(event.target.checked)}
          />{" "}
          同時分析素材語音（預設不勾）
        </label>
        <label className="ai-cue-count">
          目標字幕數
          <input
            aria-label="AI 目標字幕數"
            type="number"
            min="1"
            max="300"
            value={targetCueCount}
            disabled={generating || busy}
            onChange={(event) =>
              setTargetCueCount(Math.max(1, Math.min(300, Math.round(Number(event.target.value) || 1))))
            }
          />
          <small>1–300；較長片段會增加取樣點，實際數量仍受片長及既有字幕影響。</small>
        </label>
        <label className="ai-mode-select">
          AI 重跑方式
          <select
            aria-label="AI 字幕重跑方式"
            value={aiRegenerationMode}
            disabled={generating || busy}
            onChange={(event) => setAiRegenerationMode(event.target.value as typeof aiRegenerationMode)}
          >
            <option value="FILL_BLANKS">填補空白（保留現有 AI）</option>
            <option value="PRESERVE_USER_EDITED">保留人工修改（重建未修改 AI）</option>
            <option value="REPLACE_AI_SCOPE">替換所選範圍 AI 字幕</option>
          </select>
        </label>
        <button className="settings-button" type="button" onClick={() => requestClose("settings")}>
          ✦ AI 帳號／故事設定
        </button>
        <button
          className="ai-intro-button"
          type="button"
          disabled={generating || buildingPreview || busy || !canGenerate}
          onClick={() => void generate()}
        >
          AI 知識型字幕草稿
        </button>
      </div>
    </div>
  );
}

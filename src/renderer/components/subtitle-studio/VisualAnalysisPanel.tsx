import type { MaterialAnalysisProvider, SubtitleVisualDensity } from "../../../shared/domain";
import { formatDuration } from "../../format";
import type { SubtitleStudioModel } from "./useSubtitleStudioModel";

/** Visual analysis settings, job progress and controls. */
export function VisualAnalysisPanel({
  analysisVideo,
  busy,
  canGenerate,
  controlVisualAnalysis,
  deduplicateFrames,
  detectSceneChanges,
  generating,
  importStandaloneSrtReview,
  prepareProjectAiCheck,
  projectAiCheckEnabled,
  setDeduplicateFrames,
  setDetectSceneChanges,
  setProjectAiCheckEnabled,
  setVisualDensity,
  setVisualDescription,
  setVisualDraftLanguage,
  setVisualIntervalSeconds,
  setVisualProvider,
  setVisualSrtPolicy,
  setVisualTitle,
  standaloneWorkspace,
  startVisualAnalysis,
  visualDensity,
  visualDescription,
  visualDraftLanguage,
  visualIntervalSeconds,
  visualProgress,
  visualProvider,
  visualSrtPolicy,
  visualTitle,
}: Pick<
  SubtitleStudioModel,
  | "analysisVideo"
  | "busy"
  | "canGenerate"
  | "controlVisualAnalysis"
  | "deduplicateFrames"
  | "detectSceneChanges"
  | "generating"
  | "importStandaloneSrtReview"
  | "prepareProjectAiCheck"
  | "projectAiCheckEnabled"
  | "setDeduplicateFrames"
  | "setDetectSceneChanges"
  | "setProjectAiCheckEnabled"
  | "setVisualDensity"
  | "setVisualDescription"
  | "setVisualDraftLanguage"
  | "setVisualIntervalSeconds"
  | "setVisualProvider"
  | "setVisualSrtPolicy"
  | "setVisualTitle"
  | "standaloneWorkspace"
  | "startVisualAnalysis"
  | "visualDensity"
  | "visualDescription"
  | "visualDraftLanguage"
  | "visualIntervalSeconds"
  | "visualProgress"
  | "visualProvider"
  | "visualSrtPolicy"
  | "visualTitle"
>) {
  return (
    <details className="subtitle-analysis-disclosure" open={!standaloneWorkspace || undefined}>
      <summary>畫面分析與 AI 設定</summary>
      <section className="subtitle-visual-job" aria-label="字幕畫面分析工作">
        <div className="subtitle-visual-job-heading">
          <div>
            <strong>全片畫面字幕分析</strong>
            <small>
              ChatGPT 視覺需另行設定 OpenAI API；ChatGPT/Codex 登入不等於 API 憑證。Gemini 僅在此處選用時啟用。
            </small>
          </div>
          <span className={`subtitle-job-status is-${visualProgress.status.toLowerCase()}`} aria-live="polite">
            {visualProgress.status === "RUNNING"
              ? "分析中"
              : visualProgress.status === "PAUSED"
                ? "已暫停"
                : visualProgress.status === "COMPLETED"
                  ? "已完成"
                  : visualProgress.status === "CANCELLED"
                    ? "已取消"
                    : visualProgress.status === "FAILED"
                      ? "失敗"
                      : "尚未開始"}
          </span>
        </div>
        <div className="subtitle-visual-job-fields">
          <label>
            分析服務
            <select
              aria-label="字幕畫面分析服務"
              value={visualProvider}
              disabled={visualProgress.status === "RUNNING" || visualProgress.status === "PAUSED"}
              onChange={(event) => setVisualProvider(event.target.value as MaterialAnalysisProvider)}
            >
              <option value="CHATGPT">ChatGPT 視覺（預設，需 OpenAI API 設定）</option>
              <option value="GEMINI">Gemini（選用）</option>
            </select>
          </label>
          <label>
            既有正式 SRT 保護
            <select
              aria-label="既有正式 SRT 保護方式"
              value={visualSrtPolicy}
              disabled={visualProgress.status === "RUNNING" || visualProgress.status === "PAUSED"}
              onChange={(event) => setVisualSrtPolicy(event.target.value as typeof visualSrtPolicy)}
            >
              <option value="BACKUP">先備份再升級（預設）</option>
              <option value="SAVE_AS">另存新檔</option>
              <option value="OVERWRITE">確認後覆寫</option>
              <option value="CANCEL">取消，不開始分析</option>
            </select>
          </label>
          <label>
            產生語言
            <select
              aria-label="字幕畫面分析語言"
              value={visualDraftLanguage}
              onChange={(event) => setVisualDraftLanguage(event.target.value)}
            >
              <option value="zh-TW">繁體中文（台灣，預設）</option>
              <option value="zh-CN">簡體中文</option>
              <option value="en">English</option>
              <option value="ja">日本語</option>
              <option value="ko">한국어</option>
            </select>
          </label>
          <label>
            取樣間隔（秒）
            <input
              aria-label="畫面取樣間隔"
              type="number"
              min="1"
              max="60"
              value={visualIntervalSeconds}
              disabled={visualProgress.status === "RUNNING" || visualProgress.status === "PAUSED"}
              onChange={(event) =>
                setVisualIntervalSeconds(Math.max(1, Math.min(60, Math.round(Number(event.target.value) || 1))))
              }
            />
          </label>
          <label>
            畫面密度
            <select
              aria-label="字幕分析畫面密度"
              value={visualDensity}
              disabled={visualProgress.status === "RUNNING" || visualProgress.status === "PAUSED"}
              onChange={(event) => setVisualDensity(event.target.value as SubtitleVisualDensity)}
            >
              <option value="LOW">低</option>
              <option value="STANDARD">標準</option>
              <option value="DETAILED">詳細</option>
            </select>
          </label>
          <label className="subtitle-visual-context">
            影片標題
            <input
              aria-label="字幕分析影片標題"
              value={visualTitle}
              maxLength={240}
              disabled={visualProgress.status === "RUNNING" || visualProgress.status === "PAUSED"}
              onChange={(event) => setVisualTitle(event.target.value)}
            />
          </label>
          <label className="subtitle-visual-context">
            影片描述／故事背景
            <textarea
              aria-label="字幕分析影片描述"
              value={visualDescription}
              maxLength={4000}
              rows={2}
              disabled={visualProgress.status === "RUNNING" || visualProgress.status === "PAUSED"}
              onChange={(event) => setVisualDescription(event.target.value)}
            />
          </label>
          <label className="subtitle-visual-toggle">
            <input
              aria-label="偵測場景變化"
              type="checkbox"
              checked={detectSceneChanges}
              disabled={visualProgress.status === "RUNNING" || visualProgress.status === "PAUSED"}
              onChange={(event) => setDetectSceneChanges(event.target.checked)}
            />{" "}
            場景變化補點
          </label>
          <label className="subtitle-visual-toggle">
            <input
              aria-label="去除重複畫面"
              type="checkbox"
              checked={deduplicateFrames}
              disabled={visualProgress.status === "RUNNING" || visualProgress.status === "PAUSED"}
              onChange={(event) => setDeduplicateFrames(event.target.checked)}
            />{" "}
            感知去重
          </label>
          <label className="subtitle-visual-toggle">
            <input
              aria-label="AI 檢查現有字幕"
              type="checkbox"
              checked={projectAiCheckEnabled}
              disabled={visualProgress.status === "RUNNING"}
              onChange={(event) => setProjectAiCheckEnabled(event.target.checked)}
            />{" "}
            AI 檢查現有字幕（預設關閉）
          </label>
        </div>
        <div className="subtitle-visual-job-controls">
          <small>
            分析先建立 AI 待確認草稿，不會覆寫正式
            SRT。相容影片可更新專案草稿；外部或時間線不相容影片會建立獨立字幕工作區，供檢視、修改與另存 SRT。
          </small>
          {(visualProgress.status === "IDLE" ||
            visualProgress.status === "COMPLETED" ||
            visualProgress.status === "CANCELLED" ||
            visualProgress.status === "FAILED") && (
            <button
              className="btn btn--secondary btn--md"
              type="button"
              disabled={(!analysisVideo?.outputPath && !canGenerate) || generating || busy}
              onClick={() => void startVisualAnalysis()}
            >
              開始畫面分析
            </button>
          )}
          {visualProgress.status === "RUNNING" && (
            <button
              className="btn btn--secondary btn--sm"
              type="button"
              onClick={() => void controlVisualAnalysis("pause")}
            >
              暫停
            </button>
          )}
          {(visualProgress.status === "PAUSED" || visualProgress.status === "FAILED") && (
            <button
              className="btn btn--secondary btn--sm"
              type="button"
              onClick={() => void controlVisualAnalysis("resume")}
            >
              繼續
            </button>
          )}
          {(visualProgress.status === "RUNNING" || visualProgress.status === "PAUSED") && (
            <button
              className="btn btn--danger btn--sm"
              type="button"
              onClick={() => void controlVisualAnalysis("cancel")}
            >
              取消分析
            </button>
          )}
          <span>
            原始 {visualProgress.rawFrames} · 場景 {visualProgress.sceneFrames} · 去重{" "}
            {visualProgress.deduplicatedFrames} · 已送出 {visualProgress.sentFrames} 張
          </span>
          <span>經過 {formatDuration(visualProgress.elapsedMs)}</span>
          <details>
            <summary>詳細資訊</summary>
            <span>
              請求 {visualProgress.requests} · Token {visualProgress.tokens} · 快取命中 {visualProgress.cacheHits}
            </span>
            <span>暫存 {visualProgress.temporaryBytes.toLocaleString()} bytes</span>
            <span>
              {visualProgress.phase} {visualProgress.mode}{" "}
              {visualProgress.modelId ? `模型 ${visualProgress.modelId}` : ""}
            </span>
          </details>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            disabled={!projectAiCheckEnabled || busy || analysisVideo?.reason !== "PROJECT_CONCAT"}
            onClick={() => void prepareProjectAiCheck()}
          >
            建立現有字幕 AI 檢查工作區
          </button>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            disabled={busy || !analysisVideo?.outputPath}
            onClick={() => void importStandaloneSrtReview()}
          >
            所選影片＋匯入既有 SRT（獨立草稿）
          </button>
          {projectAiCheckEnabled && analysisVideo?.reason !== "PROJECT_CONCAT" && (
            <small>
              目前只有 legacy／外部影片，沒有帶目前 projectId
              的成功輸出；為避免錯誤時間軸套回，請先建立新的專案輸出，或在獨立影片工作區檢查而不修改專案。
            </small>
          )}
        </div>
        {visualProgress.error && (
          <small className="subtitle-visual-job-error" role="alert">
            {visualProgress.error}
          </small>
        )}
      </section>
    </details>
  );
}

import type { RenderResumeOffer } from "../../../shared/domain";
import { formatBytes, formatRenderClock } from "../../format";
import type { RenderTempApi, V083StorageApi } from "./api-types";
import type { Dispatch, SetStateAction } from "react";

export interface ResumeOfferSummaryProps {
  resumeOffer: RenderResumeOffer;
  remapFromRoot: string;
  setRemapFromRoot: Dispatch<SetStateAction<string>>;
  storageActionBusy: boolean;
  scanManualMoveAndContinue: (allowAutoResume?: boolean) => Promise<void>;
  chooseMovedArtifactFolder: () => Promise<void>;
}

export function ResumeOfferSummary({
  resumeOffer,
  remapFromRoot,
  setRemapFromRoot,
  storageActionBusy,
  scanManualMoveAndContinue,
  chooseMovedArtifactFolder,
}: ResumeOfferSummaryProps) {
  return (
    <>
      <span className="eyebrow">RESUMABLE RENDER</span>
      <strong>偵測到上一次未完成的轉檔</strong>
      <p>
        實體存在 {resumeOffer.completedSegmentCount}/{resumeOffer.totalSegmentCount} 個片段；
        {resumeOffer.concatStatus === "FAILED" ? "上次在分段或最終串連時失敗。" : "可從目前進度繼續。"}
      </p>
      {resumeOffer.totalSegmentCount > 0 && (
        <small>
          片段階段已完成 {Math.round((resumeOffer.completedSegmentCount / resumeOffer.totalSegmentCount) * 100)}%
          （不代表整支影片已完成）。
        </small>
      )}
      {resumeOffer.reusableBytes !== undefined && (
        <small>
          可重用資料：{formatBytes(resumeOffer.reusableBytes)}
          {resumeOffer.reusableDurationMs !== undefined
            ? `，對應片段時長 ${formatRenderClock(resumeOffer.reusableDurationMs)}`
            : ""}
          ；正式沿用前仍會驗證格式與完整性。
        </small>
      )}
      {resumeOffer.legacyRecoveryProtected && (
        <small className="warning-text">
          v0.79 原 checkpoint 與片段受保護；接續時會建立 v0.80 獨立工作狀態，不覆寫原資料。
        </small>
      )}
      {resumeOffer.recoverySourcePreserved && <small>v0.79 原始復原資料已保留，這次只操作 v0.80 工作狀態。</small>}
      {(resumeOffer.currentTempFreeBytes !== undefined || resumeOffer.estimatedRemainingWriteBytes !== undefined) && (
        <small>
          上次磁碟紀錄（非即時，續轉前會重新檢查）：
          {resumeOffer.currentTempFreeBytes !== undefined
            ? ` ${resumeOffer.tempVolume ?? "暫存磁碟"} 可用 ${formatBytes(resumeOffer.currentTempFreeBytes)}`
            : ""}
          {resumeOffer.estimatedRemainingWriteBytes !== undefined
            ? `；當時估計尚需寫入 ${formatBytes(resumeOffer.estimatedRemainingWriteBytes)}`
            : ""}
          。
        </small>
      )}
      {(resumeOffer.missingCompletedSegmentCount ?? 0) > 0 && (
        <>
          <small className="warning-text">
            JSON 曾記錄 {resumeOffer.recordedCompletedSegmentCount} 個完成片段，但目前有{" "}
            {resumeOffer.missingCompletedSegmentCount}
            個中繼檔找不到。若只是磁碟代號或 TEMP 路徑改變，請先重新對應；不要直接重轉。
          </small>
          {resumeOffer.missingCompletedPathExample && (
            <small title={resumeOffer.missingCompletedPathExample}>
              原路徑範例：{resumeOffer.missingCompletedPathExample}
            </small>
          )}
          {!!resumeOffer.missingTempRoots?.length && !resumeOffer.legacyRecoveryProtected && (
            <label>
              原 TEMP 根目錄
              <select
                aria-label="原 TEMP 根目錄"
                value={remapFromRoot || resumeOffer.missingTempRoots[0]}
                onChange={(event) => setRemapFromRoot(event.target.value)}
              >
                {resumeOffer.missingTempRoots.map((root) => (
                  <option key={root} value={root}>
                    {root}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="render-resume-actions">
            {(window.sourceApp as V083StorageApi).scanAndRemapConcatRenderArtifacts && (
              <button
                className="secondary-button"
                type="button"
                disabled={storageActionBusy}
                onClick={() => void scanManualMoveAndContinue(false)}
              >
                重新搜尋已移動片段
              </button>
            )}
            {(window.sourceApp as RenderTempApi).chooseRenderTempLocation &&
              (window.sourceApp as RenderTempApi).setRenderTempLocations && (
                <button
                  className="secondary-button"
                  type="button"
                  disabled={storageActionBusy}
                  onClick={() => void chooseMovedArtifactFolder()}
                >
                  指定已搬移資料夾…
                </button>
              )}
          </div>
        </>
      )}
      {resumeOffer.cumulativeElapsedMs !== undefined && (
        <small>已保存累積轉檔耗時：{formatRenderClock(resumeOffer.cumulativeElapsedMs)}</small>
      )}
      {resumeOffer.lastError && <small>{resumeOffer.lastError}</small>}
    </>
  );
}

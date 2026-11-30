import type { RenderResumeOffer, ResumeStorageAnalysis } from "../../../shared/domain";
import { formatBytes } from "../../format";

export interface ResumeStorageAnalysisViewProps {
  resumeStorageAnalysis: ResumeStorageAnalysis | undefined;
  resumeOffer: RenderResumeOffer;
  storageActionBusy: boolean;
  executeSuggestedStoragePlan: () => Promise<void>;
}

export function ResumeStorageAnalysisView({
  resumeStorageAnalysis,
  resumeOffer,
  storageActionBusy,
  executeSuggestedStoragePlan,
}: ResumeStorageAnalysisViewProps) {
  return (
    <>
      {resumeStorageAnalysis?.checkpointId === resumeOffer.checkpointId && (
        <section className="resume-storage-analysis" aria-label="Resume 儲存空間分析">
          <strong>續轉前 TEMP 空間分析</strong>
          <small>
            剩餘峰值需求約 {formatBytes(resumeStorageAnalysis.estimate.peakAdditionalBytes)}； 剩餘畫面{" "}
            {formatBytes(resumeStorageAnalysis.estimate.remainingVideoBytes)}、音訊{" "}
            {formatBytes(resumeStorageAnalysis.estimate.remainingAudioBytes)}、 中繼峰值{" "}
            {formatBytes(resumeStorageAnalysis.estimate.intermediatePeakBytes)}、成品{" "}
            {formatBytes(resumeStorageAnalysis.estimate.finalOutputBytes)}。
          </small>
          {resumeStorageAnalysis.failureKind && (
            <small className="warning-text">
              {resumeStorageAnalysis.failureKind === "APP_PREEMPTIVE_DISK_PAUSE"
                ? "上次由 APP 空間安全閘暫停；FFmpeg 未回報 ENOSPC。"
                : "上次收到 FFmpeg ENOSPC（磁碟寫入空間不足）；已保留 checkpoint 供續轉分析。"}
              {resumeStorageAnalysis.failedPath ? ` 失敗路徑：${resumeStorageAnalysis.failedPath}` : ""}
            </small>
          )}
          <div className="resume-storage-volumes">
            {resumeStorageAnalysis.volumes.map((volume) => (
              <article key={volume.locationId}>
                <strong>
                  {volume.volume} ·{" "}
                  {volume.role === "FINAL_OUTPUT" ? "成品" : volume.role === "PRIMARY" ? "主要 TEMP" : "備援 TEMP"}
                </strong>
                <span>
                  可用 {formatBytes(volume.freeBytes)} · Soft Reserve {formatBytes(volume.softReserveBytes)} · Hard
                  Safety Limit {formatBytes(volume.hardSafetyLimitBytes)}
                </span>
                <span>
                  TEMP {formatBytes(volume.tempUsageBytes)}（完成片段 {formatBytes(volume.completedBytes)}
                  ，可搬移 {formatBytes(volume.movableBytes)}）
                </span>
                {volume.role === "FINAL_OUTPUT" && !volume.osSafetyHealthy && (
                  <span className="warning-text">輸出位置未通過 OS 寫入安全檢查。</span>
                )}
              </article>
            ))}
          </div>
          <small>{resumeStorageAnalysis.plan.reason}</small>
          {resumeStorageAnalysis.plan.moveItems.length > 0 && (
            <>
              <div className="resume-storage-plan-list">
                {resumeStorageAnalysis.plan.moveItems.map((item) => (
                  <span key={item.artifactId}>
                    {item.sourcePath} → {item.destinationPath} · {formatBytes(item.sizeBytes)}
                  </span>
                ))}
                <strong>
                  搬移後主要 TEMP 預估可用 {formatBytes(resumeStorageAnalysis.plan.expectedPrimaryFreeAfterBytes)}
                </strong>
              </div>
              <button
                className="secondary-button"
                type="button"
                disabled={storageActionBusy}
                onClick={() => void executeSuggestedStoragePlan()}
              >
                {storageActionBusy ? "正在複製、驗證與更新 checkpoint…" : "檢視搬移與續轉步驟…"}
              </button>
            </>
          )}
          {resumeStorageAnalysis.plan.action === "SAFE_PAUSE" && (
            <small className="warning-text">
              目前估算無法安全續轉；先處理下方已驗證的 TEMP 清理項目，或改用其他磁碟。
            </small>
          )}
        </section>
      )}
    </>
  );
}

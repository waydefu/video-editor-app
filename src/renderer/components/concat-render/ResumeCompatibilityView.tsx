import type { RenderResumeOffer, ResumeCompatibilityReport } from "../../../shared/domain";
import { formatRenderClock } from "../../format";
import { compatibilityStatusLabel } from "./render-format";

export interface ResumeCompatibilityViewProps {
  resumeCompatibility: ResumeCompatibilityReport | undefined;
  resumeOffer: RenderResumeOffer;
}

export function ResumeCompatibilityView({ resumeCompatibility, resumeOffer }: ResumeCompatibilityViewProps) {
  return (
    <>
      {resumeCompatibility && resumeCompatibility.checkpointId === resumeOffer.checkpointId && (
        <section className="resume-compat-report" aria-label="Resume 相容性報告">
          <strong>Resume 相容性報告</strong>
          <div className="resume-compat-domains">
            <span>{compatibilityStatusLabel(resumeCompatibility.video, "影片")}</span>
            <span>{compatibilityStatusLabel(resumeCompatibility.timeline, "時間線")}</span>
            <span>{compatibilityStatusLabel(resumeCompatibility.baseAudio, "基礎音軌")}</span>
            <span>{compatibilityStatusLabel(resumeCompatibility.storage, "暫存位置")}</span>
            <span>{compatibilityStatusLabel(resumeCompatibility.uploadSettings, "YouTube 設定")}</span>
            <span>{compatibilityStatusLabel(resumeCompatibility.appVersion, "App 版本")}</span>
          </div>
          <small>
            可重用 {resumeCompatibility.reusableSegmentCount} 個片段（
            {formatRenderClock(resumeCompatibility.reusableDurationMs)}）； 需重建{" "}
            {resumeCompatibility.invalidSegmentCount} 個片段。
          </small>
          <small>
            舊 partial.mkv：
            {resumeCompatibility.partialRecovery === "RECOVERABLE"
              ? "可恢復"
              : resumeCompatibility.partialRecovery === "NOT_FOUND"
                ? "未找到"
                : resumeCompatibility.partialRecovery === "INVALID"
                  ? "無法驗證"
                  : "待確認"}
            {resumeCompatibility.migrationRequired ? "；續轉前會執行 checkpoint migration" : ""}
            {resumeCompatibility.sourceCheckpointPreserved ? "；原 checkpoint 保留" : ""}
          </small>
          {(
            [
              ["影片", resumeCompatibility.video],
              ["時間線", resumeCompatibility.timeline],
              ["基礎音軌", resumeCompatibility.baseAudio],
            ] as const
          )
            .filter((item) => item[1].status === "UNKNOWN")
            .map(([label, domain]) => (
              <small className="warning-text" key={label}>
                {label}：{domain.reason}
              </small>
            ))}
          {resumeCompatibility.decision === "NEEDS_ANALYSIS" && (
            <small className="warning-text">
              目前無法證明這些片段與現行時間線相容，因此暫停續轉；請先確認來源與時間線，原 checkpoint 仍保留。
            </small>
          )}
          {resumeCompatibility.decision === "FULL_RERENDER" && (
            <small className="warning-text">
              驗證結果要求完整重新轉檔；此續轉操作已停用，請確認新內容後從一般轉檔流程開始。
            </small>
          )}
          {resumeCompatibility.video.oldValue && <small>影片舊值：{resumeCompatibility.video.oldValue}</small>}
          {resumeCompatibility.video.newValue && <small>影片新值：{resumeCompatibility.video.newValue}</small>}
          {resumeCompatibility.timeline.oldValue && <small>時間線舊值：{resumeCompatibility.timeline.oldValue}</small>}
          {resumeCompatibility.timeline.newValue && <small>時間線新值：{resumeCompatibility.timeline.newValue}</small>}
          {resumeCompatibility.baseAudio.oldValue && (
            <small>基礎音軌舊值：{resumeCompatibility.baseAudio.oldValue}</small>
          )}
          {resumeCompatibility.baseAudio.newValue && (
            <small>基礎音軌新值：{resumeCompatibility.baseAudio.newValue}</small>
          )}
          {resumeCompatibility.storage.oldValue && (
            <small>
              暫存位置：{resumeCompatibility.storage.oldValue} → {resumeCompatibility.storage.newValue ?? "未設定"}
            </small>
          )}
          {resumeCompatibility.uploadSettings.oldValue && (
            <small>YouTube 設定舊值：{resumeCompatibility.uploadSettings.oldValue}</small>
          )}
          {resumeCompatibility.uploadSettings.newValue && (
            <small>YouTube 設定新值：{resumeCompatibility.uploadSettings.newValue}</small>
          )}
          {resumeCompatibility.appVersion.oldValue && (
            <small>App 舊版本：{resumeCompatibility.appVersion.oldValue}</small>
          )}
          {resumeCompatibility.appVersion.newValue && (
            <small>App 新版本：{resumeCompatibility.appVersion.newValue}</small>
          )}
        </section>
      )}
    </>
  );
}

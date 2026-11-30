import type { ConcatRenderProgress } from "../../../shared/domain";
import { formatBytes, formatRenderClock } from "../../format";
import { progressLabel } from "./render-format";

export interface RenderProgressPanelProps {
  progress: ConcatRenderProgress | undefined;
  displayedAttemptElapsedMs: number | undefined;
  displayedCumulativeElapsedMs: number | undefined;
  monitoring: boolean;
}

export function RenderProgressPanel({
  progress,
  displayedAttemptElapsedMs,
  displayedCumulativeElapsedMs,
  monitoring,
}: RenderProgressPanelProps) {
  return (
    <section className="render-progress" aria-live="polite">
      <div>
        <strong>{progressLabel(progress)}</strong>
        <span>{Math.round(progress?.percent ?? 0)}%</span>
      </div>
      <progress max="100" value={progress?.percent ?? 0} />
      {progress?.currentSegment && <strong>{progress.currentSegment}</strong>}
      {displayedAttemptElapsedMs !== undefined && (
        <div className="render-elapsed-status">
          <strong>已耗時：{formatRenderClock(displayedAttemptElapsedMs)}</strong>
          {displayedCumulativeElapsedMs !== undefined && displayedCumulativeElapsedMs !== displayedAttemptElapsedMs && (
            <span>累積轉檔耗時：{formatRenderClock(displayedCumulativeElapsedMs)}</span>
          )}
          {progress?.estimatedRemainingMs !== undefined && (
            <span>目前 FFmpeg 階段預估剩餘：{formatRenderClock(progress.estimatedRemainingMs)}</span>
          )}
        </div>
      )}
      {progress?.resourceUsage && (
        <details className="render-runtime-details">
          <summary>詳細資訊（資源使用）</summary>
          <div className="render-runtime-resources">
            <span>編碼器：{progress.resourceUsage.encoderName ?? "偵測中"}</span>
            <span>解碼器：{progress.resourceUsage.decoderName ?? "偵測中"}</span>
            <span>RAM 可用：{formatBytes(progress.resourceUsage.availableRamBytes)}</span>
            <span>FFmpeg RAM：{formatBytes(progress.resourceUsage.ffmpegPrivateBytes ?? 0)}</span>
            <span>App RAM：{formatBytes(progress.resourceUsage.appWorkingSetBytes)}</span>
            {progress.resourceUsage.cpuUsagePercent !== undefined && (
              <span>CPU 使用率：{progress.resourceUsage.cpuUsagePercent.toFixed(0)}%</span>
            )}
            {progress.resourceUsage.gpuEncodeUsagePercent !== undefined && (
              <span>GPU 編碼使用率：{progress.resourceUsage.gpuEncodeUsagePercent.toFixed(0)}%</span>
            )}
            {progress.resourceUsage.gpuDecodeUsagePercent !== undefined && (
              <span>GPU 解碼使用率：{progress.resourceUsage.gpuDecodeUsagePercent.toFixed(0)}%</span>
            )}
            {progress.resourceUsage.gpuComputeUsagePercent !== undefined && (
              <span>GPU 運算使用率：{progress.resourceUsage.gpuComputeUsagePercent.toFixed(0)}%</span>
            )}
            {progress.resourceUsage.vramUsedBytes !== undefined && (
              <span>
                VRAM：{formatBytes(progress.resourceUsage.vramUsedBytes)}
                {progress.resourceUsage.vramTotalBytes
                  ? ` / ${formatBytes(progress.resourceUsage.vramTotalBytes)}`
                  : ""}
              </span>
            )}
            {progress.resourceUsage.currentJobs !== undefined && (
              <span>目前平行工作：{progress.resourceUsage.currentJobs}</span>
            )}
            {progress.resourceUsage.ffmpegFps !== undefined && (
              <span>FFmpeg FPS：{progress.resourceUsage.ffmpegFps.toFixed(1)}</span>
            )}
            {progress.resourceUsage.ffmpegSpeed !== undefined && (
              <span>speed={progress.resourceUsage.ffmpegSpeed.toFixed(2)}x</span>
            )}
            {progress.resourceUsage.diskReadBytesPerSecond !== undefined && (
              <span>SSD 讀取：{formatBytes(progress.resourceUsage.diskReadBytesPerSecond)}/秒</span>
            )}
            {progress.resourceUsage.diskWriteBytesPerSecond !== undefined && (
              <span>SSD 寫入：{formatBytes(progress.resourceUsage.diskWriteBytesPerSecond)}/秒</span>
            )}
            <span>
              SSD 輸出可用：
              {progress.resourceUsage.unavailableVolumes?.includes("OUTPUT")
                ? "無法取得"
                : formatBytes(progress.resourceUsage.outputDriveFreeBytes)}
            </span>
            <span>
              TEMP 可用：
              {progress.resourceUsage.unavailableVolumes?.includes("TEMP")
                ? "無法取得"
                : formatBytes(progress.resourceUsage.tempDriveFreeBytes)}
            </span>
            <span>SSD / TEMP 工作檔：{formatBytes(progress.resourceUsage.renderWorkingBytes ?? 0)}</span>
          </div>
        </details>
      )}
      {progress?.diskStatus && (
        <div className={`render-runtime-resources is-${progress.diskStatus.pressureLevel.toLowerCase()}`}>
          <span>TEMP 磁碟：{progress.diskStatus.tempVolume}</span>
          <span>TEMP 可用：{formatBytes(progress.diskStatus.tempFreeBytes)}</span>
          <span>中繼／TEMP：{formatBytes(progress.diskStatus.renderTempBytes)}</span>
          <span>輸出磁碟：{progress.diskStatus.outputVolume}</span>
          <span>輸出可用：{formatBytes(progress.diskStatus.outputFreeBytes)}</span>
          <span>目前輸出：{formatBytes(progress.diskStatus.finalOutputBytes)}</span>
          <span>預估尚需寫入：{formatBytes(progress.diskStatus.estimatedRemainingWriteBytes)}</span>
          <span>磁碟狀態：{progress.diskStatus.pressureLevel}</span>
          {progress.diskStatus.volumes
            ?.filter((item) => item.role !== "FINAL_OUTPUT")
            .map((item) => (
              <span key={item.locationId} title={item.path}>
                {item.role === "PRIMARY" ? "主要 TEMP" : "備援 TEMP"} {item.volume}： 可用 {formatBytes(item.freeBytes)}
                ／工作檔 {formatBytes(item.currentBytes)}／ 保留 {formatBytes(item.reserveBytes)}
                {item.activeJobCount > 0 ? `／目前 ${item.activeJobCount} 個工作` : ""}
                {item.availableForNextJob ? "／可接下一工作" : "／暫不可接新工作"}
              </span>
            ))}
          {progress.diskStatus.volumes?.some((item) => item.role !== "FINAL_OUTPUT" && item.activeJobCount > 0) && (
            <strong>
              目前工作磁碟：
              {progress.diskStatus.volumes
                .filter((item) => item.role !== "FINAL_OUTPUT" && item.activeJobCount > 0)
                .map((item) => item.volume)
                .join("、")}
            </strong>
          )}
          {progress.diskStatus.volumes?.some((item) => item.role !== "FINAL_OUTPUT" && item.availableForNextJob) && (
            <strong>
              下一工作可用：
              {progress.diskStatus.volumes
                .filter((item) => item.role !== "FINAL_OUTPUT" && item.availableForNextJob)
                .map((item) => item.volume)
                .join(" → ")}
            </strong>
          )}
        </div>
      )}
      {monitoring && <small>已從背景轉檔接回監控中；再按 × 回主畫面也不會中斷。</small>}
      <small>
        可取消；若已有足夠畫面，App 會要求編碼器安全寫完 MP4 結尾並保留較短成品。太早取消、無法驗證播放時才會清除
        partial。來源不受影響。 按右上 × 可回主畫面改字幕或做其他工作，轉檔會繼續；本次成品使用開始轉檔時的內容。
      </small>
    </section>
  );
}

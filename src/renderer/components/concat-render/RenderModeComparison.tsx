import type { ConcatRenderEstimate } from "../../../shared/domain";
import { formatBytes, formatDuration } from "../../format";
import { largestDiskContributors } from "./render-format";
import type { RenderResourceProfile } from "./render-plan";

export interface RenderModeComparisonProps {
  renderEstimate: ConcatRenderEstimate;
  resourceProfile: RenderResourceProfile;
}

export function RenderModeComparison({ renderEstimate, resourceProfile }: RenderModeComparisonProps) {
  return (
    <div className="render-mode-comparison" role="table" aria-label="三種轉檔資源策略比較">
      {(
        [
          [
            "LOW_DISK",
            "低磁碟／低記憶體",
            renderEstimate.modeEstimates.lowDisk ?? renderEstimate.modeEstimates.lowMemory,
          ],
          ["BALANCED", "平衡", renderEstimate.modeEstimates.balanced ?? renderEstimate.modeEstimates.normal],
          ["HIGH_SPEED", "高速", renderEstimate.modeEstimates.highSpeed ?? renderEstimate.modeEstimates.normal],
        ] as const
      ).map(([profile, label, mode]) => {
        const selected = profile === resourceProfile;
        const difference =
          profile === "LOW_DISK"
            ? "最低 SSD／RAM；較慢"
            : profile === "BALANCED"
              ? "資源與速度折衷"
              : "較快；SSD／RAM 較高";
        return (
          <article
            key={profile}
            className={`render-mode-estimate is-${mode.warningLevel.toLowerCase()} ${selected ? "is-selected" : ""}`}
            aria-label={`${label}${selected ? "，目前選擇" : ""}`}
          >
            <header>
              <strong>{label}</strong>
              {selected && <span>目前選擇</span>}
            </header>
            <dl>
              <div>
                <dt>預估 SSD 工作空間</dt>
                <dd>約 {formatBytes(mode.estimatedTemporaryBytes)}</dd>
              </div>
              <div>
                <dt>畫面／Base Audio 可重用 Master</dt>
                <dd>
                  約 {formatBytes(mode.estimatedReusableMasterBytes ?? 0)}（供只改音訊時 -c:v copy；每專案最近 1 份）
                </dd>
              </div>
              <div>
                <dt>預估 RAM 峰值</dt>
                <dd>約 {formatBytes(mode.estimatedPeakRamBytes)}</dd>
              </div>
              <div>
                <dt>預估處理時間</dt>
                <dd>理論約 {formatDuration(mode.estimatedRenderTimeMs)}（開始後以實測 speed 校正）</dd>
              </div>
              <div>
                <dt>與另一模式差異</dt>
                <dd>{difference}</dd>
              </div>
              <div>
                <dt>同時載入上限</dt>
                <dd>{mode.maximumSimultaneousInputs} 個輸入</dd>
              </div>
              <div>
                <dt>平行工作上限</dt>
                <dd>{mode.maximumParallelJobs ?? 1} 個 FFmpeg 工作</dd>
              </div>
              <div>
                <dt>分段工作</dt>
                <dd>{mode.usesSegmentedPipeline ? `${mode.intermediateJobCount} 個中繼工作` : "單次 pipeline"}</dd>
              </div>
            </dl>
            {mode.diskBreakdown && (
              <details className="render-disk-breakdown">
                <summary>SSD 峰值明細</summary>
                <dl>
                  <div>
                    <dt>Render TEMP</dt>
                    <dd>{mode.diskBreakdown.tempPath ?? mode.diskBreakdown.tempVolume}</dd>
                  </div>
                  <div>
                    <dt>TEMP 峰值</dt>
                    <dd>約 {formatBytes(mode.diskBreakdown.tempPeakBytes ?? mode.diskBreakdown.peakWorkingBytes)}</dd>
                  </div>
                  <div>
                    <dt>輸出峰值</dt>
                    <dd>
                      約{" "}
                      {formatBytes(mode.diskBreakdown.outputPeakBytes ?? mode.diskBreakdown.estimatedFinalOutputBytes)}
                    </dd>
                  </div>
                  <div>
                    <dt>中繼片段</dt>
                    <dd>約 {formatBytes(mode.diskBreakdown.remainingIntermediatePeakBytes)}</dd>
                  </div>
                  <div>
                    <dt>同時 partial</dt>
                    <dd>約 {formatBytes(mode.diskBreakdown.concurrentPartialPeakBytes)}</dd>
                  </div>
                  <div>
                    <dt>分段建立峰值</dt>
                    <dd>約 {formatBytes(mode.diskBreakdown.segmentBuildPeakBytes ?? 0)}</dd>
                  </div>
                  <div>
                    <dt>Master 建立峰值</dt>
                    <dd>約 {formatBytes(mode.diskBreakdown.baseMasterBuildPeakBytes ?? 0)}</dd>
                  </div>
                  <div>
                    <dt>後製混音／Mux 峰值</dt>
                    <dd>約 {formatBytes(mode.diskBreakdown.postAudioMuxPeakBytes ?? 0)}</dd>
                  </div>
                  <div>
                    <dt>音訊 TEMP</dt>
                    <dd>約 {formatBytes(mode.diskBreakdown.audioTemporaryBytes)}</dd>
                  </div>
                  <div>
                    <dt>最終成品</dt>
                    <dd>約 {formatBytes(mode.diskBreakdown.estimatedFinalOutputBytes)}</dd>
                  </div>
                  <div>
                    <dt>安全保留</dt>
                    <dd>約 {formatBytes(mode.diskBreakdown.safetyReserveBytes)}</dd>
                  </div>
                  <div>
                    <dt>TEMP 目前可用</dt>
                    <dd>{formatBytes(mode.diskBreakdown.currentTempFreeBytes ?? 0)}</dd>
                  </div>
                  <div>
                    <dt>輸出目前可用</dt>
                    <dd>{formatBytes(mode.diskBreakdown.currentOutputFreeBytes ?? 0)}</dd>
                  </div>
                </dl>
                <div className="render-disk-why">
                  <strong>為何需要這些空間？</strong>
                  <ol>
                    {largestDiskContributors(mode.diskBreakdown).map((item) => (
                      <li key={item.label}>
                        {item.label}：約 {formatBytes(item.bytes)}
                      </li>
                    ))}
                  </ol>
                  <small>峰值依檔案生命週期取最大同時存在量，不是把所有階段曾產生的檔案相加。</small>
                </div>
              </details>
            )}
            {mode.warnings.map((warning) => (
              <p key={warning} className="mode-resource-warning">
                ⚠ {warning}
              </p>
            ))}
          </article>
        );
      })}
    </div>
  );
}

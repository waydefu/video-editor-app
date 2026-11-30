import type { ConcatRenderEstimate } from "../../../shared/domain";
import { formatBytes } from "../../format";

export interface RenderResourceSummaryProps {
  renderEstimate: ConcatRenderEstimate;
}

export function RenderResourceSummary({ renderEstimate }: RenderResourceSummaryProps) {
  return (
    <div className="render-resource-summary">
      <span>預估成品：約 {formatBytes(renderEstimate.estimatedOutputBytes)}</span>
      <span>
        {renderEstimate.driveRoot || "輸出磁碟"} 可用：{formatBytes(renderEstimate.currentFreeBytes)}
      </span>
      {renderEstimate.requiredFreeBytes !== undefined && renderEstimate.safetyMarginBytes !== undefined && (
        <span>
          最低估算可用空間：{formatBytes(renderEstimate.requiredFreeBytes)}；額外建議餘量：{" "}
          {formatBytes(renderEstimate.safetyMarginBytes)}（僅供規劃，與 Soft Reserve／Hard Safety Limit 分開）
        </span>
      )}
      <span>目前可用 RAM：{formatBytes(renderEstimate.currentAvailableRamBytes)}</span>
      {renderEstimate.systemResources && (
        <>
          <span>App RAM：約 {formatBytes(renderEstimate.systemResources.appWorkingSetBytes)}</span>
          <span>其他程式 RAM：約 {formatBytes(renderEstimate.systemResources.otherProgramsRamBytes)}</span>
          <span>
            Pagefile：
            {renderEstimate.systemResources.pagefileEnabled
              ? `${formatBytes(renderEstimate.systemResources.pagefileUsedBytes ?? 0)} / ${formatBytes(renderEstimate.systemResources.pagefileTotalBytes ?? 0)}`
              : "未啟用"}
          </span>
          {renderEstimate.systemResources.committedBytes && renderEstimate.systemResources.commitLimitBytes && (
            <span>
              System Commit：{formatBytes(renderEstimate.systemResources.committedBytes)} /{" "}
              {formatBytes(renderEstimate.systemResources.commitLimitBytes)}
            </span>
          )}
          <span>
            TEMP 可用：
            {renderEstimate.systemResources.unavailableVolumes?.includes("TEMP")
              ? "無法取得"
              : formatBytes(renderEstimate.systemResources.tempDriveFreeBytes)}
          </span>
          {renderEstimate.systemResources.cpuUsagePercent !== undefined && (
            <span>目前 CPU：{renderEstimate.systemResources.cpuUsagePercent.toFixed(0)}%</span>
          )}
          {renderEstimate.systemResources.gpuUsagePercent !== undefined && (
            <span>目前 GPU：{renderEstimate.systemResources.gpuUsagePercent.toFixed(0)}%</span>
          )}
          {renderEstimate.systemResources.gpuEncodeUsagePercent !== undefined && (
            <span>GPU Encode：{renderEstimate.systemResources.gpuEncodeUsagePercent.toFixed(0)}%</span>
          )}
          {renderEstimate.systemResources.gpuDecodeUsagePercent !== undefined && (
            <span>GPU Decode：{renderEstimate.systemResources.gpuDecodeUsagePercent.toFixed(0)}%</span>
          )}
          {renderEstimate.systemResources.gpuComputeUsagePercent !== undefined && (
            <span>GPU Compute：{renderEstimate.systemResources.gpuComputeUsagePercent.toFixed(0)}%</span>
          )}
          {renderEstimate.systemResources.vramUsedBytes !== undefined && (
            <span>
              VRAM：{formatBytes(renderEstimate.systemResources.vramUsedBytes)}
              {renderEstimate.systemResources.vramTotalBytes
                ? ` / ${formatBytes(renderEstimate.systemResources.vramTotalBytes)}`
                : ""}
            </span>
          )}
        </>
      )}
      {renderEstimate.runtimePolicy && (
        <span>
          目前模式 RAM 預算：約 {formatBytes(renderEstimate.runtimePolicy.renderRamBudgetBytes)}
          ；保留系統 {formatBytes(renderEstimate.runtimePolicy.systemSafetyReserveBytes)}；平行工作{" "}
          {renderEstimate.runtimePolicy.initialParallelJobs}→{renderEstimate.runtimePolicy.maximumParallelJobs}
        </span>
      )}
    </div>
  );
}

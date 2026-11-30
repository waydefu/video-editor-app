import type { ConcatRenderEstimate, RenderTempLocationStatus } from "../../../shared/domain";
import { formatBytes } from "../../format";
import { combinedTempCapacity } from "./render-format";

export interface DualTempSummaryProps {
  renderEstimate: ConcatRenderEstimate;
  tempLocationStatuses: RenderTempLocationStatus[];
  tempLocationSelection: "AUTO" | "PRIMARY" | "FALLBACK";
  preflightPrimary: RenderTempLocationStatus | undefined;
  preflightFallback: RenderTempLocationStatus | undefined;
  roughPrimaryTempBytes: number;
  roughFallbackTempBytes: number;
}

export function DualTempSummary({
  renderEstimate,
  tempLocationStatuses,
  tempLocationSelection,
  preflightPrimary,
  preflightFallback,
  roughPrimaryTempBytes,
  roughFallbackTempBytes,
}: DualTempSummaryProps) {
  return (
    <div className="render-resource-summary" aria-label="雙磁碟 TEMP 預估">
      <span>
        下一工作約需 TEMP：{formatBytes(renderEstimate.estimatedNextTempJobBytes ?? 0)}
        （單一磁碟須可容納，不合併容量）
      </span>
      <span>
        預計下一工作：
        {renderEstimate.tempLocationStatuses?.find((item) => item.id === renderEstimate.selectedTempLocationId)
          ?.volume ?? "目前無可用 TEMP 磁碟"}
      </span>
      <span>
        主要／備援可排程總量：
        {formatBytes(combinedTempCapacity(renderEstimate.tempLocationStatuses ?? tempLocationStatuses))}
        （相同磁碟不重複計算；僅表示分段總容量）
      </span>
      <span>
        本次 TEMP 同時佔用峰值粗估：約 {formatBytes(renderEstimate.estimatedTemporaryBytes ?? 0)}
        ；每個工作仍須單獨放得進一顆磁碟。
      </span>
      {tempLocationSelection === "AUTO" && preflightPrimary && preflightFallback && (
        <span>
          依主要→備援順位粗估：{preflightPrimary.volume} 約 {formatBytes(roughPrimaryTempBytes)}，
          {preflightFallback.volume} 約 {formatBytes(roughFallbackTempBytes)}
          （僅供空間規劃；實際依片段大小與完成時間切換）。
        </span>
      )}
      {(renderEstimate.estimatedTemporaryBytes ?? 0) >
        combinedTempCapacity(renderEstimate.tempLocationStatuses ?? tempLocationStatuses) && (
        <span className="warning-text">
          預估 TEMP 峰值高於目前雙磁碟可排程總量；若後續工作無法容納，將在安全邊界暫停。續轉可重用資料不會重新寫入。
        </span>
      )}
      {renderEstimate.outputVolumeCanRender === false && (
        <span className="warning-text">最終輸出磁碟不足；TEMP 備援不能代替成品空間。</span>
      )}
    </div>
  );
}

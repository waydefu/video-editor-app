import type { ConcatRenderEstimate } from "../../../shared/domain";

export interface PreflightWorkloadActionsProps {
  renderEstimate: ConcatRenderEstimate;
  rendering: boolean;
  discardReusableMaster: () => Promise<void>;
}

export function PreflightWorkloadActions({
  renderEstimate,
  rendering,
  discardReusableMaster,
}: PreflightWorkloadActionsProps) {
  return (
    <>
      <p className="render-workload-note">
        依目前 {renderEstimate.workload.visualInputCount} 個輸入（影片 {renderEstimate.workload.videoInputCount}、照片{" "}
        {renderEstimate.workload.photoInputCount}
        、插入素材 {renderEstimate.workload.insertedInputCount}）、加權來源約{" "}
        {Math.round(renderEstimate.workload.weightedSourceWidth)} ×{" "}
        {Math.round(renderEstimate.workload.weightedSourceHeight)}／
        {renderEstimate.workload.weightedSourceFps.toFixed(1)} FPS 動態估算。
      </p>
      <button
        className="tertiary-button"
        type="button"
        disabled={rendering}
        onClick={() => void discardReusableMaster()}
      >
        清理此專案可重建的畫面 Master
      </button>
    </>
  );
}

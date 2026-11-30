import { TempLocationControls } from "./TempLocationControls";
import { TempLocationList } from "./TempLocationList";
import { DualTempSummary } from "./DualTempSummary";
import { RenderResourceSummary } from "./RenderResourceSummary";
import { RenderModeComparison } from "./RenderModeComparison";
import { PreflightWorkloadActions } from "./PreflightWorkloadActions";
import type { ConcatRenderEstimate, RenderTempLocationConfig, RenderTempLocationStatus } from "../../../shared/domain";
import type { RenderResourceProfile } from "./render-plan";
import type { Dispatch, SetStateAction } from "react";

export interface RenderPreflightSectionProps {
  renderEstimate: ConcatRenderEstimate | undefined;
  estimateBusy: boolean;
  rendering: boolean;
  tempLocationSelection: "AUTO" | "PRIMARY" | "FALLBACK";
  changeTempSelection: (selection: "AUTO" | "PRIMARY" | "FALLBACK") => void;
  tempLocations: RenderTempLocationConfig[];
  setAutoFallback: (enabled: boolean) => void;
  addTempLocation: () => Promise<void>;
  tempLocationStatuses: RenderTempLocationStatus[];
  setTempLocations: Dispatch<SetStateAction<RenderTempLocationConfig[]>>;
  changeTempReserve: (id: string, value: string) => void;
  saveTempLocations: (next: RenderTempLocationConfig[]) => Promise<void>;
  chooseTempLocation: (id: string) => Promise<void>;
  moveTempLocation: (index: number, delta: 1 | -1) => void;
  preflightPrimary: RenderTempLocationStatus | undefined;
  preflightFallback: RenderTempLocationStatus | undefined;
  roughPrimaryTempBytes: number;
  roughFallbackTempBytes: number;
  resourceProfile: RenderResourceProfile;
  discardReusableMaster: () => Promise<void>;
  estimateError: string | undefined;
}

export function RenderPreflightSection({
  renderEstimate,
  estimateBusy,
  rendering,
  tempLocationSelection,
  changeTempSelection,
  tempLocations,
  setAutoFallback,
  addTempLocation,
  tempLocationStatuses,
  setTempLocations,
  changeTempReserve,
  saveTempLocations,
  chooseTempLocation,
  moveTempLocation,
  preflightPrimary,
  preflightFallback,
  roughPrimaryTempBytes,
  roughFallbackTempBytes,
  resourceProfile,
  discardReusableMaster,
  estimateError,
}: RenderPreflightSectionProps) {
  return (
    <section
      className={`render-preflight ${renderEstimate && !renderEstimate.canRender ? "is-blocked" : ""}`}
      aria-label="轉檔前容量與時間預估"
    >
      <header>
        <div>
          <span className="eyebrow">RENDER PREFLIGHT</span>
          <h3>轉檔前預估</h3>
        </div>
        {estimateBusy && <span className="spinner" />}
      </header>
      <TempLocationControls
        rendering={rendering}
        tempLocationSelection={tempLocationSelection}
        changeTempSelection={changeTempSelection}
        tempLocations={tempLocations}
        setAutoFallback={setAutoFallback}
        addTempLocation={addTempLocation}
      />
      <TempLocationList
        tempLocations={tempLocations}
        renderEstimate={renderEstimate}
        tempLocationStatuses={tempLocationStatuses}
        rendering={rendering}
        setTempLocations={setTempLocations}
        changeTempReserve={changeTempReserve}
        saveTempLocations={saveTempLocations}
        chooseTempLocation={chooseTempLocation}
        moveTempLocation={moveTempLocation}
      />
      {renderEstimate ? (
        <>
          <DualTempSummary
            renderEstimate={renderEstimate}
            tempLocationStatuses={tempLocationStatuses}
            tempLocationSelection={tempLocationSelection}
            preflightPrimary={preflightPrimary}
            preflightFallback={preflightFallback}
            roughPrimaryTempBytes={roughPrimaryTempBytes}
            roughFallbackTempBytes={roughFallbackTempBytes}
          />
          <RenderResourceSummary renderEstimate={renderEstimate} />
          <RenderModeComparison renderEstimate={renderEstimate} resourceProfile={resourceProfile} />
          <PreflightWorkloadActions
            renderEstimate={renderEstimate}
            rendering={rendering}
            discardReusableMaster={discardReusableMaster}
          />
        </>
      ) : (
        <p>
          {estimateError ??
            (estimateBusy ? "正在讀取輸出磁碟與編碼設定…" : "選定輸出位置後會顯示預估檔案大小、時間與硬碟餘量。")}
        </p>
      )}
      {(estimateError || (renderEstimate?.warning && !renderEstimate.canRender)) && (
        <p className="render-preflight-warning" role="alert">
          ⚠ {estimateError ?? renderEstimate?.warning}
        </p>
      )}
      <small>
        估算會因畫面複雜度、字幕、浮水印、配樂及其他程式負載而變動；App
        會在真正開始前再次檢查。低記憶體模式會把暫存需求一併納入；短期中繼會清除，但每個專案保留最近 1 份可重建畫面
        Master，供只改音訊時直接重用。
      </small>
    </section>
  );
}

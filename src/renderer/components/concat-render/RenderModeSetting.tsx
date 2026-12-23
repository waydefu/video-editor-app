import type {
  ConcatRenderEstimate,
  RenderHardwareCapabilities,
  RenderVideoCodec,
  UserPreferences,
} from "../../../shared/domain";
import type { Dispatch, SetStateAction } from "react";

export interface RenderModeSettingProps {
  isMain: boolean;
  lowMemorySegmented: boolean;
  rendering: boolean;
  setLowMemorySegmented: Dispatch<SetStateAction<boolean>>;
  setHighSpeedMode: Dispatch<SetStateAction<boolean>>;
  rememberRenderDefaults: (update: Partial<UserPreferences["renderDefaults"]>) => void;
  highSpeedMode: boolean;
  hardwareCapabilities: RenderHardwareCapabilities | undefined;
  setVideoCodec: Dispatch<SetStateAction<RenderVideoCodec>>;
  renderEstimate: ConcatRenderEstimate | undefined;
  maximumRenderRamGiB: number;
  setMaximumRenderRamGiB: Dispatch<SetStateAction<number>>;
  maximumRenderTempGiB: number | "AUTO";
  setMaximumRenderTempGiB: Dispatch<SetStateAction<number | "AUTO">>;
}

export function RenderModeSetting({
  isMain,
  lowMemorySegmented,
  rendering,
  setLowMemorySegmented,
  setHighSpeedMode,
  rememberRenderDefaults,
  highSpeedMode,
  hardwareCapabilities,
  setVideoCodec,
  renderEstimate,
  maximumRenderRamGiB,
  setMaximumRenderRamGiB,
  maximumRenderTempGiB,
  setMaximumRenderTempGiB,
}: RenderModeSettingProps) {
  return (
    <section className="setting-block low-memory-render-setting">
      <div>
        <span className="setting-step">{isMain ? "02" : "01"}</span>
        <div>
          <h3>轉檔模式</h3>
          <p>只改變 FFmpeg 的資源使用策略；影片內容、時間軸、字幕、轉場與構圖都保持一致。</p>
        </div>
      </div>
      <div className="render-mode-selector" role="radiogroup" aria-label="轉檔模式">
        <label className={lowMemorySegmented ? "is-selected" : ""}>
          <input
            aria-label="低記憶體分段轉檔模式"
            type="radio"
            name="render-mode"
            checked={lowMemorySegmented}
            disabled={rendering}
            onChange={() => {
              setLowMemorySegmented(true);
              setHighSpeedMode(false);
              rememberRenderDefaults({
                lowMemorySegmented: true,
                highSpeedMode: false,
                resourceProfile: "LOW_DISK",
              });
            }}
          />
          <span>
            <strong>低磁碟／低記憶體（預設）</strong>
            <small>1 個工作、小批次與及早回收中繼；SSD／RAM 峰值最低，但處理時間較長。</small>
          </span>
        </label>
        <label className={!lowMemorySegmented && !highSpeedMode ? "is-selected" : ""}>
          <input
            aria-label="一般轉檔模式"
            type="radio"
            name="render-mode"
            checked={!lowMemorySegmented && !highSpeedMode}
            disabled={rendering}
            onChange={() => {
              setLowMemorySegmented(false);
              setHighSpeedMode(false);
              rememberRenderDefaults({
                lowMemorySegmented: false,
                highSpeedMode: false,
                resourceProfile: "BALANCED",
              });
            }}
          />
          <span>
            <strong>一般轉檔</strong>
            <small>使用較大但仍有安全上限的動態批次；通常較快，但片段多或高解析來源會提高 RAM 峰值。</small>
          </span>
        </label>
        <label className={highSpeedMode ? "is-selected" : ""}>
          <input
            aria-label="高速轉檔模式"
            type="radio"
            name="render-mode"
            checked={highSpeedMode}
            disabled={rendering}
            onChange={() => {
              const hardwareCodec = hardwareCapabilities?.recommendedVideoCodec ?? "H264_QSV";
              setLowMemorySegmented(false);
              setHighSpeedMode(true);
              setVideoCodec(hardwareCodec);
              rememberRenderDefaults({
                lowMemorySegmented: false,
                highSpeedMode: true,
                resourceProfile: "HIGH_SPEED",
                videoCodec: hardwareCodec,
              });
            }}
          />
          <span>
            <strong>高速轉檔（實驗性）</strong>
            <small>
              依實際啟動測試與本機效能資料優先 H.264 硬體編碼；目前選擇
              {hardwareCapabilities ? ` ${hardwareCapabilities.recommendedVideoCodec}` : "會在探測完成後決定"}
              。依 CPU、GPU、RAM、 Commit 與 SSD 餘量動態調整 2–4 個工作，不會為提高速度犧牲記憶體不足的安全保留。
            </small>
          </span>
        </label>
      </div>
      {lowMemorySegmented &&
        !rendering &&
        renderEstimate &&
        renderEstimate.workload.visualInputCount >= 12 &&
        renderEstimate.modeEstimates.normal.estimatedRenderTimeMs <
          renderEstimate.modeEstimates.lowMemory.estimatedRenderTimeMs * 0.85 && (
          <div className="notice warning" role="status">
            <strong>長影片效能提示</strong>
            <span>
              目前低磁碟模式固定單工作、每批最多 4 個輸入，可能需要更多中繼層。平衡模式的理論時間較短， 但仍須由本機
              FFmpeg 實測確認。
            </span>
            <button
              type="button"
              className="secondary-button"
              disabled={
                !renderEstimate.modeEstimates.normal.canRender ||
                renderEstimate.modeEstimates.normal.warningLevel === "DANGER"
              }
              onClick={() => {
                setLowMemorySegmented(false);
                setHighSpeedMode(false);
                rememberRenderDefaults({
                  lowMemorySegmented: false,
                  highSpeedMode: false,
                  resourceProfile: "BALANCED",
                });
              }}
            >
              切換平衡模式並重新估算
            </button>
          </div>
        )}
      <div className="render-resource-budget" aria-label="轉檔資源上限">
        <label>
          APP RAM 上限
          <select
            value={maximumRenderRamGiB}
            disabled={rendering}
            onChange={(event) => {
              const value = Number(event.target.value);
              setMaximumRenderRamGiB(value);
              rememberRenderDefaults({ maximumRenderRamGiB: value });
            }}
          >
            {[8, 12, 16].map((value) => (
              <option key={value} value={value}>
                {value} GB
              </option>
            ))}
          </select>
        </label>
        <label>
          APP TEMP 工作檔上限
          <select
            value={String(maximumRenderTempGiB)}
            disabled={rendering}
            onChange={(event) => {
              const value = event.target.value === "AUTO" ? "AUTO" : Number(event.target.value);
              setMaximumRenderTempGiB(value);
              rememberRenderDefaults({ maximumRenderTempGiB: value });
            }}
          >
            {[100, 150, 200].map((value) => (
              <option key={value} value={value}>
                {value} GB
              </option>
            ))}
            <option value="AUTO">Auto</option>
          </select>
        </label>
        <small>TEMP 上限只限制 APP 工作檔；磁碟仍需額外保留安全空間。排程器預測超限時會在安全邊界等待或暫停。</small>
      </div>
    </section>
  );
}

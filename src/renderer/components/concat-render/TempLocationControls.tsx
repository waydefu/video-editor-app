import type { RenderTempLocationConfig } from "../../../shared/domain";

export interface TempLocationControlsProps {
  rendering: boolean;
  tempLocationSelection: "AUTO" | "PRIMARY" | "FALLBACK";
  changeTempSelection: (selection: "AUTO" | "PRIMARY" | "FALLBACK") => void;
  tempLocations: RenderTempLocationConfig[];
  setAutoFallback: (enabled: boolean) => void;
  addTempLocation: () => Promise<void>;
}

export function TempLocationControls({
  rendering,
  tempLocationSelection,
  changeTempSelection,
  tempLocations,
  setAutoFallback,
  addTempLocation,
}: TempLocationControlsProps) {
  return (
    <div className="render-temp-controls">
      <label>
        新工作 TEMP 選址
        <select
          disabled={rendering}
          value={tempLocationSelection}
          onChange={(event) => changeTempSelection(event.target.value as "AUTO" | "PRIMARY" | "FALLBACK")}
        >
          <option value="AUTO">自動備援（主要磁碟不足時改用備援）</option>
          <option value="PRIMARY">固定主要磁碟</option>
          <option value="FALLBACK">固定備援磁碟</option>
        </select>
      </label>
      <label className="render-temp-fallback-toggle">
        <input
          type="checkbox"
          disabled={rendering}
          checked={tempLocations.some((item) => item.role === "FALLBACK" && item.allowFallback !== false)}
          onChange={(event) => setAutoFallback(event.target.checked)}
        />
        Auto Fallback
      </label>
      <button
        className="secondary-button"
        type="button"
        disabled={rendering || tempLocations.length >= 8}
        onClick={() => void addTempLocation()}
      >
        新增 TEMP 磁碟
      </button>
      {window.sourceApp.revealRenderTemporaryFolder && (
        <button
          className="tertiary-button"
          type="button"
          disabled={rendering}
          onClick={() => void window.sourceApp.revealRenderTemporaryFolder?.()}
        >
          開啟主要 TEMP
        </button>
      )}
    </div>
  );
}

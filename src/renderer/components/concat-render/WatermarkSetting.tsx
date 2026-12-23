import type { UserPreferences } from "../../../shared/domain";
import type { Dispatch, SetStateAction } from "react";

export interface WatermarkSettingProps {
  isMain: boolean;
  includeWatermark: boolean;
  rendering: boolean;
  setIncludeWatermark: Dispatch<SetStateAction<boolean>>;
  rememberRenderDefaults: (update: Partial<UserPreferences["renderDefaults"]>) => void;
}

export function WatermarkSetting({
  isMain,
  includeWatermark,
  rendering,
  setIncludeWatermark,
  rememberRenderDefaults,
}: WatermarkSettingProps) {
  return (
    <section className="setting-block watermark-render-setting">
      <div>
        <span className="setting-step">{isMain ? "06" : "05"}</span>
        <div>
          <h3>浮水印</h3>
          <p>沿用浮水印設定頁的文字、位置、間隔與顯示時間；只控制這一次輸出是否套用。</p>
        </div>
      </div>
      <label className="subtitle-burn-toggle">
        <input
          aria-label="這次 MP4 套用浮水印"
          type="checkbox"
          checked={includeWatermark}
          disabled={rendering}
          onChange={(event) => {
            setIncludeWatermark(event.target.checked);
            rememberRenderDefaults({
              includeWatermark: event.target.checked,
            });
          }}
        />
        <span>
          <strong>這次輸出套用浮水印（預設勾選）</strong>
          <small>取消只影響本次轉檔，不會清除浮水印設定，也不會修改來源。</small>
        </span>
      </label>
    </section>
  );
}

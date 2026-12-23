import type { PreviewResolution, UserPreferences } from "../../../shared/domain";
import { RESOLUTIONS } from "./constants";
import type { Dispatch, SetStateAction } from "react";

export interface ResolutionSettingProps {
  isClip: boolean;
  isMain: boolean;
  resolution: PreviewResolution;
  rendering: boolean;
  setResolution: Dispatch<SetStateAction<PreviewResolution>>;
  rememberRenderDefaults: (update: Partial<UserPreferences["renderDefaults"]>) => void;
}

export function ResolutionSetting({
  isClip,
  isMain,
  resolution,
  rendering,
  setResolution,
  rememberRenderDefaults,
}: ResolutionSettingProps) {
  return (
    <section className="setting-block">
      <div>
        <span className="setting-step">{isClip ? "01" : isMain ? "04" : "03"}</span>
        <div>
          <h3>{isClip ? "最高解析度時間段" : "預覽解析度"}</h3>
          <p>
            {isClip
              ? "固定輸出 3840×2160，從原始來源重新編碼並套用局部放大；低於 4K 的來源只能等比放大，無法恢復不存在的細節。"
              : "固定 16:9；輸出解析度會同步套用到早期正規化、字幕排版與資源估算。直式素材保持中央原比例，左右以同源模糊填滿。"}
          </p>
        </div>
      </div>
      <div className="option-grid resolution-options" aria-label="預覽解析度">
        {RESOLUTIONS.filter((item) => !isClip || item.value === "4K").map((item) => (
          <button
            key={item.value}
            type="button"
            className={resolution === item.value ? "is-selected" : ""}
            disabled={rendering || isClip}
            aria-pressed={resolution === item.value}
            onClick={() => {
              setResolution(item.value);
              if (!isClip) rememberRenderDefaults({ resolution: item.value });
            }}
          >
            <strong>{item.label}</strong>
            <span>{item.detail}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

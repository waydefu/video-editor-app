import type { TransitionDurationSec, UserPreferences } from "../../../shared/domain";
import { TRANSITIONS } from "./constants";
import type { Dispatch, SetStateAction } from "react";

export interface TransitionSettingProps {
  isMain: boolean;
  transitionSeconds: TransitionDurationSec;
  rendering: boolean;
  setTransitionSeconds: Dispatch<SetStateAction<TransitionDurationSec>>;
  rememberRenderDefaults: (update: Partial<UserPreferences["renderDefaults"]>) => void;
}

export function TransitionSetting({
  isMain,
  transitionSeconds,
  rendering,
  setTransitionSeconds,
  rememberRenderDefaults,
}: TransitionSettingProps) {
  return (
    <section className="setting-block">
      <div>
        <span className="setting-step">{isMain ? "03" : "02"}</span>
        <div>
          <h3>交接疊化秒數</h3>
          <p>每兩個影片／照片片段交接時，同步套用影像疊化與音訊淡入淡出。</p>
        </div>
      </div>
      <div className="option-grid transition-options" aria-label="交接疊化秒數">
        {TRANSITIONS.map((value) => (
          <button
            key={value}
            type="button"
            className={transitionSeconds === value ? "is-selected" : ""}
            disabled={rendering}
            aria-pressed={transitionSeconds === value}
            onClick={() => {
              setTransitionSeconds(value);
              rememberRenderDefaults({ transitionSeconds: value });
            }}
          >
            <strong>{value}</strong>
            <span>秒</span>
          </button>
        ))}
      </div>
    </section>
  );
}

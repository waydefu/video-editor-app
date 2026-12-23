import type { BgmScopeSelection, UserPreferences } from "../../../shared/domain";
import type { Dispatch, SetStateAction } from "react";

export interface IntroBgmSettingProps {
  isMain: boolean;
  includeBgm: boolean;
  rendering: boolean;
  setIncludeBgm: Dispatch<SetStateAction<boolean>>;
  bgmScopes: BgmScopeSelection;
  updateBgmScopes: (patch: Partial<BgmScopeSelection>) => void;
  rememberRenderDefaults: (update: Partial<UserPreferences["renderDefaults"]>) => void;
  isIntro: boolean;
  prependIntro: boolean;
}

export function IntroBgmSetting({
  isMain,
  includeBgm,
  rendering,
  setIncludeBgm,
  bgmScopes,
  updateBgmScopes,
  rememberRenderDefaults,
  isIntro,
  prependIntro,
}: IntroBgmSettingProps) {
  return (
    <section className="setting-block intro-output-bgm-setting">
      <div>
        <span className="setting-step">{isMain ? "07" : "06"}</span>
        <div>
          <h3>片頭／正片 Audio</h3>
          <p>UI 分區確認，底層仍共用 Original、Voice、BGM、SFX 與 Final Mix 時間線。</p>
        </div>
      </div>
      <label className="subtitle-burn-toggle">
        <input
          aria-label="這次 MP4 嵌入 MP3 配樂"
          type="checkbox"
          checked={includeBgm}
          disabled={rendering}
          onChange={(event) => {
            const enabled = event.target.checked;
            setIncludeBgm(enabled);
            if (enabled && isMain && !bgmScopes.intro && !bgmScopes.main) updateBgmScopes({ main: true });
            rememberRenderDefaults(isIntro ? { introPreviewIncludeBgm: enabled } : { mainPreviewIncludeBgm: enabled });
          }}
        />
        <span>
          <strong>啟用 BGM</strong>
          <small>取消只關閉 BGM，不會靜音原音；離線曲目會在轉檔前明確阻擋。</small>
        </span>
      </label>
      {isMain && (
        <fieldset className="bgm-scope-options" disabled={rendering || !includeBgm}>
          <legend>Audio 範圍（片頭／正片可分開）</legend>
          <label className={!prependIntro ? "is-disabled" : ""}>
            <input
              aria-label="片頭使用 MP3 配樂"
              type="checkbox"
              checked={prependIntro && bgmScopes.intro}
              disabled={!prependIntro}
              onChange={(event) => updateBgmScopes({ intro: event.target.checked })}
            />
            <span>
              <strong>片頭 Audio · BGM</strong>
              <small>只有選片頭時，配樂會在「正片即將開始」提示頁前平滑淡出並停止。</small>
            </span>
          </label>
          <label>
            <input
              aria-label="正片使用 MP3 配樂"
              type="checkbox"
              checked={bgmScopes.main}
              onChange={(event) => updateBgmScopes({ main: event.target.checked })}
            />
            <span>
              <strong>正片 Audio · BGM</strong>
              <small>只有選正片時，配樂會在提示頁結束、正片開始時播放。</small>
            </span>
          </label>
          {!bgmScopes.main && !(prependIntro && bgmScopes.intro) && (
            <small className="inline-warning">目前未選任何範圍，這次輸出不會混入配樂。</small>
          )}
        </fieldset>
      )}
    </section>
  );
}

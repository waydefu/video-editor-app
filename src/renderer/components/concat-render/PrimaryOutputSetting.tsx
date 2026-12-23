import type {
  IntroSuggestion,
  MainStartCardOptions,
  MainStartCueSettings,
  UserPreferences,
} from "../../../shared/domain";
import type { Dispatch, SetStateAction } from "react";
import { mainStartCardLines } from "../../../shared/main-start-card";

export interface PrimaryOutputSettingProps {
  introClips: IntroSuggestion[] | undefined;
  prependIntro: boolean;
  rendering: boolean;
  setPrependIntro: Dispatch<SetStateAction<boolean>>;
  setMainStartCardConfirmed: Dispatch<SetStateAction<boolean>>;
  setShowMainStartCard: Dispatch<SetStateAction<boolean>>;
  rememberRenderDefaults: (update: Partial<UserPreferences["renderDefaults"]>) => void;
  mainStartCardConfirmed: boolean;
  mainStartCard: MainStartCardOptions;
  mainStartCue: MainStartCueSettings;
}

export function PrimaryOutputSetting({
  introClips,
  prependIntro,
  rendering,
  setPrependIntro,
  setMainStartCardConfirmed,
  setShowMainStartCard,
  rememberRenderDefaults,
  mainStartCardConfirmed,
  mainStartCard,
  mainStartCue,
}: PrimaryOutputSettingProps) {
  return (
    <section className="setting-block primary-output-setting">
      <div>
        <span className="setting-step">01</span>
        <div>
          <h3>片頭＋正片串連</h3>
          <p>這是正片輸出的第一個設定；有已確認片頭時預設勾選並放在正片最前方。</p>
        </div>
      </div>
      <label className={`subtitle-burn-toggle ${!introClips?.length ? "is-disabled" : ""}`}>
        <input
          aria-label="自動串連已確認片頭加正片"
          type="checkbox"
          checked={prependIntro}
          disabled={rendering || !introClips?.length}
          onChange={(event) => {
            const enabled = event.target.checked;
            setPrependIntro(enabled);
            setMainStartCardConfirmed(false);
            if (enabled) setShowMainStartCard(true);
            rememberRenderDefaults({ prependIntro: enabled });
          }}
        />
        <span>
          <strong>片頭（預設勾選）＋正片</strong>
          <small>
            {introClips?.length
              ? `目前會在正片前加入 ${introClips.length} 段片頭；開始前需確認 3–7 秒正片提示頁。`
              : "目前沒有已確認的片頭；請先到 AI 精彩片頭頁建立。"}
          </small>
        </span>
      </label>
      {prependIntro && introClips?.length ? (
        <div className="main-start-card-summary">
          <span>
            {mainStartCardConfirmed ? "✓ 已確認" : "尚未確認"} · {mainStartCard.durationSeconds} 秒 · 「
            {mainStartCardLines(mainStartCard)
              .map((line) => line.text)
              .join("／")}
            」 · 正片 SFX {mainStartCue.enabled ? `${(mainStartCue.durationMs / 1000).toFixed(2)} 秒` : "關閉"}
          </span>
          <button
            className="secondary-button"
            type="button"
            disabled={rendering}
            onClick={() => setShowMainStartCard(true)}
          >
            設定提示頁
          </button>
        </div>
      ) : null}
    </section>
  );
}

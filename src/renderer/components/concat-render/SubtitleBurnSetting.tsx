import type {
  SubtitleBurnInOptions,
  SubtitleBurnInTrack,
  SubtitleRenderLanguage,
  SubtitleRenderPosition,
} from "../../../shared/domain";
import { SUBTITLE_LANGUAGES, SUBTITLE_POSITIONS } from "./constants";

export interface SubtitleBurnSettingProps {
  isMain: boolean;
  isIntro: boolean;
  subtitleBurnIn: SubtitleBurnInOptions;
  confirmedSubtitleCount: number;
  subtitlesNeedReview: boolean;
  rendering: boolean;
  toggleSubtitleBurnIn: (enabled: boolean) => void;
  patchSubtitleTrack: (index: number, patch: Partial<SubtitleBurnInTrack>) => void;
  subtitleFontSizeFor: (index: number) => number;
  commitSubtitleFontSize: (index: number, input: HTMLInputElement) => void;
  updateSubtitleBurnIn: (next: SubtitleBurnInOptions) => void;
}

export function SubtitleBurnSetting({
  isMain,
  isIntro,
  subtitleBurnIn,
  confirmedSubtitleCount,
  subtitlesNeedReview,
  rendering,
  toggleSubtitleBurnIn,
  patchSubtitleTrack,
  subtitleFontSizeFor,
  commitSubtitleFontSize,
  updateSubtitleBurnIn,
}: SubtitleBurnSettingProps) {
  return (
    <section className="setting-block subtitle-burn-setting">
      <div>
        <span className="setting-step">{isMain ? "10" : "09"}</span>
        <div>
          <h3>嵌入影片字幕（最多兩種語言）</h3>
          <p>
            使用字幕頁中「已確認」的{isIntro ? "片頭" : "正片"}繁體中文。選擇其他語言時，OpenAI
            新的無狀態請求優先，失敗才使用已設定的 Google Cloud 翻譯。
          </p>
        </div>
      </div>
      <label
        className={`subtitle-burn-toggle ${!subtitleBurnIn.enabled && (!confirmedSubtitleCount || subtitlesNeedReview) ? "is-disabled" : ""}`}
      >
        <input
          aria-label="將字幕永久嵌入這次 MP4"
          aria-describedby="subtitle-burn-help"
          type="checkbox"
          checked={subtitleBurnIn.enabled}
          disabled={rendering}
          onChange={(event) => toggleSubtitleBurnIn(event.target.checked)}
        />
        <span>
          <strong>將字幕永久嵌入這次 MP4</strong>
          <small id="subtitle-burn-help">
            勾選後會在本次輸出永久嵌入；尚未開始輸出前隨時可以取消勾選（取消後輸出不嵌入字幕），不會修改來源檔。即使目前字幕需要複核或尚無確認字幕，只要尚未開始輸出，仍可取消已勾選狀態。
          </small>
        </span>
      </label>
      {!confirmedSubtitleCount && (
        <p className="inline-error">尚無已確認{isIntro ? "片頭" : "正片"}字幕；請先到「CC 字幕」確認並保存。</p>
      )}
      {subtitlesNeedReview && (
        <p className="inline-error">{isIntro ? "片頭" : "正片"}順序或 IN／OUT 已變更；請先重新複核並保存字幕。</p>
      )}
      {subtitleBurnIn.enabled && (
        <div className="subtitle-track-settings">
          {subtitleBurnIn.tracks.map((track, index) => (
            <div className="subtitle-track-row" key={`${index}:${track.language}`}>
              <strong>第 {index + 1} 種語言</strong>
              <label>
                語言
                <select
                  aria-label={`第 ${index + 1} 種字幕語言`}
                  value={track.language}
                  onChange={(event) =>
                    patchSubtitleTrack(index, {
                      language: event.target.value as SubtitleRenderLanguage,
                    })
                  }
                >
                  {SUBTITLE_LANGUAGES.map((language) => (
                    <option
                      key={language.value}
                      value={language.value}
                      disabled={subtitleBurnIn.tracks.some(
                        (item, itemIndex) => itemIndex !== index && item.language === language.value,
                      )}
                    >
                      {language.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                位置
                <select
                  aria-label={`第 ${index + 1} 種字幕位置`}
                  value={track.position}
                  onChange={(event) =>
                    patchSubtitleTrack(index, {
                      position: event.target.value as SubtitleRenderPosition,
                    })
                  }
                >
                  {SUBTITLE_POSITIONS.map((position) => (
                    <option key={position.value} value={position.value}>
                      {position.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {index === 0 ? "文字大小（與字幕頁預覽一致）" : "文字大小（1080p 基準）"}
                <input
                  aria-label={`第 ${index + 1} 種字幕文字大小`}
                  type="number"
                  min={index === 0 ? "16" : "24"}
                  max={index === 0 ? "72" : "96"}
                  step="1"
                  // Uncontrolled draft: clamping on every keystroke would turn "4" into 24 before "8" is typed.
                  key={`${index}-${subtitleFontSizeFor(index)}`}
                  defaultValue={subtitleFontSizeFor(index)}
                  onBlur={(event) => commitSubtitleFontSize(index, event.currentTarget)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") commitSubtitleFontSize(index, event.currentTarget);
                  }}
                />
                <span>px</span>
              </label>
              {index === 1 && (
                <button
                  className="danger-text"
                  type="button"
                  onClick={() =>
                    updateSubtitleBurnIn({
                      ...subtitleBurnIn,
                      tracks: subtitleBurnIn.tracks.slice(0, 1),
                    })
                  }
                >
                  移除第二語言
                </button>
              )}
            </div>
          ))}
          {subtitleBurnIn.tracks.length < 2 && (
            <button
              className="secondary-button"
              type="button"
              onClick={() => {
                const used = new Set(subtitleBurnIn.tracks.map((track) => track.language));
                const language = SUBTITLE_LANGUAGES.find((item) => !used.has(item.value))?.value ?? "en";
                updateSubtitleBurnIn({
                  ...subtitleBurnIn,
                  tracks: [
                    ...subtitleBurnIn.tracks,
                    {
                      language,
                      position: "TOP",
                      fontSize1080p: 42,
                    },
                  ],
                });
              }}
            >
              ＋ 加入第二種語言
            </button>
          )}
          <small>
            第一種字幕沿用字幕頁的 480p 預覽字級與位置，輸出時依解析度等比例換算；第二種語言可另設位置與 1080p
            字級。若選在相同位置，App 會自動分層避免互相覆蓋。
          </small>
        </div>
      )}
    </section>
  );
}

import { SUBTITLE_WRAP_MANUAL_MAX, SUBTITLE_WRAP_MANUAL_MIN } from "../../../shared/subtitle-text";
import type { SubtitleStudioModel } from "./useSubtitleStudioModel";

/** Global subtitle format controls. */
export function StylePanel({
  busy,
  saveStyle,
  setSubtitleStyle,
  subtitleStyle,
}: Pick<SubtitleStudioModel, "busy" | "saveStyle" | "setSubtitleStyle" | "subtitleStyle">) {
  return (
    <section className="subtitle-style-panel" aria-label="字幕顯示格式">
      <label>
        高低位置{" "}
        <input
          aria-label="字幕高低位置"
          type="range"
          min="10"
          max="92"
          value={subtitleStyle.verticalPositionPercent}
          onChange={(event) =>
            setSubtitleStyle((current) => ({
              ...current,
              verticalPositionPercent: Number(event.target.value),
            }))
          }
        />
        <span>{subtitleStyle.verticalPositionPercent}%</span>
      </label>
      <label>
        文字大小{" "}
        <input
          aria-label="字幕文字大小"
          type="number"
          min="16"
          max="72"
          value={subtitleStyle.fontSizePx}
          onChange={(event) => setSubtitleStyle((current) => ({ ...current, fontSizePx: Number(event.target.value) }))}
        />
        <span>px</span>
      </label>
      <label>
        顏色{" "}
        <input
          aria-label="字幕文字顏色"
          type="color"
          value={subtitleStyle.textColor}
          onChange={(event) =>
            setSubtitleStyle((current) => ({ ...current, textColor: event.target.value.toUpperCase() }))
          }
        />
      </label>
      <label>
        <input
          aria-label="字幕陰影"
          type="checkbox"
          checked={subtitleStyle.shadowEnabled}
          onChange={(event) => setSubtitleStyle((current) => ({ ...current, shadowEnabled: event.target.checked }))}
        />{" "}
        陰影
      </label>
      <label>
        外框{" "}
        <input
          aria-label="字幕外框寬度"
          type="number"
          min="0"
          max="8"
          value={subtitleStyle.outlineWidthPx}
          onChange={(event) =>
            setSubtitleStyle((current) => ({ ...current, outlineWidthPx: Number(event.target.value) }))
          }
        />
        <span>px</span>
      </label>
      <label>
        批次行寬{" "}
        <input
          aria-label="字幕批次每行最多字數"
          type="number"
          min={SUBTITLE_WRAP_MANUAL_MIN}
          max={SUBTITLE_WRAP_MANUAL_MAX}
          placeholder="自動 12/20"
          value={subtitleStyle.maxCharactersPerLine ?? ""}
          onChange={(event) => {
            const raw = event.target.value.trim();
            setSubtitleStyle((current) => ({
              ...current,
              // Commit the raw integer while typing; Main clamps to
              // The Main process clamps 6–60 on save, so partial input never snaps around.
              maxCharactersPerLine: raw === "" ? undefined : Math.floor(Number(raw) || 0),
            }));
          }}
        />
        <span>字{subtitleStyle.maxCharactersPerLine === undefined ? "（中文 12／英文或混合 20）" : ""}</span>
      </label>
      <button type="button" className="secondary-button" disabled={busy} onClick={() => void saveStyle()}>
        儲存顯示格式
      </button>
    </section>
  );
}

import { COLOR_PRESETS } from "../../../shared/color-presets";
import type { IntroStudioModel } from "./useIntroStudioModel";

/** Intro colour preset selection. */
export function ColorSettingsPanel({
  busy,
  project,
  saveColorSettings,
}: Pick<IntroStudioModel, "busy" | "project" | "saveColorSettings">) {
  return (
    <section className="intro-color-settings" aria-label="片頭色溫與增豔">
      <h3>片頭色溫／增豔</h3>
      <p>先在右側看片頭素材效果；輸出使用同一組固定參數。</p>
      <div>
        {COLOR_PRESETS.map((preset) => (
          <button
            key={preset.id}
            className={preset.id === project.colorSettings.introPresetId ? "is-selected" : ""}
            type="button"
            disabled={busy}
            onClick={() => void saveColorSettings(preset.id)}
          >
            <strong>{preset.label}</strong>
            <small>
              {preset.temperatureLabel} · 彩度 {preset.saturationPercent}%
            </small>
            <span>{preset.description}</span>
          </button>
        ))}
      </div>
      <label>
        <input
          type="checkbox"
          disabled={busy}
          checked={project.colorSettings.applyToMain}
          onChange={(event) => void saveColorSettings(project.colorSettings.introPresetId, event.target.checked)}
        />{" "}
        沿用相同色彩到後面的正片，保持片頭／正片一致
      </label>
    </section>
  );
}

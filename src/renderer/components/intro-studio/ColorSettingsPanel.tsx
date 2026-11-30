import { COLOR_PRESETS } from "../../../shared/color-presets";
import { IconCheck } from "../../ui/icons";
import { introThumbnailSignature } from "./helpers";
import type { IntroStudioModel } from "./useIntroStudioModel";

/** Intro colour preset selection; swatches are the first segment's thumbnail under each preset's CSS filter. */
export function ColorSettingsPanel({
  busy,
  introThumbnails,
  project,
  saveColorSettings,
  suggestions,
}: Pick<IntroStudioModel, "busy" | "introThumbnails" | "project" | "saveColorSettings" | "suggestions">) {
  const first = suggestions[0];
  const thumb = first ? introThumbnails[first.id] : undefined;
  const sample = first && thumb?.signature === introThumbnailSignature(first) ? thumb.url : undefined;
  return (
    <section className="intro-color-settings" aria-label="片頭色溫與增豔">
      <header>
        <h2>片頭色彩</h2>
        <small>輸出時使用同一組固定參數</small>
      </header>
      <div className="intro-color-presets">
        {COLOR_PRESETS.map((preset) => {
          const selected = preset.id === project.colorSettings.introPresetId;
          return (
            <button
              key={preset.id}
              className={selected ? "is-selected" : ""}
              type="button"
              disabled={busy}
              aria-pressed={selected}
              title={preset.description}
              onClick={() => void saveColorSettings(preset.id)}
            >
              <span
                className={`intro-swatch${sample ? "" : " is-sample"}`}
                style={{ filter: preset.cssFilter, backgroundImage: sample ? `url("${sample}")` : undefined }}
              >
                {selected && <IconCheck size={12} />}
              </span>
              <strong>{preset.label}</strong>
              <small>
                {preset.temperatureLabel} · 彩度 {preset.saturationPercent}%
              </small>
            </button>
          );
        })}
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

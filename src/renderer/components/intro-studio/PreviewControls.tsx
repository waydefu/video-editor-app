import { IconPause, IconPlay } from "../../ui/icons";
import { formatDuration } from "../../format";
import type { IntroStudioModel } from "./useIntroStudioModel";

/** Play / seek controls for the selected segment. */
export function PreviewControls({
  loopMode,
  preview,
  previewCurrentMs,
  previewPlaying,
  selected,
  selectedAsset,
  setPreviewCurrentMs,
  toggleIntroPlayback,
  videoRef,
}: Omit<
  Pick<
    IntroStudioModel,
    | "loopMode"
    | "preview"
    | "previewCurrentMs"
    | "previewPlaying"
    | "selected"
    | "selectedAsset"
    | "setPreviewCurrentMs"
    | "toggleIntroPlayback"
    | "videoRef"
  >,
  "selected" | "selectedAsset"
> & {
  selected: NonNullable<IntroStudioModel["selected"]>;
  selectedAsset: NonNullable<IntroStudioModel["selectedAsset"]>;
}) {
  return (
    <div className="intro-preview-controls">
      <button className="btn btn--secondary btn--sm" type="button" onClick={toggleIntroPlayback}>
        {previewPlaying ? <IconPause /> : <IconPlay />} {previewPlaying ? "暫停" : "播放"}
      </button>
      <span>
        {selectedAsset.kind === "VIDEO"
          ? `${formatDuration(Math.max(selected.inMs, previewCurrentMs))} / ${formatDuration(selected.outMs)}`
          : `${formatDuration(selected.outMs - selected.inMs)} 照片 · ${loopMode === "ALL" ? "之後接下一段" : "單段循環"}`}
      </span>
      {selectedAsset.kind === "VIDEO" && (
        <input
          aria-label="片頭片段播放位置"
          type="range"
          min={selected.inMs}
          max={selected.outMs}
          step="50"
          value={Math.max(selected.inMs, Math.min(selected.outMs, previewCurrentMs || selected.inMs))}
          onChange={(event) => {
            const next = Number(event.target.value);
            setPreviewCurrentMs(next);
            if (videoRef.current)
              videoRef.current.currentTime =
                preview?.mode === "ORIGINAL" ? next / 1000 : Math.max(0, next - selected.inMs) / 1000;
          }}
        />
      )}
    </div>
  );
}

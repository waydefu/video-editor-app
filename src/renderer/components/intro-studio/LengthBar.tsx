import { formatDuration } from "../../format";
import { introThumbnailSignature } from "./helpers";
import type { IntroStudioModel } from "./useIntroStudioModel";

/** Total-length bar: one block per segment (thumbnail as background) against the limit. */
export function LengthBar({
  effectiveTargetDurationMs,
  introDurationWarning,
  introThumbnails,
  suggestions,
  totalDurationMs,
}: Pick<
  IntroStudioModel,
  "effectiveTargetDurationMs" | "introDurationWarning" | "introThumbnails" | "suggestions" | "totalDurationMs"
>) {
  if (!suggestions.length) return null;
  const scale = Math.max(effectiveTargetDurationMs, totalDurationMs, 1);
  const over = totalDurationMs > effectiveTargetDurationMs;
  const remaining = effectiveTargetDurationMs - totalDurationMs;
  return (
    <section className="intro-length" aria-label="片頭長度">
      <h2>
        片頭長度
        <small>
          {formatDuration(totalDurationMs)} / 上限 {formatDuration(effectiveTargetDurationMs)}
        </small>
      </h2>
      <div className={`intro-length__bar${over || introDurationWarning ? " is-over" : ""}`}>
        {suggestions.map((item) => {
          const thumb = introThumbnails[item.id];
          const url = thumb?.signature === introThumbnailSignature(item) ? thumb.url : undefined;
          return (
            <span
              key={item.id}
              className="intro-length__block"
              title={`${item.fileName} · ${formatDuration(item.outMs - item.inMs)}`}
              style={{
                width: `${((item.outMs - item.inMs) / scale) * 100}%`,
                backgroundImage: url ? `url("${url}")` : undefined,
              }}
            />
          );
        })}
        <span className="intro-length__limit" style={{ left: `${(effectiveTargetDurationMs / scale) * 100}%` }} />
        <span className="intro-length__rest">
          {over ? `超出 ${formatDuration(-remaining)}` : `剩 ${formatDuration(remaining)}`}
        </span>
      </div>
    </section>
  );
}

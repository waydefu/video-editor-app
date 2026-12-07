import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import type { ShortsFraming } from "../../shared/domain";
import {
  DEFAULT_SHORTS_FRAMING,
  SHORTS_FRAMING_MAX_SCALE_PERCENT,
  SHORTS_FRAMING_MIN_SCALE_PERCENT,
  clampShortsFraming,
  fittedSourceSize,
  framingFromCornerDrag,
  framingFromMove,
  framingRect,
  isDefaultShortsFraming,
  type FramingCorner,
  type FramingSize,
} from "../../shared/shorts-framing";

/** On-screen size of the 9:16 preview canvas. Framing values are percentages, so this is only visual. */
const CANVAS: FramingSize = { width: 198, height: 352 };
const CORNERS: Array<{ corner: FramingCorner; label: string }> = [
  { corner: "nw", label: "左上角" },
  { corner: "ne", label: "右上角" },
  { corner: "sw", label: "左下角" },
  { corner: "se", label: "右下角" },
];

interface Props {
  fileName: string;
  thumbnailUrl?: string;
  /** Display size of the source (after rotation). Falls back to 16:9 when unknown. */
  source: FramingSize;
  value: ShortsFraming;
  disabled?: boolean;
  onChange(value: ShortsFraming): void;
}

type DragState =
  | { kind: "corner"; corner: FramingCorner; start: ShortsFraming }
  | { kind: "move"; start: ShortsFraming; origin: { x: number; y: number } };

export function ShortsFramingEditor({ fileName, thumbnailUrl, source, value, disabled, onChange }: Props) {
  const stageRef = useRef<HTMLDivElement>(null);
  const drag = useRef<DragState | undefined>(undefined);
  const framing = clampShortsFraming(value);
  const rect = framingRect(source, CANVAS, framing);
  const fitted = fittedSourceSize(source, CANVAS);
  const fillScalePercent = Math.max(CANVAS.width / fitted.width, CANVAS.height / fitted.height) * 100;

  const pointerInCanvas = (event: PointerEvent) => {
    const bounds = stageRef.current?.getBoundingClientRect();
    if (!bounds || !bounds.width) return { x: 0, y: 0 };
    // The stage is rendered at CANVAS size, but zoom or CSS scaling may change it on screen.
    return {
      x: ((event.clientX - bounds.left) / bounds.width) * CANVAS.width,
      y: ((event.clientY - bounds.top) / bounds.height) * CANVAS.height,
    };
  };

  const beginDrag = (event: PointerEvent<HTMLElement>, next: DragState) => {
    if (disabled) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = next;
  };

  const updateDrag = (event: PointerEvent) => {
    const state = drag.current;
    if (!state) return;
    const point = pointerInCanvas(event);
    if (state.kind === "corner") {
      onChange(framingFromCornerDrag(source, CANVAS, state.start, state.corner, point));
    } else {
      onChange(framingFromMove(CANVAS, state.start, { x: point.x - state.origin.x, y: point.y - state.origin.y }));
    }
  };

  const endDrag = (event: PointerEvent<HTMLElement>) => {
    if (!drag.current) return;
    drag.current = undefined;
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const nudgeScale = (delta: number) =>
    onChange(clampShortsFraming({ ...framing, scalePercent: framing.scalePercent + delta }));

  const onHandleKeyDown = (event: KeyboardEvent) => {
    if (disabled) return;
    const step = event.shiftKey ? 1 : 5;
    if (event.key === "ArrowUp" || event.key === "ArrowRight" || event.key === "+") nudgeScale(step);
    else if (event.key === "ArrowDown" || event.key === "ArrowLeft" || event.key === "-") nudgeScale(-step);
    else return;
    event.preventDefault();
  };

  const imageStyle = thumbnailUrl ? { backgroundImage: `url("${thumbnailUrl}")` } : undefined;

  return (
    <div className="shorts-framing" aria-label={`調整 ${fileName} 的 Shorts 畫面`}>
      <div className="shorts-framing-stage-wrap">
        <div ref={stageRef} className="shorts-framing-stage" style={{ width: CANVAS.width, height: CANVAS.height }}>
          <div className="shorts-framing-canvas" aria-hidden="true">
            <div className="shorts-framing-backdrop" style={imageStyle} />
            <div
              className="shorts-framing-video"
              style={{
                ...imageStyle,
                left: rect.left,
                top: rect.top,
                width: rect.width,
                height: rect.height,
              }}
            />
            <span className="shorts-framing-midline" />
          </div>
          <div
            className="shorts-framing-frame"
            role="group"
            aria-label="影片範圍框；拖曳移動，拖曳四角縮放"
            style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}
            onPointerDown={(event) =>
              beginDrag(event, { kind: "move", start: framing, origin: pointerInCanvas(event) })
            }
            onPointerMove={updateDrag}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          >
            {CORNERS.map(({ corner, label }) => (
              <span
                key={corner}
                role="slider"
                tabIndex={disabled ? -1 : 0}
                aria-label={`縮放（${label}）`}
                aria-valuemin={SHORTS_FRAMING_MIN_SCALE_PERCENT}
                aria-valuemax={SHORTS_FRAMING_MAX_SCALE_PERCENT}
                aria-valuenow={Math.round(framing.scalePercent)}
                className={`shorts-framing-handle shorts-framing-handle--${corner}`}
                onPointerDown={(event) => beginDrag(event, { kind: "corner", corner, start: framing })}
                onPointerMove={updateDrag}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                onKeyDown={onHandleKeyDown}
              />
            ))}
          </div>
        </div>
      </div>
      <div className="shorts-framing-controls">
        <label>
          <span>大小 {Math.round(framing.scalePercent)}%</span>
          <input
            type="range"
            min={SHORTS_FRAMING_MIN_SCALE_PERCENT}
            max={SHORTS_FRAMING_MAX_SCALE_PERCENT}
            step={1}
            disabled={disabled}
            value={Math.round(framing.scalePercent)}
            onChange={(event) => onChange(clampShortsFraming({ ...framing, scalePercent: Number(event.target.value) }))}
          />
        </label>
        <div className="shorts-framing-buttons">
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            disabled={disabled}
            onClick={() => onChange({ ...framing, offsetXPercent: 0, offsetYPercent: 0 })}
          >
            置中
          </button>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            disabled={disabled}
            onClick={() =>
              onChange(clampShortsFraming({ scalePercent: fillScalePercent, offsetXPercent: 0, offsetYPercent: 0 }))
            }
          >
            填滿畫面
          </button>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            disabled={disabled || isDefaultShortsFraming(framing)}
            onClick={() => onChange({ ...DEFAULT_SHORTS_FRAMING })}
          >
            重設
          </button>
        </div>
        <p>
          拖曳影片框移動位置，拖曳四個角落等比縮放；中線標示畫面正中央。超出畫面的部分不會輸出，空出的地方沿用同源模糊背景。
        </p>
      </div>
    </div>
  );
}

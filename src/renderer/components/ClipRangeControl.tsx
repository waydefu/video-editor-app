import type { PreviewRange } from "../../shared/domain";
import { formatDuration } from "../format";
import { TimeRangeFields } from "./MinuteSecondFields";

interface ClipRangeControlProps {
  durationMs: number;
  range: PreviewRange;
  compact?: boolean;
  showTimeFields?: boolean;
  minimumRangeMs?: number;
  onChange: (range: PreviewRange, changed: "IN" | "OUT") => void;
  onCommit?: (range: PreviewRange) => void;
}

/** Moves one end of a clip; the ends never come closer than `minGap`. */
export function moveEdge(range: PreviewRange, edge: "IN" | "OUT", valueMs: number, minGap: number): PreviewRange {
  return edge === "IN"
    ? { inMs: Math.min(valueMs, range.outMs - minGap), outMs: range.outMs }
    : { inMs: range.inMs, outMs: Math.max(valueMs, range.inMs + minGap) };
}

export function ClipRangeControl({
  durationMs,
  range,
  compact = false,
  showTimeFields = false,
  minimumRangeMs,
  onChange,
  onCommit,
}: ClipRangeControlProps) {
  const minGap = minimumRangeMs ?? Math.min(1_000, Math.max(100, durationMs / 10));

  return (
    <div className={`clip-range ${compact ? "is-compact" : ""}`}>
      <div className="clip-range-heading">
        <span>
          <b>IN</b>
          {range.inMs === 0 ? "0:00" : formatDuration(range.inMs)}
        </span>
        <strong>{formatDuration(range.outMs - range.inMs)}</strong>
        <span>
          <b>OUT</b>
          {formatDuration(range.outMs)}
        </span>
      </div>
      {showTimeFields && (
        <TimeRangeFields
          className="clip-range-time-fields"
          startLabel="片段起點"
          endLabel="片段終點"
          startMs={range.inMs}
          endMs={range.outMs}
          maxMs={durationMs}
          onStartChange={(value) => onChange(moveEdge(range, "IN", value, minGap), "IN")}
          onEndChange={(value) => onChange(moveEdge(range, "OUT", value, minGap), "OUT")}
          onComplete={() => onCommit?.(range)}
        />
      )}
      <DualRange durationMs={durationMs} range={range} minGap={minGap} onChange={onChange} onCommit={onCommit} />
      {!compact && <small>拖曳左右把手設定這支影片的使用起點與停止點</small>}
    </div>
  );
}

/** Two handles on one bar: where the clip starts and where it ends. */
export function DualRange({
  durationMs,
  range,
  minGap = Math.min(1_000, Math.max(100, durationMs / 10)),
  label = "片段",
  tabIndex,
  onChange,
  onCommit,
}: Pick<ClipRangeControlProps, "durationMs" | "range" | "onChange" | "onCommit"> & {
  minGap?: number;
  label?: string;
  tabIndex?: number;
}) {
  const safeDuration = Math.max(durationMs, minGap);
  const inPercent = (range.inMs / safeDuration) * 100;
  const outPercent = (range.outMs / safeDuration) * 100;
  return (
    <div
      className="dual-range"
      style={{ "--range-in": `${inPercent}%`, "--range-out": `${outPercent}%` } as React.CSSProperties}
    >
      <div className="range-track" />
      <div className="range-selection" />
      <input
        aria-label={`${label}起點`}
        type="range"
        tabIndex={tabIndex}
        min={0}
        max={safeDuration}
        step={100}
        value={range.inMs}
        onChange={(event) => onChange(moveEdge(range, "IN", Number(event.target.value), minGap), "IN")}
        onPointerUp={() => onCommit?.(range)}
        onKeyUp={() => onCommit?.(range)}
        onBlur={() => onCommit?.(range)}
      />
      <input
        aria-label={`${label}停止點`}
        type="range"
        tabIndex={tabIndex}
        min={0}
        max={safeDuration}
        step={100}
        value={range.outMs}
        onChange={(event) => onChange(moveEdge(range, "OUT", Number(event.target.value), minGap), "OUT")}
        onPointerUp={() => onCommit?.(range)}
        onKeyUp={() => onCommit?.(range)}
        onBlur={() => onCommit?.(range)}
      />
    </div>
  );
}

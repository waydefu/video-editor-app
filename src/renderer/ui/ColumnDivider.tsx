import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { applyColumnSplit, COLUMN_SPLIT_MAX, COLUMN_SPLIT_MIN, readColumnSplit } from "../ui-preferences";

const KEY_STEP = 0.02;
const clampSplit = (fraction: number) => Math.min(COLUMN_SPLIT_MAX, Math.max(COLUMN_SPLIT_MIN, fraction));

export interface ColumnDividerProps {
  /** Where the width is remembered; one id per page. */
  id: string;
  /** Accessible name, e.g. 調整片段清單與預覽的寬度. */
  label: string;
}

/**
 * Draggable boundary between two columns. Put it between them as a direct child of the grid.
 * It only sets `data-split` and `--split` (left column's share) on that grid; the page's CSS owns the tracks,
 * the default widths and the minimum widths (see "column divider" in ws-page.css).
 */
export function ColumnDivider({ id, label }: ColumnDividerProps) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointerId: number; grabOffset: number; fraction?: number } | undefined>(undefined);
  const [percent, setPercent] = useState(50);
  const [dragging, setDragging] = useState(false);

  /** The width that `--split` is a share of: the grid without its own scrollbar. */
  const columnsBox = (columns: HTMLElement): { left: number; width: number } => {
    const { left, width } = columns.getBoundingClientRect();
    return { left, width: columns.offsetWidth ? (width * columns.clientWidth) / columns.offsetWidth : width };
  };
  /** Where the boundary really is, after the minimum widths of the page's CSS. */
  const measure = (): number | undefined => {
    const divider = ref.current;
    const columns = divider?.parentElement ? columnsBox(divider.parentElement) : undefined;
    return divider && columns?.width
      ? (divider.getBoundingClientRect().left - columns.left) / columns.width
      : undefined;
  };
  /** Shows a width without storing it; returns the share that came out of it. */
  const show = (fraction: number | undefined): number | undefined => {
    const columns = ref.current?.parentElement;
    if (!columns) return undefined;
    if (fraction === undefined) {
      delete columns.dataset.split;
      columns.style.removeProperty("--split");
    } else {
      columns.dataset.split = "";
      columns.style.setProperty("--split", `${(clampSplit(fraction) * 100).toFixed(2)}%`);
    }
    const actual = measure() ?? fraction;
    if (actual !== undefined) setPercent(Math.round(actual * 100));
    return actual;
  };
  const commit = (fraction: number | undefined) => {
    const actual = show(fraction);
    applyColumnSplit(id, fraction === undefined || actual === undefined ? undefined : clampSplit(actual));
  };

  useLayoutEffect(() => {
    const columns = ref.current?.parentElement;
    show(readColumnSplit(id));
    return () => {
      if (!columns) return;
      delete columns.dataset.split;
      columns.style.removeProperty("--split");
    };
  }, [id]);

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    drag.current = undefined;
    setDragging(false);
    if (current.fraction !== undefined) commit(current.fraction);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const from = measure() ?? percent / 100;
    const next =
      event.key === "ArrowLeft"
        ? from - KEY_STEP
        : event.key === "ArrowRight"
          ? from + KEY_STEP
          : event.key === "Home"
            ? COLUMN_SPLIT_MIN
            : event.key === "End"
              ? COLUMN_SPLIT_MAX
              : undefined;
    if (next === undefined) return;
    event.preventDefault();
    // The subtitle page scrolls with Home and End.
    event.stopPropagation();
    commit(next);
  };

  return (
    <div
      ref={ref}
      className={`column-divider${dragging ? " is-dragging" : ""}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      title="左右拖曳調整寬度；按兩下恢復預設"
      tabIndex={0}
      onFocus={() => {
        // A resized window moves the boundary without telling this component.
        const actual = measure();
        if (actual !== undefined) setPercent(Math.round(actual * 100));
      }}
      onKeyDown={onKeyDown}
      onDoubleClick={() => commit(undefined)}
      // The columns move under the pointer, so the browser would start dragging the picture that ends up there.
      onMouseDown={(event) => {
        event.preventDefault();
        event.currentTarget.focus();
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        // Capture keeps the drag alive over videos and outside the window.
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = {
          pointerId: event.pointerId,
          grabOffset: event.clientX - event.currentTarget.getBoundingClientRect().left,
        };
        setDragging(true);
      }}
      onPointerMove={(event) => {
        const current = drag.current;
        if (!current || current.pointerId !== event.pointerId) return;
        const columns = columnsBox(event.currentTarget.parentElement!);
        const x = event.clientX - current.grabOffset;
        // A click or a double-click is not a drag.
        const still = Math.abs(x - event.currentTarget.getBoundingClientRect().left) < 2;
        if (!columns.width || (current.fraction === undefined && still)) return;
        current.fraction = (x - columns.left) / columns.width;
        show(current.fraction);
      }}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
    />
  );
}

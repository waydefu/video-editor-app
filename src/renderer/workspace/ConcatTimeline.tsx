import { ChevronDown, ChevronUp } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { ProjectManifest, SourceAsset, SubtitleCueReviewStatus } from "../../shared/domain";
import { useFilm, type FilmClock } from "../film/film-clock";
import type { FilmClip, OverviewBlock, TimelineOverviewModel } from "../film/film-model";
import { useThumbnailUrl } from "../film/media-urls";
import { formatDuration } from "../format";
import { IconArrowLeftRight, IconMusic, IconSubtitles, IconZoomIn, IconZoomOut } from "../ui/icons";

const TICK_STEPS_S = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
const MIN_TICK_PX = 64;
const DRAG_START_PX = 6;
const MAX_ZOOM = 10;

function rulerTicks(totalMs: number, widthPx: number): number[] {
  const step =
    (TICK_STEPS_S.find((seconds) => ((seconds * 1000) / totalMs) * widthPx >= MIN_TICK_PX) ?? TICK_STEPS_S.at(-1)!) *
    1000;
  const ticks: number[] = [];
  for (let t = 0; t <= totalMs; t += step) ticks.push(t);
  return ticks;
}

const STATUS_LABEL: Record<SubtitleCueReviewStatus, string> = {
  DRAFT: "待確認",
  CONFIRMED: "已確認",
  REJECTED: "已退回",
};

const EXPANDED_KEY = "concat-timeline-expanded";
function readExpanded(): boolean {
  try {
    const stored = localStorage.getItem(EXPANDED_KEY);
    if (stored) return stored !== "0";
  } catch {
    /* fall through to the default */
  }
  // Short windows start collapsed; an explicit choice (stored above) always wins.
  return window.innerHeight >= 800;
}

interface Props {
  project: ProjectManifest;
  film: TimelineOverviewModel;
  clock: FilmClock;
  selectedAssetId?: string;
  onSelectAsset(assetId: string): void;
  /** Dropped a clip at a new place in the film (0-based). */
  onMoveAsset(assetId: string, toIndex: number): void;
  /** Opens the 字幕 page (no cue-level deep link exists yet). */
  onOpenCue(cueId?: string): void;
  onOpenMusic(): void;
}

const blockTitle = (block: OverviewBlock) =>
  `${block.label}（${formatDuration(block.startMs)}–${formatDuration(block.endMs)}${block.status ? `，${STATUS_LABEL[block.status]}` : ""}）`;

function ClipBlock({
  clip,
  asset,
  selected,
  dragging,
  position,
  onPointerDown,
  onOpen,
}: {
  clip: FilmClip;
  asset?: SourceAsset;
  selected: boolean;
  dragging: boolean;
  position: { left: string; width: string };
  onPointerDown?(event: ReactPointerEvent): void;
  onOpen(): void;
}) {
  const thumbnail = useThumbnailUrl(asset);
  return (
    <button
      type="button"
      className={`ctl-block ctl-clip${clip.kind === "IMAGE" ? " is-photo" : " is-video"}${selected ? " is-selected" : ""}${dragging ? " is-dragging" : ""}`}
      style={{ ...position, backgroundImage: thumbnail ? `url("${thumbnail}")` : undefined }}
      title={blockTitle(clip)}
      aria-label={blockTitle(clip)}
      aria-current={selected ? "true" : undefined}
      onPointerDown={onPointerDown}
      onClick={onOpen}
    >
      <span>
        {clip.label}　{formatDuration(clip.endMs - clip.startMs)}
      </span>
    </button>
  );
}

function Playhead({ clock, totalMs }: { clock: FilmClock; totalMs: number }) {
  const timeMs = useFilm(clock, (state) => state.timeMs);
  const ref = useRef<HTMLDivElement>(null);
  const playing = useFilm(clock, (state) => state.playing);
  // Follow playback when the timeline is zoomed in; never pull the view away while the user scrolls a paused film.
  useEffect(() => {
    const scroller = ref.current?.closest<HTMLElement>(".ctl-scroll");
    if (!playing || !ref.current || !scroller) return;
    const x = ref.current.offsetLeft;
    if (x < scroller.scrollLeft || x > scroller.scrollLeft + scroller.clientWidth - 40) scroller.scrollLeft = x - 40;
  }, [playing, Math.floor(timeMs / 250)]);
  return (
    <div
      ref={ref}
      className="ctl-playhead"
      aria-hidden="true"
      style={{ left: `${Math.min(100, (timeMs / totalMs) * 100)}%` }}
    />
  );
}

/** The whole film from left to right: drag a picture to change the order, click or drag the ruler to look around. */
export function ConcatTimeline({
  project,
  film,
  clock,
  selectedAssetId,
  onSelectAsset,
  onMoveAsset,
  onOpenCue,
  onOpenMusic,
}: Props) {
  const [expanded, setExpanded] = useState(readExpanded);
  const [zoom, setZoom] = useState(0);
  const [viewportPx, setViewportPx] = useState(1_000);
  const [drag, setDrag] = useState<{ assetId: string; slot: number; atMs: number }>();
  const scrollRef = useRef<HTMLDivElement>(null);
  const laneRef = useRef<HTMLDivElement>(null);
  const justDragged = useRef(false);
  const assets = useMemo(() => new Map(project.sources.map((asset) => [asset.id, asset] as const)), [project.sources]);
  /** Clips of one timeline entry (with everything inserted into it) move together. */
  const groups = useMemo(() => {
    const result: { assetId: string; startMs: number; endMs: number }[] = [];
    for (const clip of film.main) {
      const last = result.at(-1);
      if (last && last.assetId === clip.assetId) last.endMs = clip.endMs;
      else result.push({ assetId: clip.assetId ?? clip.sourceId, startMs: clip.startMs, endMs: clip.endMs });
    }
    return result;
  }, [film.main]);

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setViewportPx(Math.max(200, scroller.clientWidth)));
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [expanded]);

  const totalMs = Math.max(film.totalMs, 1);
  const widthPx = viewportPx * 1.5 ** zoom;
  const ticks = useMemo(() => rulerTicks(totalMs, widthPx), [totalMs, widthPx]);
  if (film.main.length === 0 && film.intro.length === 0) return null;

  const toggle = () => {
    const next = !expanded;
    setExpanded(next);
    try {
      localStorage.setItem(EXPANDED_KEY, next ? "1" : "0");
    } catch {
      /* per-viewer convenience only */
    }
  };
  const position = (block: OverviewBlock) => ({
    left: `${(block.startMs / totalMs) * 100}%`,
    width: `${Math.max(((Math.min(block.endMs, totalMs) - block.startMs) / totalMs) * 100, 0.15)}%`,
  });
  const timeAt = (clientX: number) => {
    const box = laneRef.current!.getBoundingClientRect();
    return box.width ? Math.max(0, Math.min(totalMs - 1, ((clientX - box.left) / box.width) * totalMs)) : 0;
  };

  const startDrag = (event: ReactPointerEvent, assetId: string) => {
    if (event.button !== 0 || groups.length < 2) return;
    const from = event.clientX;
    let current: typeof drag;
    const move = (moving: PointerEvent) => {
      if (!current && Math.abs(moving.clientX - from) < DRAG_START_PX) return;
      const at = timeAt(moving.clientX);
      const slot = groups.filter((group) => (group.startMs + group.endMs) / 2 < at).length;
      current = { assetId, slot, atMs: slot < groups.length ? groups[slot].startMs : groups.at(-1)!.endMs };
      setDrag(current);
      const scroller = scrollRef.current!;
      const box = scroller.getBoundingClientRect();
      if (moving.clientX > box.right - 40) scroller.scrollLeft += 16;
      else if (moving.clientX < box.left + 40) scroller.scrollLeft -= 16;
    };
    const finish = (commit: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", escape);
      setDrag(undefined);
      if (!current) return;
      // The click that ends a drag must not also move the playhead.
      justDragged.current = true;
      setTimeout(() => (justDragged.current = false), 0);
      const index = project.timelineOrder.indexOf(assetId);
      // Entries without any footage in the film (fully cut out) are not on screen, so translate through the clips.
      const before = groups[current.slot]?.assetId;
      let target = before ? project.timelineOrder.indexOf(before) : project.timelineOrder.length;
      if (target > index) target -= 1;
      if (commit && index >= 0 && target !== index) onMoveAsset(assetId, target);
    };
    const up = () => finish(true);
    const cancel = () => finish(false);
    const escape = (pressed: KeyboardEvent) => {
      if (pressed.key === "Escape") finish(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", escape);
  };

  const scrub = (event: ReactPointerEvent) => {
    if (event.button !== 0) return;
    clock.pause();
    clock.seek(timeAt(event.clientX));
    const move = (moving: PointerEvent) => clock.seek(timeAt(moving.clientX));
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  };

  const clipBlock = (clip: FilmClip, movable: boolean) => (
    <ClipBlock
      key={clip.key}
      clip={clip}
      asset={assets.get(clip.sourceId)}
      selected={clip.assetId !== undefined && clip.assetId === selectedAssetId}
      dragging={drag?.assetId === clip.assetId && movable}
      position={position(clip)}
      onPointerDown={movable && clip.assetId ? (event) => startDrag(event, clip.assetId!) : undefined}
      onOpen={() => {
        if (justDragged.current) return;
        clock.seek(clip.startMs);
        if (clip.assetId) onSelectAsset(clip.assetId);
      }}
    />
  );

  return (
    <section className="concat-timeline" aria-label="時間軸">
      <header className="concat-timeline__header">
        <h2>時間軸</h2>
        <span className="concat-timeline__summary tabular">
          {film.intro.length > 0 && `片頭 ${film.intro.length} 段 · `}
          {groups.length} 段，共 {formatDuration(film.totalMs)}
        </span>
        <span className="concat-timeline__hint">拖曳圖片可換順序</span>
        <button
          type="button"
          className="btn btn--quiet btn--sm btn--icon"
          aria-label="縮小時間軸"
          title="縮小"
          disabled={!expanded || zoom === 0}
          onClick={() => setZoom((value) => Math.max(0, value - 1))}
        >
          <IconZoomOut />
        </button>
        <button
          type="button"
          className="btn btn--quiet btn--sm btn--icon"
          aria-label="放大時間軸"
          title="放大"
          disabled={!expanded || zoom === MAX_ZOOM}
          onClick={() => setZoom((value) => Math.min(MAX_ZOOM, value + 1))}
        >
          <IconZoomIn />
        </button>
        <button
          type="button"
          className="btn btn--quiet btn--sm"
          disabled={!expanded || zoom === 0}
          onClick={() => setZoom(0)}
        >
          <IconArrowLeftRight />
          全部顯示
        </button>
        <button
          type="button"
          className="btn btn--quiet btn--sm btn--icon"
          aria-expanded={expanded}
          aria-label={expanded ? "收合時間軸" : "展開時間軸"}
          title={expanded ? "收合" : "展開"}
          onClick={toggle}
        >
          {expanded ? <ChevronDown size={16} strokeWidth={1.5} /> : <ChevronUp size={16} strokeWidth={1.5} />}
        </button>
      </header>
      {expanded && (
        <div className="ctl-scroll" ref={scrollRef}>
          <div className="ctl-lane" ref={laneRef} style={{ width: `${100 * 1.5 ** zoom}%` }}>
            <div className="ctl-ruler" aria-hidden="true" onPointerDown={scrub}>
              {ticks.map((tick) => (
                <span key={tick} className="ctl-tick tabular" style={{ left: `${(tick / totalMs) * 100}%` }}>
                  {tick === 0 ? "0:00" : formatDuration(tick)}
                </span>
              ))}
            </div>
            <div className="ctl-track ctl-track--clips" role="group" aria-label="片段">
              {film.intro.map((clip) => clipBlock(clip, false))}
              {film.startCard && clipBlock(film.startCard, false)}
              {film.main.map((clip) => clipBlock(clip, true))}
              {drag && <i className="ctl-drop" style={{ left: `${(drag.atMs / totalMs) * 100}%` }} />}
            </div>
            <div className="ctl-track" role="group" aria-label="配樂">
              {film.bgm.map((block) => (
                <button
                  key={block.key}
                  type="button"
                  className="ctl-block ctl-bgm"
                  style={position(block)}
                  title={blockTitle(block)}
                  aria-label={blockTitle(block)}
                  onClick={onOpenMusic}
                >
                  <span>配樂：{block.label}</span>
                </button>
              ))}
              {film.bgm.length === 0 && (
                <button type="button" className="ctl-add" onClick={onOpenMusic}>
                  <IconMusic />
                  加入配樂
                </button>
              )}
            </div>
            <div className="ctl-track" role="group" aria-label="字幕">
              {film.cues.map((block) => (
                <button
                  key={block.key}
                  type="button"
                  className={`ctl-block ctl-cue is-${(block.status ?? "CONFIRMED").toLowerCase()}`}
                  style={position(block)}
                  title={blockTitle(block)}
                  aria-label={blockTitle(block)}
                  onClick={() => onOpenCue(block.key)}
                >
                  <span>{block.label}</span>
                </button>
              ))}
              {film.cues.length === 0 && (
                <button type="button" className="ctl-add" onClick={() => onOpenCue()}>
                  <IconSubtitles />
                  加入字幕
                </button>
              )}
            </div>
            <Playhead clock={clock} totalMs={totalMs} />
          </div>
        </div>
      )}
    </section>
  );
}

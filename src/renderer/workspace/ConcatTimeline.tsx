import { ChevronDown, ChevronUp } from "lucide-react";
import { useMemo, useState } from "react";
import type { ProjectManifest, SubtitleCueReviewStatus } from "../../shared/domain";
import { buildTimelinePlan } from "../../shared/timeline-plan";
import { formatDuration } from "../format";

export interface OverviewBlock {
  key: string;
  startMs: number;
  endMs: number;
  label: string;
  /** Asset card to locate when the block is clicked. */
  assetId?: string;
  kind?: "VIDEO" | "IMAGE";
  status?: SubtitleCueReviewStatus;
}

export interface TimelineOverviewModel {
  totalMs: number;
  introMs: number;
  intro: OverviewBlock[];
  main: OverviewBlock[];
  bgm: OverviewBlock[];
  cues: OverviewBlock[];
}

/**
 * One axis from `buildTimelinePlan` with the intro: 片頭 first, then 正片 (starting at its outputStartMs). BGM and MAIN cues live on the
 * 正片 clock, INTRO cues on the 片頭 clock; both are shifted onto the shared axis here.
 */
export function buildTimelineOverview(project: ProjectManifest): TimelineOverviewModel {
  const assets = new Map(project.sources.map((asset) => [asset.id, asset] as const));
  const anchors = new Map((project.mediaInsertions ?? []).map((item) => [item.id, item.anchorVideoAssetId] as const));
  // The same plan the renderer uses (intro + main with the project's transition), so boundaries match the output.
  const plan = buildTimelinePlan(project, { includeIntro: true, transitionSeconds: project.timelineTransitionSeconds });
  const firstMain = plan.clips.find((clip) => clip.scope === "MAIN");
  // BGM and MAIN cues start at the first main clip; INTRO cues at 0.
  const mainOriginMs = firstMain?.outputStartMs ?? plan.durationMs;
  const clipBlock = (clip: (typeof plan.clips)[number], index: number): OverviewBlock => {
    const asset = assets.get(clip.assetId);
    return {
      key: `${clip.scope}-${clip.segmentId ?? clip.mediaInsertionId ?? clip.assetId}-${index}`,
      startMs: clip.outputStartMs,
      endMs: clip.outputEndMs,
      label: asset?.fileName ?? "（找不到素材）",
      assetId: (clip.mediaInsertionId ? anchors.get(clip.mediaInsertionId) : undefined) ?? clip.assetId,
      kind: asset?.kind,
    };
  };
  const blocks = plan.clips.map((clip, i) => [clip.scope, clipBlock(clip, i)] as const);
  return {
    totalMs: plan.durationMs,
    introMs: mainOriginMs,
    intro: blocks.filter(([scope]) => scope === "INTRO").map(([, block]) => block),
    main: blocks.filter(([scope]) => scope === "MAIN").map(([, block]) => block),
    bgm: project.bgmTracks.map((track) => ({
      key: track.id,
      startMs: mainOriginMs + track.timelineInMs,
      endMs: mainOriginMs + track.timelineOutMs,
      label: track.fileName,
    })),
    cues: project.subtitleCues.map((cue) => {
      const offset = cue.timelineScope === "INTRO" ? 0 : mainOriginMs;
      return {
        key: cue.id,
        startMs: offset + cue.startMs,
        endMs: offset + cue.endMs,
        label: cue.text,
        status: cue.reviewStatus ?? "CONFIRMED",
      };
    }),
  };
}

const TICK_STEPS_S = [5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];

function rulerTicks(totalMs: number): number[] {
  const step = (TICK_STEPS_S.find((seconds) => totalMs / 1000 / seconds <= 12) ?? 3600) * 1000;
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
  onSelectAsset(assetId: string): void;
  /** Opens the 字幕 step (no cue-level deep link exists yet). */
  onOpenCue(cueId: string): void;
}

function Track({
  label,
  blocks,
  totalMs,
  className,
  onClick,
}: {
  label: string;
  blocks: OverviewBlock[];
  totalMs: number;
  className: string;
  onClick?(block: OverviewBlock): void;
}) {
  return (
    <div className="ctl-row" role="group" aria-label={label}>
      <span className="ctl-row__label">{label}</span>
      <div className="ctl-row__track">
        {blocks.map((block) => {
          const left = (block.startMs / totalMs) * 100;
          const width = Math.max(((block.endMs - block.startMs) / totalMs) * 100, 0.15);
          const kindClass = block.kind === "IMAGE" ? " is-photo" : block.kind === "VIDEO" ? " is-video" : "";
          const statusClass = block.status ? ` is-${block.status.toLowerCase()}` : "";
          const title = `${block.label}（${formatDuration(block.startMs)}–${formatDuration(block.endMs)}${block.status ? `，${STATUS_LABEL[block.status]}` : ""}）`;
          return (
            <button
              key={block.key}
              type="button"
              className={`ctl-block ${className}${kindClass}${statusClass}`}
              style={{ left: `${left}%`, width: `${width}%` }}
              title={title}
              aria-label={title}
              data-label={className === "ctl-cue" ? undefined : block.label}
              disabled={!onClick}
              onClick={() => onClick?.(block)}
            ></button>
          );
        })}
      </div>
    </div>
  );
}

/** Read-only overview of the concatenated output (no waveforms, no editing). */
export function ConcatTimeline({ project, onSelectAsset, onOpenCue }: Props) {
  const [expanded, setExpanded] = useState(readExpanded);
  const model = useMemo(() => buildTimelineOverview(project), [project]);
  const ticks = useMemo(() => rulerTicks(model.totalMs), [model.totalMs]);
  if (model.main.length === 0 && model.intro.length === 0) return null;
  const toggle = () => {
    const next = !expanded;
    setExpanded(next);
    try {
      localStorage.setItem(EXPANDED_KEY, next ? "1" : "0");
    } catch {
      /* per-viewer convenience only */
    }
  };
  const totalMs = Math.max(model.totalMs, 1);
  return (
    <section className="concat-timeline" aria-label="串連時間軸">
      <header className="concat-timeline__header">
        <h2>串連時間軸</h2>
        <span className="concat-timeline__summary tabular">
          片頭 {model.intro.length} 段 · 正片 {model.main.length} 段 · 合計 {formatDuration(model.totalMs)}
        </span>
        <span className="concat-timeline__legend" aria-hidden="true">
          <i className="is-video" />
          影片 <i className="is-photo" />
          照片 <i className="is-bgm" />
          配樂 <i className="is-draft" />
          待確認字幕
        </span>
        <button
          type="button"
          className="btn btn--quiet btn--icon"
          aria-expanded={expanded}
          aria-label={expanded ? "收合串連時間軸" : "展開串連時間軸"}
          title={expanded ? "收合" : "展開"}
          onClick={toggle}
        >
          {expanded ? <ChevronDown size={16} strokeWidth={1.5} /> : <ChevronUp size={16} strokeWidth={1.5} />}
        </button>
      </header>
      {expanded && (
        <div className="concat-timeline__body">
          <div className="ctl-row ctl-ruler" aria-hidden="true">
            <span className="ctl-row__label" />
            <div className="ctl-row__track">
              {ticks.map((tick) => (
                <span key={tick} className="ctl-tick tabular" style={{ left: `${(tick / totalMs) * 100}%` }}>
                  {tick === 0 ? "0:00" : formatDuration(tick)}
                </span>
              ))}
            </div>
          </div>
          <Track
            label="片頭"
            blocks={model.intro}
            totalMs={totalMs}
            className="ctl-clip"
            onClick={(b) => b.assetId && onSelectAsset(b.assetId)}
          />
          <Track
            label="正片"
            blocks={model.main}
            totalMs={totalMs}
            className="ctl-clip"
            onClick={(b) => b.assetId && onSelectAsset(b.assetId)}
          />
          <Track label="配樂" blocks={model.bgm} totalMs={totalMs} className="ctl-bgm" />
          <Track
            label="字幕"
            blocks={model.cues}
            totalMs={totalMs}
            className="ctl-cue"
            onClick={(b) => onOpenCue(b.key)}
          />
        </div>
      )}
    </section>
  );
}

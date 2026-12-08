// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { describe, it, vi } from "vitest";
import { SubtitleStudio } from "../../src/renderer/components/SubtitleStudio";
import { ConfirmProvider } from "../../src/renderer/ui/ConfirmProvider";
import { LeaveGuardContext } from "../../src/renderer/workspace/leave-guard";
import type { AppApi, ProjectManifest, SubtitleCue } from "../../src/shared/domain";
import { fmt, summarize, timeSync } from "./timing";

function makeCues(count: number): SubtitleCue[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `cue-${index}`,
    startMs: index * 3_000,
    endMs: index * 3_000 + 2_000,
    text: `第 ${index} 句字幕：今天沿著海岸線散步，風景非常漂亮。`,
    timelineScope: "MAIN" as const,
    origin: "AI_SPEECH" as const,
    reviewStatus: index % 3 === 0 ? ("CONFIRMED" as const) : ("DRAFT" as const),
  }));
}

function mount(count: number) {
  const project = {
    id: "bench",
    sources: [],
    timelineOrder: [],
    introSegments: [],
    subtitleCues: makeCues(count),
    aiStoryContext: { topic: "", storySummary: "" },
    timelineTransitionSeconds: 0.3,
  } as unknown as ProjectManifest;
  const api = {
    setSubtitleCues: vi.fn(async (next: SubtitleCue[]) => ({ ...project, subtitleCues: next })),
    onAiAnalysisProgress: vi.fn(() => () => undefined),
    onSubtitlePreviewProgress: vi.fn(() => () => undefined),
    cancelAiSubtitles: vi.fn(async () => undefined),
    getUserPreferences: vi.fn(async () => ({
      subtitleGenerationScope: { intro: false, main: true },
      subtitlePreviewStyle: {
        verticalPositionPercent: 82,
        fontSizePx: 28,
        textColor: "#FFFFFF",
        shadowEnabled: true,
        outlineWidthPx: 2,
      },
    })),
    getSubtitleAnalysisVideo: vi.fn(async () => ({ reason: "NONE" as const })),
  } as unknown as AppApi;
  Object.defineProperty(window, "sourceApp", { configurable: true, value: api });
  let result!: ReturnType<typeof render>;
  const renderMs = timeSync(() => {
    result = render(
      <LeaveGuardContext.Provider value={() => undefined}>
        <ConfirmProvider>
          <SubtitleStudio
            project={project}
            timelineDurationMs={count * 3_000 + 10_000}
            onProjectUpdated={() => undefined}
            onOpenAiSettings={() => undefined}
            onUnsavedChange={() => undefined}
          />
        </ConfirmProvider>
      </LeaveGuardContext.Provider>,
    );
  });
  return { renderMs, container: result.container };
}

interface Row {
  count: number;
  initial: ReturnType<typeof summarize>;
  rows: number;
  nodes: number;
  nodesPerRow: number;
  edit: ReturnType<typeof summarize>;
  select: ReturnType<typeof summarize>;
  jump: ReturnType<typeof summarize>;
}

function measure(count: number): Row {
  const initialSamples: number[] = [];
  for (let run = 0; run < 3; run += 1) {
    const { renderMs } = mount(count);
    initialSamples.push(renderMs);
    cleanup();
  }
  const { container } = mount(count);
  const rows = container.querySelectorAll(".subtitle-cue-row").length;
  const nodes = container.querySelectorAll("*").length;

  const editSamples: number[] = [];
  for (let step = 0; step < 10; step += 1) {
    const editor = container.querySelector<HTMLTextAreaElement>("textarea.cue-editor__text");
    if (!editor) throw new Error("no inline editor for the current cue");
    editSamples.push(timeSync(() => void fireEvent.change(editor, { target: { value: `改過的字幕 ${step}` } })));
  }

  const selectSamples: number[] = [];
  for (let step = 0; step < 10; step += 1) {
    const target = container.querySelector<HTMLButtonElement>(
      `[data-cue-id="cue-${Math.floor(((step + 1) * count) / 12)}"] .subtitle-cue-main`,
    );
    if (!target) throw new Error("row not found");
    selectSamples.push(timeSync(() => void fireEvent.click(target)));
  }

  const jumpSamples: number[] = [];
  for (let step = 0; step < 10; step += 1) {
    const target = container.querySelector<HTMLButtonElement>(
      `[data-cue-id="cue-${Math.floor(((step + 1) * count) / 13)}"] .subtitle-cue-row-actions button`,
    );
    if (!target) throw new Error("jump button not found");
    jumpSamples.push(timeSync(() => void fireEvent.click(target)));
  }
  cleanup();
  return {
    count,
    initial: summarize(initialSamples),
    rows,
    nodes,
    nodesPerRow: nodes / rows,
    edit: summarize(editSamples),
    select: summarize(selectSamples),
    jump: summarize(jumpSamples),
  };
}

describe("subtitle review list rendering (jsdom, indicative only)", () => {
  it("measures 1k and 5k cues", () => {
    const counts = (process.env.BENCH_COUNTS ?? "100,1000,5000").split(",").map(Number);
    const results = counts.map((count) => measure(count));
    const lines = [
      "| cues | rendered rows | DOM nodes | nodes/row | initial render ms (median of 3) | edit one cue p50 / p95 ms | select cue p50 / p95 ms | jump to cue p50 / p95 ms |",
      "|---|---|---|---|---|---|---|---|",
      ...results.map(
        (r) =>
          `| ${r.count} | ${r.rows} | ${r.nodes} | ${fmt(r.nodesPerRow, 1)} | ${fmt(r.initial.p50, 0)} | ${fmt(r.edit.p50, 1)} / ${fmt(r.edit.p95, 1)} | ${fmt(r.select.p50, 1)} / ${fmt(r.select.p95, 1)} | ${fmt(r.jump.p50, 1)} / ${fmt(r.jump.p95, 1)} |`,
      ),
    ];
    console.log(`\n${lines.join("\n")}\n`);
  });
});

// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectManifest, SourceAsset } from "../../src/shared/domain";
import { buildTimelineOverview, ConcatTimeline } from "../../src/renderer/workspace/ConcatTimeline";
import { locateAssetCard } from "../../src/renderer/workspace/locate-asset";

const asset = (id: string, kind: "VIDEO" | "IMAGE", durationMs = 10_000) =>
  ({
    id,
    fileName: `${id}.${kind === "VIDEO" ? "mp4" : "jpg"}`,
    kind,
    mediaInfo: { durationMs },
    imageDurationMs: 5000,
  }) as unknown as SourceAsset;

const sources = [asset("v1", "VIDEO"), asset("v2", "VIDEO"), asset("p1", "IMAGE")];
const cue = (
  id: string,
  startMs: number,
  reviewStatus?: "DRAFT" | "CONFIRMED" | "REJECTED",
  timelineScope?: "INTRO",
) => ({ id, startMs, endMs: startMs + 1000, text: id, reviewStatus, timelineScope });

const project = {
  id: "p",
  sources,
  timelineOrder: ["v1", "p1", "v2"],
  timelineTransitionSeconds: 0,
  excludedMainAssetIds: [],
  mediaInsertions: [],
  introSegments: [{ id: "i1", assetId: "v1", inMs: 0, outMs: 4000, fileName: "v1.mp4", score: 1, reasons: [] }],
  bgmTracks: [{ id: "b1", fileName: "song.mp3", timelineInMs: 0, timelineOutMs: 20_000 }],
  subtitleCues: [cue("c1", 1000, "DRAFT"), cue("c2", 3000, "CONFIRMED"), cue("c3", 500, "REJECTED", "INTRO")],
} as unknown as ProjectManifest;

beforeEach(() => {
  window.localStorage.clear();
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 1000 });
});
afterEach(cleanup);

describe("buildTimelineOverview", () => {
  it("puts 片頭 first, then 正片 shifted by the intro length, with cues and BGM on the shared axis", () => {
    const model = buildTimelineOverview(project);
    expect(model.introMs).toBe(4000);
    expect(model.intro.map((b) => [b.startMs, b.endMs])).toEqual([[0, 4000]]);
    expect(model.main.map((b) => b.assetId)).toEqual(["v1", "p1", "v2"]);
    expect(model.main[0].startMs).toBe(4000);
    expect(model.totalMs).toBe(4000 + 10_000 + 5000 + 10_000);
    expect(model.bgm[0]).toMatchObject({ startMs: 4000, endMs: 24_000 });
    expect(model.cues.find((c) => c.key === "c1")?.startMs).toBe(5000);
    expect(model.cues.find((c) => c.key === "c3")?.startMs).toBe(500);
  });
});

describe("buildTimelineOverview transition", () => {
  it("starts 正片 where the render plan does (overlapping the intro by the transition)", () => {
    const withTransition = { ...project, timelineTransitionSeconds: 0.5 } as unknown as ProjectManifest;
    const model = buildTimelineOverview(withTransition);
    expect(model.main[0].startMs).toBe(3500);
    expect(model.bgm[0].startMs).toBe(3500);
    expect(model.totalMs).toBe(model.main.at(-1)?.endMs);
  });
});

describe("ConcatTimeline", () => {
  it("renders every track from the project and colors cues by review status", () => {
    render(<ConcatTimeline project={project} onSelectAsset={vi.fn()} onOpenCue={vi.fn()} />);
    expect(screen.getByRole("region", { name: "串連時間軸" })).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "片頭" })).getAllByRole("button")).toHaveLength(1);
    expect(within(screen.getByRole("group", { name: "正片" })).getAllByRole("button")).toHaveLength(3);
    expect(within(screen.getByRole("group", { name: "配樂" })).getAllByRole("button")).toHaveLength(1);
    const cues = within(screen.getByRole("group", { name: "字幕" })).getAllByRole("button");
    expect(cues.map((c) => c.className.match(/is-(draft|confirmed|rejected)/)?.[0]).sort()).toEqual([
      "is-confirmed",
      "is-draft",
      "is-rejected",
    ]);
    expect(screen.getByText(/片頭 1 段 · 正片 3 段 · 合計/)).toBeInTheDocument();
  });

  it("selects the asset when a clip is clicked and opens the subtitle step when a cue is clicked", () => {
    const onSelectAsset = vi.fn();
    const onOpenCue = vi.fn();
    render(<ConcatTimeline project={project} onSelectAsset={onSelectAsset} onOpenCue={onOpenCue} />);
    fireEvent.click(within(screen.getByRole("group", { name: "正片" })).getByRole("button", { name: /p1\.jpg/ }));
    expect(onSelectAsset).toHaveBeenCalledWith("p1");
    fireEvent.click(within(screen.getByRole("group", { name: "字幕" })).getAllByRole("button")[0]);
    expect(onOpenCue).toHaveBeenCalledWith("c1");
  });

  it("collapses and remembers the choice; BGM blocks are not clickable", () => {
    render(<ConcatTimeline project={project} onSelectAsset={vi.fn()} onOpenCue={vi.fn()} />);
    expect(within(screen.getByRole("group", { name: "配樂" })).getByRole("button")).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "收合串連時間軸" }));
    expect(screen.queryByRole("group", { name: "正片" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "展開串連時間軸" })).toHaveAttribute("aria-expanded", "false");
  });

  it("renders nothing for a project without clips", () => {
    const empty = { ...project, timelineOrder: [], introSegments: [] } as unknown as ProjectManifest;
    const { container } = render(<ConcatTimeline project={empty} onSelectAsset={vi.fn()} onOpenCue={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("ConcatTimeline default state", () => {
  it("starts collapsed in short windows unless the user chose otherwise", () => {
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 700 });
    const view = render(<ConcatTimeline project={project} onSelectAsset={vi.fn()} onOpenCue={vi.fn()} />);
    expect(screen.queryByRole("group", { name: "正片" })).not.toBeInTheDocument();
    view.unmount();
    window.localStorage.setItem("concat-timeline-expanded", "1");
    render(<ConcatTimeline project={project} onSelectAsset={vi.fn()} onOpenCue={vi.fn()} />);
    expect(screen.getByRole("group", { name: "正片" })).toBeInTheDocument();
  });
});

describe("locateAssetCard", () => {
  it("flashes the matching card and reports a miss", () => {
    document.body.innerHTML = '<article data-asset-id="v1"></article>';
    expect(locateAssetCard("v1")).toBe(true);
    expect(document.querySelector("[data-asset-id]")).toHaveClass("is-located");
    expect(locateAssetCard("nope")).toBe(false);
  });
});

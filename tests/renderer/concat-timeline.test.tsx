// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MainStartCardOptions, ProjectManifest, SourceAsset } from "../../src/shared/domain";
import { FilmClock } from "../../src/renderer/film/film-clock";
import { buildTimelineOverview, clipIndexAt, filmTimeOf } from "../../src/renderer/film/film-model";
import { ConcatTimeline } from "../../src/renderer/workspace/ConcatTimeline";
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
  Object.defineProperty(window, "sourceApp", {
    configurable: true,
    value: { ensurePreview: vi.fn(async (id: string) => ({ url: `preview-media://cache/${id}` })) },
  });
});
afterEach(cleanup);

function timeline(shown: ProjectManifest = project) {
  const props = {
    project: shown,
    film: buildTimelineOverview(shown),
    clock: new FilmClock(),
    onSelectAsset: vi.fn(),
    onMoveAsset: vi.fn(),
    onOpenCue: vi.fn(),
    onOpenMusic: vi.fn(),
  };
  return { ...props, ...render(<ConcatTimeline {...props} />) };
}

/** jsdom has no layout: 29 seconds of film on 2900 pixels, so 1px = 10ms. */
function layOut() {
  document.querySelector<HTMLElement>(".ctl-lane")!.getBoundingClientRect = () =>
    ({ left: 0, right: 2900, width: 2900 }) as DOMRect;
}

describe("buildTimelineOverview", () => {
  it("puts 片頭 first, then 正片 shifted by the intro length, with cues and BGM on the shared axis", () => {
    const model = buildTimelineOverview(project);
    expect(model.introMs).toBe(4000);
    expect(model.intro.map((b) => [b.startMs, b.endMs])).toEqual([[0, 4000]]);
    // The player finds the clip's own music and photo sound with this.
    expect(model.intro[0].audioInstanceId).toBe(project.introSegments[0].id);
    expect(model.main.map((b) => b.assetId)).toEqual(["v1", "p1", "v2"]);
    expect(model.main[0].startMs).toBe(4000);
    expect(model.totalMs).toBe(4000 + 10_000 + 5000 + 10_000);
    expect(model.bgm[0]).toMatchObject({ startMs: 4000, endMs: 24_000 });
    expect(model.cues.find((c) => c.key === "c1")?.startMs).toBe(5000);
    expect(model.cues.find((c) => c.key === "c3")?.startMs).toBe(500);
  });
});

describe("buildTimelineOverview music placement", () => {
  const bgm = (output: Parameters<typeof buildTimelineOverview>[1]) =>
    buildTimelineOverview(project, output).bgm.map((block) => [block.startMs, block.endMs]);

  it("draws the music where the chosen output settings will play it", () => {
    // Both scopes: one continuous mix from the start of the output.
    expect(bgm({ prependIntro: true })).toEqual([[0, 20_000]]);
    expect(bgm({ prependIntro: true, mainBgmScopes: { intro: false, main: true } })).toEqual([[7000, 27_000]]);
    expect(bgm({ prependIntro: true, mainBgmScopes: { intro: true, main: false } })).toEqual([[0, 4000]]);
    expect(bgm({ prependIntro: true, mainBgmScopes: { intro: false, main: false } })).toEqual([]);
    // The intro is not part of this output, so the music starts with the main film.
    expect(bgm({ prependIntro: false })).toEqual([[0, 20_000]]);
    expect(bgm({ prependIntro: false, mainBgmScopes: { intro: true, main: false } })).toEqual([]);
  });
});

describe("buildTimelineOverview start card", () => {
  const card = { line1: "漫步", line2: "開始", durationSeconds: 5 } as MainStartCardOptions;
  const film = (transitionStyle: MainStartCardOptions["transitionStyle"], prependIntro = true) =>
    buildTimelineOverview({ ...project, timelineTransitionSeconds: 0.5 } as ProjectManifest, {
      prependIntro,
      mainStartCard: { ...card, transitionStyle },
    });

  it("adds the page the output puts between intro and main film, and moves everything after it", () => {
    const faded = film("DISSOLVE");
    expect(faded.startCard).toMatchObject({ startMs: 3500, endMs: 8500, textLines: ["漫步", "開始"] });
    expect(faded.main[0].startMs).toBe(8000);
    expect(faded.totalMs).toBe(faded.main.at(-1)?.endMs);
    expect(faded.cues.find((cue) => cue.key === "c1")?.startMs).toBe(9000);
    expect(film("HARD_CUT").main[0].startMs).toBe(9000);
  });

  it("shows every filled line over the clip the output uses as background", () => {
    const model = (update: Partial<MainStartCardOptions>) =>
      buildTimelineOverview(project, { prependIntro: true, mainStartCard: { ...card, ...update } }).startCard!;
    expect(model({ line3: "", line4: "第四行" }).textLines).toEqual(["漫步", "開始", "第四行"]);
    const [intro] = project.introSegments;
    const [main] = buildTimelineOverview(project).main;
    expect(model({}).card?.background).toEqual({ assetId: main.sourceId, atMs: main.sourceInMs });
    expect(model({ backgroundIntroSegmentId: intro.id }).card?.background).toEqual({
      assetId: intro.assetId,
      atMs: intro.inMs,
    });
  });

  it("leaves the intro out when the output does", () => {
    const model = film("DISSOLVE", false);
    expect(model.intro).toEqual([]);
    expect(model.startCard).toBeUndefined();
    expect(model.main[0].startMs).toBe(0);
    expect(model.cues.some((cue) => cue.key === "c3")).toBe(false);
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

describe("film positions", () => {
  it("finds the clip under a moment and where a moment of a source ended up", () => {
    const { main } = buildTimelineOverview({ ...project, timelineTransitionSeconds: 0.5 } as ProjectManifest);
    expect(clipIndexAt(main, 0)).toBe(0);
    // During the cross-fade the clip coming in owns the moment.
    expect(main[clipIndexAt(main, main[1].startMs)].assetId).toBe("p1");
    expect(filmTimeOf(main, "v2", 2000)).toBe(main[2].startMs + 2000);
    expect(filmTimeOf(main, "v2", 99_000)).toBeUndefined();
  });
});

describe("ConcatTimeline", () => {
  it("renders every track from the project and colors cues by review status", () => {
    timeline();
    expect(screen.getByRole("region", { name: "時間軸" })).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "片段" })).getAllByRole("button")).toHaveLength(4);
    expect(within(screen.getByRole("group", { name: "配樂" })).getAllByRole("button")).toHaveLength(1);
    const cues = within(screen.getByRole("group", { name: "字幕" })).getAllByRole("button");
    expect(cues.map((c) => c.className.match(/is-(draft|confirmed|rejected)/)?.[0]).sort()).toEqual([
      "is-confirmed",
      "is-draft",
      "is-rejected",
    ]);
    expect(screen.getByText(/片頭 1 段 · 3 段，共 0:29/)).toBeInTheDocument();
  });

  it("goes to a clip when it is clicked and opens 字幕 and 配樂 from their tracks", () => {
    const { clock, onSelectAsset, onOpenCue, onOpenMusic } = timeline();
    fireEvent.click(screen.getByRole("button", { name: /^p1\.jpg/ }));
    expect(onSelectAsset).toHaveBeenCalledWith("p1");
    expect(clock.get().timeMs).toBe(14_000);
    fireEvent.click(within(screen.getByRole("group", { name: "字幕" })).getAllByRole("button")[0]);
    expect(onOpenCue).toHaveBeenCalledWith("c1");
    fireEvent.click(within(screen.getByRole("group", { name: "配樂" })).getByRole("button"));
    expect(onOpenMusic).toHaveBeenCalled();
  });

  it("reorders by dragging a picture: the last clip dropped before the first, Esc cancels", () => {
    const { clock, onMoveAsset, onSelectAsset } = timeline();
    layOut();
    const last = screen.getByRole("button", { name: /^v2\.mp4/ });
    fireEvent.pointerDown(last, { button: 0, clientX: 2000 });
    fireEvent.pointerMove(window, { clientX: 500 });
    expect(last).toHaveClass("is-dragging");
    fireEvent.pointerUp(window, { clientX: 500 });
    fireEvent.click(last);
    expect(onMoveAsset).toHaveBeenCalledWith("v2", 0);
    // The click that ends a drag neither selects nor moves the playhead.
    expect(onSelectAsset).not.toHaveBeenCalled();
    expect(clock.get().timeMs).toBe(0);

    onMoveAsset.mockClear();
    fireEvent.pointerDown(last, { button: 0, clientX: 2000 });
    fireEvent.pointerMove(window, { clientX: 500 });
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.pointerUp(window, { clientX: 500 });
    expect(onMoveAsset).not.toHaveBeenCalled();
  });

  it("drops a clip to the right at the place that was shown", () => {
    const { onMoveAsset } = timeline();
    layOut();
    // v1 (4–14 s) dropped between p1 (14–19 s) and v2 (19–29 s).
    fireEvent.pointerDown(screen.getAllByRole("button", { name: /^v1\.mp4/ })[1], { button: 0, clientX: 900 });
    fireEvent.pointerMove(window, { clientX: 1800 });
    fireEvent.pointerUp(window, { clientX: 1800 });
    expect(onMoveAsset).toHaveBeenCalledWith("v1", 1);
  });

  it("moves the playhead while the ruler is dragged", () => {
    const { clock } = timeline();
    layOut();
    clock.play();
    fireEvent.pointerDown(document.querySelector(".ctl-ruler")!, { button: 0, clientX: 100 });
    expect(clock.get()).toMatchObject({ timeMs: 1000, playing: false });
    fireEvent.pointerMove(window, { clientX: 1200 });
    expect(clock.get().timeMs).toBe(12_000);
    fireEvent.pointerUp(window);
    fireEvent.pointerMove(window, { clientX: 100 });
    expect(clock.get().timeMs).toBe(12_000);
  });

  it("collapses and remembers the choice", () => {
    timeline();
    fireEvent.click(screen.getByRole("button", { name: "收合時間軸" }));
    expect(screen.queryByRole("group", { name: "片段" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "展開時間軸" })).toHaveAttribute("aria-expanded", "false");
  });

  it("offers to add music and subtitles when there are none", () => {
    const { onOpenCue, onOpenMusic } = timeline({ ...project, bgmTracks: [], subtitleCues: [] });
    fireEvent.click(screen.getByRole("button", { name: "加入配樂" }));
    fireEvent.click(screen.getByRole("button", { name: "加入字幕" }));
    expect(onOpenMusic).toHaveBeenCalled();
    expect(onOpenCue).toHaveBeenCalled();
  });

  it("renders nothing for a project without clips", () => {
    const { container } = timeline({ ...project, timelineOrder: [], introSegments: [] });
    expect(container).toBeEmptyDOMElement();
  });

  it("starts collapsed in short windows unless the user chose otherwise", () => {
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 700 });
    const view = timeline();
    expect(screen.queryByRole("group", { name: "片段" })).not.toBeInTheDocument();
    view.unmount();
    window.localStorage.setItem("concat-timeline-expanded", "1");
    timeline();
    expect(screen.getByRole("group", { name: "片段" })).toBeInTheDocument();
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

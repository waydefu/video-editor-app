// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IntroStudio } from "../../src/renderer/components/IntroStudio";
import type { BgmTrack, IntroSuggestion, ProjectManifest, SourceAsset } from "../../src/shared/domain";

const asset = (id: string) =>
  ({
    id,
    kind: "VIDEO",
    fileName: `${id}.mp4`,
    previewCacheKey: `key-${id}`,
    mediaInfo: { durationMs: 20_000 },
  }) as unknown as SourceAsset;
const videos = [asset("video-a"), asset("video-b")];

const segment = (id: string, assetId: string, outMs = 4_000): IntroSuggestion => ({
  id,
  assetId,
  fileName: `${assetId}.mp4`,
  inMs: 0,
  outMs,
  score: 0,
  reasons: [],
  origin: "MANUAL",
  analysisMode: "LOCAL_SIGNAL_ONLY",
});

const track = (id: string, overrides: Partial<BgmTrack> = {}) =>
  ({ id, fileName: `${id}.mp3`, sourcePath: `C:/music/${id}.mp3`, ...overrides }) as unknown as BgmTrack;

const makeProject = (overrides: Partial<ProjectManifest> = {}) =>
  ({
    id: "intro-preview-load",
    name: "intro-preview-load",
    sources: videos,
    introSegments: [segment("s1", "video-a"), segment("s2", "video-b")],
    timelineOrder: videos.map((video) => video.id),
    timelineTransitionSeconds: 0.3,
    mediaInsertions: [],
    introExcludedSegmentIds: [],
    recentIntroRemovals: [],
    colorSettings: { introPresetId: "NATURAL", applyToMain: false },
    bgmTracks: [],
    subtitleCues: [],
    introTargetDurationMs: 90_000,
    introSegmentMaxDurationMs: 15_000,
    aiStoryContext: { topic: "", introPrompt: "", storySummary: "", locations: [], audiencePromise: "" },
    ...overrides,
  }) as unknown as ProjectManifest;

const builtPreview = {
  cacheKey: "abc",
  cacheStatus: "HIT",
  durationMs: 8_000,
  url: "preview-media://subtitle/abc",
  outputPath: "C:/cache/abc.mp4",
  sizeBytes: 1,
  bgmIncluded: true,
};

function setup(initial: ProjectManifest, options: { saved?: boolean; strict?: boolean; api?: object } = {}) {
  const preferences = { includeBgm: options.saved ?? false };
  const api = {
    onIntroAnalysisProgress: vi.fn(() => vi.fn()),
    onSubtitlePreviewProgress: vi.fn(() => vi.fn()),
    getUserPreferences: vi.fn(async () => ({ renderDefaults: { introPreviewIncludeBgm: preferences.includeBgm } })),
    updateUserPreferences: vi.fn(async (update: { renderDefaults: { introPreviewIncludeBgm: boolean } }) => {
      preferences.includeBgm = update.renderDefaults.introPreviewIncludeBgm;
    }),
    buildSubtitleIntroPreview: vi.fn(async () => builtPreview),
    cancelSubtitleIntroPreview: vi.fn(async () => undefined),
    ensureMetadata: vi.fn(async (id: string) => videos.find((video) => video.id === id)!),
    ensureIntroThumbnail: vi.fn(async (id: string) => ({ url: `preview-media://intro-thumbnail/${id}` })),
    getPreviewOutputHistory: vi.fn(async () => ({ outputs: [] })),
    setIntroSegments: vi.fn(async (next: IntroSuggestion[]) => ({ ...initial, introSegments: next })),
    ...options.api,
  };
  Object.defineProperty(window, "sourceApp", { configurable: true, value: api });
  const element = (project: ProjectManifest) => {
    const studio = <IntroStudio project={project} videos={videos} onClose={vi.fn()} onProjectUpdated={vi.fn()} />;
    return options.strict ? <StrictMode>{studio}</StrictMode> : studio;
  };
  const view = render(element(initial));
  return { api, view, preferences, rerender: (project: ProjectManifest) => view.rerender(element(project)) };
}

const settle = (ms = 40) => act(async () => new Promise<void>((resolve) => setTimeout(resolve, ms)));
const bgmCheckbox = () => screen.getByRole("checkbox", { name: /看片頭時套用配樂/ });

// A leftover rejected promise needs no assertion here: vitest fails the run on any unhandled rejection.
beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockReturnValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("intro thumbnails that failed", () => {
  const observers = new Set<VisibleObserver>();
  /** Like the browser: every newly observed node is reported once, asynchronously. */
  class VisibleObserver {
    private readonly nodes = new Set<Element>();
    constructor(private readonly callback: IntersectionObserverCallback) {
      observers.add(this);
    }
    observe(node: Element) {
      if (this.nodes.has(node)) return;
      this.nodes.add(node);
      setTimeout(() => this.report(node), 0);
    }
    unobserve(node: Element) {
      this.nodes.delete(node);
    }
    disconnect() {
      this.nodes.clear();
      observers.delete(this);
    }
    report(node: Element) {
      if (!this.nodes.has(node)) return;
      act(() =>
        this.callback(
          [{ isIntersecting: true, target: node } as unknown as IntersectionObserverEntry],
          this as unknown as IntersectionObserver,
        ),
      );
    }
    reportAll() {
      [...this.nodes].forEach((node) => this.report(node));
    }
  }
  beforeEach(() => {
    observers.clear();
    vi.stubGlobal("IntersectionObserver", VisibleObserver);
  });

  const failing = () =>
    vi.fn(async (_assetId: string, _inMs: number, _outMs: number): Promise<{ url: string }> => {
      throw new Error("縮圖失敗");
    });

  it("asks once per segment across re-renders and repeated intersections", async () => {
    const ensureIntroThumbnail = failing();
    const project = makeProject();
    const { rerender } = setup(project, { api: { ensureIntroThumbnail } });
    await settle();
    expect(await screen.findByLabelText("片頭第 1 段縮圖載入失敗")).toBeInTheDocument();
    for (let round = 0; round < 3; round += 1) {
      rerender({ ...project });
      // Selecting another segment re-renders the list and refreshes its source through ensureMetadata.
      fireEvent.click(document.querySelectorAll(".suggestion-select")[round % 2]);
      observers.forEach((observer) => observer.reportAll());
      await settle(20);
    }
    expect(ensureIntroThumbnail.mock.calls.map(([id]) => id).sort()).toEqual(["video-a", "video-b"]);
    expect(screen.getByLabelText("片頭第 2 段縮圖載入失敗")).toBeInTheDocument();
  });

  it("does not ask again for the current range when older ranges fail after it", async () => {
    const fail: Array<() => void> = [];
    const ensureIntroThumbnail = vi.fn(
      (_assetId: string, _inMs: number, _outMs: number) =>
        new Promise<{ url: string }>((_resolve, reject) => fail.push(() => reject(new Error("縮圖失敗")))),
    );
    setup(makeProject({ introSegments: [segment("s1", "video-a")] }), { api: { ensureIntroThumbnail } });
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "調整片頭第 1 段裁切與長度" }));
    for (const seconds of ["6", "7"]) {
      fireEvent.change(screen.getByLabelText("video-a.mp4片段秒數"), { target: { value: seconds } });
      await settle();
    }
    const ranges = [4_000, 6_000, 7_000];
    expect(ensureIntroThumbnail.mock.calls.map((call) => call[2])).toEqual(ranges);
    for (const reject of [...fail].reverse()) {
      reject();
      await settle();
    }
    expect(ensureIntroThumbnail.mock.calls.map((call) => call[2])).toEqual(ranges);
  });

  it("asks again for the reloaded segment only", async () => {
    const ensureIntroThumbnail = failing();
    setup(makeProject(), { api: { ensureIntroThumbnail } });
    await settle();
    ensureIntroThumbnail.mockClear();
    ensureIntroThumbnail.mockResolvedValueOnce({ url: "preview-media://intro-thumbnail/retried" });
    fireEvent.click(screen.getByRole("button", { name: "片頭第 1 段更多設定" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /縮圖/ }));
    await settle();
    expect(ensureIntroThumbnail.mock.calls).toEqual([["video-a", 0, 4_000]]);
    expect(screen.getByAltText(/片頭第 1 段 .*第一幀縮圖/)).toHaveAttribute(
      "src",
      "preview-media://intro-thumbnail/retried",
    );
  });

  it("asks again when the clip range or the source file changes", async () => {
    const ensureIntroThumbnail = failing();
    const project = makeProject();
    const { rerender } = setup(project, { api: { ensureIntroThumbnail } });
    await settle();
    ensureIntroThumbnail.mockClear();

    fireEvent.click(screen.getByRole("button", { name: "調整片頭第 2 段裁切與長度" }));
    fireEvent.change(screen.getByLabelText("video-b.mp4片段秒數"), { target: { value: "6" } });
    await settle();
    expect(ensureIntroThumbnail.mock.calls).toEqual([["video-b", 0, 6_000]]);
    ensureIntroThumbnail.mockClear();

    rerender({ ...project, sources: [{ ...videos[0], previewCacheKey: "key-relinked" }, videos[1]] });
    await settle();
    expect(ensureIntroThumbnail.mock.calls).toEqual([["video-a", 0, 4_000]]);
  });
});

describe("看片頭時套用配樂", () => {
  const withMusic = (overrides: Partial<ProjectManifest> = {}) =>
    makeProject({ bgmTracks: [track("one")], ...overrides });

  it("loads the preview once, without playing it, when the page opens with the choice saved", async () => {
    const project = withMusic();
    const { api, rerender, preferences } = setup(project, { saved: true, strict: true });
    expect(await screen.findByLabelText("片頭配樂同步 480P 預覽")).toHaveAttribute("src", builtPreview.url);
    expect(bgmCheckbox()).toBeChecked();
    rerender({ ...project, introSegments: [segment("s1", "video-a", 5_000)] });
    fireEvent.click(screen.getByRole("button", { name: "片頭第 1 段更多設定" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "往後一個順位" }));
    await settle();
    expect(api.setIntroSegments).toHaveBeenCalledTimes(1);
    expect(api.buildSubtitleIntroPreview).toHaveBeenCalledTimes(1);
    expect(api.buildSubtitleIntroPreview).toHaveBeenCalledWith(true);
    expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
    expect(preferences.includeBgm).toBe(true);
  });

  it.each([
    ["no segments", withMusic({ introSegments: [] })],
    ["no music", withMusic({ bgmTracks: [] })],
    [
      "a track without a local file",
      withMusic({ bgmTracks: [track("one"), track("two", { resolutionStatus: "NEEDS_LOCAL_FILE" })] }),
    ],
    ["an intro longer than its target", withMusic({ introTargetDurationMs: 5_000 })],
  ])("stays off, builds nothing and keeps the saved choice with %s", async (_name, project) => {
    const { api, preferences } = setup(project, { saved: true });
    await settle();
    expect(api.getUserPreferences).toHaveBeenCalled();
    expect(bgmCheckbox()).not.toBeChecked();
    expect(api.buildSubtitleIntroPreview).not.toHaveBeenCalled();
    expect(preferences.includeBgm).toBe(true);
  });

  it("does not build when the saved choice is off or cannot be read", async () => {
    const off = setup(withMusic());
    await settle();
    expect(off.api.buildSubtitleIntroPreview).not.toHaveBeenCalled();
    off.view.unmount();
    const unreadable = setup(withMusic(), {
      api: { getUserPreferences: vi.fn(async () => Promise.reject(new Error("讀取失敗"))) },
    });
    await settle();
    expect(unreadable.api.buildSubtitleIntroPreview).not.toHaveBeenCalled();
    expect(bgmCheckbox()).not.toBeChecked();
  });

  it.each([
    ["keeps the saved choice when the automatic build", true],
    ["turns the saved choice off when a build the user asked for", false],
  ])("unticks the box, keeps the error and %s fails", async (_name, saved) => {
    const buildSubtitleIntroPreview = vi.fn(async () => Promise.reject(new Error("配樂不存在或已離線")));
    const { preferences } = setup(withMusic(), { saved, api: { buildSubtitleIntroPreview } });
    await settle();
    if (!saved) fireEvent.click(bgmCheckbox());
    await settle();
    expect(buildSubtitleIntroPreview).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert")).toHaveTextContent("配樂不存在或已離線");
    expect(bgmCheckbox()).not.toBeChecked();
    expect(bgmCheckbox()).toBeEnabled();
    expect(preferences.includeBgm).toBe(saved);
  });

  it("never ticks the box for a request that cannot be built", async () => {
    const { api, preferences } = setup(withMusic({ introSegments: [] }), { saved: true });
    await settle();
    fireEvent.click(bgmCheckbox());
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent("片頭目前沒有片段");
    expect(bgmCheckbox()).not.toBeChecked();
    expect(api.buildSubtitleIntroPreview).not.toHaveBeenCalled();
    expect(preferences.includeBgm).toBe(false);
  });

  it("does nothing when the page closes before the saved choice is read", async () => {
    let answer!: (value: unknown) => void;
    const getUserPreferences = vi.fn(() => new Promise((resolve) => (answer = resolve)));
    const { api, view } = setup(withMusic(), { api: { getUserPreferences } });
    view.unmount();
    answer({ renderDefaults: { introPreviewIncludeBgm: true } });
    await settle();
    expect(api.buildSubtitleIntroPreview).not.toHaveBeenCalled();
  });

  it("ignores a build that fails after the page closed", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let fail!: (reason: unknown) => void;
    const buildSubtitleIntroPreview = vi.fn(() => new Promise((_resolve, reject) => (fail = reject)));
    const { api, view, preferences } = setup(withMusic(), { saved: true, api: { buildSubtitleIntroPreview } });
    await waitFor(() => expect(buildSubtitleIntroPreview).toHaveBeenCalledTimes(1));
    view.unmount();
    fail(new Error("太晚了"));
    await settle();
    expect(api.updateUserPreferences).not.toHaveBeenCalled();
    expect(preferences.includeBgm).toBe(true);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it.each([
    ["starts its own build after another failure", "來源暫時無法讀取", 2],
    ["stays off quietly after a cancel", "480P 片頭字幕預覽已取消。", 1],
  ])("does not take over the error of the previous visit's build: %s", async (_name, message, builds) => {
    let fail!: (reason: unknown) => void;
    const buildSubtitleIntroPreview = vi
      .fn(async () => builtPreview)
      .mockImplementationOnce(() => new Promise((_resolve, reject) => (fail = reject)));
    const first = setup(withMusic(), { saved: true, api: { buildSubtitleIntroPreview } });
    await waitFor(() => expect(buildSubtitleIntroPreview).toHaveBeenCalledTimes(1));
    first.view.unmount();
    const { preferences } = setup(withMusic(), { saved: true, api: { buildSubtitleIntroPreview } });
    await settle();
    fail(new Error(message));
    await settle();
    expect(buildSubtitleIntroPreview).toHaveBeenCalledTimes(builds);
    if (builds === 2) expect(bgmCheckbox()).toBeChecked();
    else expect(bgmCheckbox()).not.toBeChecked();
    expect(bgmCheckbox()).toBeEnabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(preferences.includeBgm).toBe(true);
  });

  it("waits for a build still running from the previous visit instead of colliding with it", async () => {
    let running = false;
    let finish!: () => void;
    // The main process refuses a second build while one is running.
    const buildSubtitleIntroPreview = vi.fn(async () => {
      if (running) throw new Error("480P 片頭字幕預覽正在建立中。");
      running = true;
      if (buildSubtitleIntroPreview.mock.calls.length === 1) await new Promise<void>((resolve) => (finish = resolve));
      running = false;
      return builtPreview;
    });
    const first = setup(withMusic(), { saved: true, api: { buildSubtitleIntroPreview } });
    await waitFor(() => expect(buildSubtitleIntroPreview).toHaveBeenCalledTimes(1));
    first.view.unmount();
    const { preferences } = setup(withMusic(), { saved: true, api: { buildSubtitleIntroPreview } });
    await settle();
    expect(buildSubtitleIntroPreview).toHaveBeenCalledTimes(1);
    expect(screen.getByText("正在建立配樂同步預覽…")).toBeInTheDocument();
    finish();
    expect(await screen.findByLabelText("片頭配樂同步 480P 預覽")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(preferences.includeBgm).toBe(true);
  });
});

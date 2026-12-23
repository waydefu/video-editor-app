// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectManifest, SourceAsset, ViewMode } from "../../src/shared/domain";
import { FilmClock } from "../../src/renderer/film/film-clock";
import { buildTimelineOverview } from "../../src/renderer/film/film-model";
import { AssetGrid, nextSelectionIndex } from "../../src/renderer/app/AssetGrid";
import { SourcesWorkspace, type SourcesWorkspaceProps } from "../../src/renderer/workspace/sources/SourcesWorkspace";

class ImmediateIntersectionObserver {
  constructor(private readonly callback: IntersectionObserverCallback) {}
  observe(element: Element) {
    this.callback(
      [{ isIntersecting: true, target: element } as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    );
  }
  disconnect() {}
  unobserve() {}
  takeRecords() {
    return [];
  }
}

const asset = (id: string, overrides: Partial<SourceAsset> = {}): SourceAsset =>
  ({
    id,
    fileName: `${id}.mp4`,
    sourcePath: `C:\\Media\\${id}.mp4`,
    kind: "VIDEO",
    sizeBytes: 1_000_000,
    metadataState: "READY",
    mediaInfo: { width: 1920, height: 1080, durationMs: 20_000, videoCodec: "h264" },
    ...overrides,
  }) as unknown as SourceAsset;

const clips = [
  asset("a", { previewRange: { inMs: 2_000, outMs: 12_000 }, mainAudioGates: { original: false } as never }),
  asset("b"),
  asset("c", { kind: "IMAGE", fileName: "c.jpg", mediaInfo: undefined, imageDurationMs: 5_000 }),
];

const project = {
  id: "p",
  name: "測試",
  sources: clips,
  timelineOrder: clips.map((item) => item.id),
  pendingAssetIds: [],
  subtitleCues: [{ id: "cue", sourceAssetId: "a", startMs: 0, endMs: 1_000, text: "x", reviewStatus: "CONFIRMED" }],
  timelineTransitionSeconds: 0,
  excludedMainAssetIds: [],
  mediaInsertions: [],
  introSegments: [],
  introSegmentMaxDurationMs: 15_000,
  photoSoundEffect: { displayName: "快門", volumePercent: 70 },
  bgmTracks: [],
} as unknown as ProjectManifest;

function installApi() {
  const api = {
    ensureMetadata: vi.fn(async (id: string) => clips.find((item) => item.id === id)),
    ensurePreview: vi.fn(async (id: string, variant: string) => ({
      assetId: id,
      variant,
      url: `preview-media://cache/${id}/${variant}`,
      cacheStatus: "HIT",
    })),
    cancelPreview: vi.fn(async () => undefined),
    setPreviewRange: vi.fn(async (_id: string, range: { inMs: number; outMs: number }) => ({
      asset: { ...clips[0], previewRange: range },
      project,
    })),
    setMainAudioGates: vi.fn(async () => project),
    setImageDuration: vi.fn(),
    setPhotoSoundEnabled: vi.fn(),
    setDubWithBgm: vi.fn(),
    getUserPreferences: vi.fn(async () => ({})),
    setVolumeSegments: vi.fn(async () => clips[1]),
    copyTimelineAsset: vi.fn(async () => ({ project, assetId: "b" })),
  };
  Object.defineProperty(window, "sourceApp", { configurable: true, value: api });
  return api;
}

beforeEach(() => {
  vi.stubGlobal("IntersectionObserver", ImmediateIntersectionObserver);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const noop = () => undefined;

function gridProps(viewMode: ViewMode, selectedAssetId: string | undefined, onSelect: (id: string) => void = vi.fn()) {
  return {
    project,
    assets: clips,
    viewMode,
    selectedAssetId,
    insertionDataByAsset: new Map(),
    subtitleCountByAsset: new Map([["a", 3]]),
    onSelect,
    onPlay: vi.fn(),
    onOpenExternalDirect: noop,
    onOpenExternalOptions: noop,
    onRemove: noop,
    onAssetUpdated: noop,
    onGridDragStart: noop,
    onGridDragEnter: noop,
    onGridDragEnd: noop,
    onTrimPreview: vi.fn(),
    onTrim: vi.fn(async () => true),
  };
}

describe("nextSelectionIndex", () => {
  it("moves by one horizontally, by a row vertically, and clamps at both ends", () => {
    expect(nextSelectionIndex("ArrowRight", 1, 5, 3)).toBe(2);
    expect(nextSelectionIndex("ArrowLeft", 0, 5, 3)).toBe(0);
    expect(nextSelectionIndex("ArrowDown", 1, 5, 3)).toBe(4);
    expect(nextSelectionIndex("ArrowDown", 3, 5, 3)).toBe(4);
    expect(nextSelectionIndex("ArrowUp", 4, 5, 3)).toBe(1);
    expect(nextSelectionIndex("Home", 3, 5, 3)).toBe(0);
    expect(nextSelectionIndex("End", 0, 5, 3)).toBe(4);
  });
});

describe("AssetGrid selection", () => {
  beforeEach(() => {
    installApi();
  });

  it("selects a card on click and marks it with aria-current and the lime outline class", () => {
    const onSelect = vi.fn();
    render(<AssetGrid {...gridProps("GRID", "a", onSelect)} />);
    const second = screen.getByRole("article", { name: "影片 b.mp4，順序 2" });
    fireEvent.click(second);
    expect(onSelect).toHaveBeenCalledWith("b");
    const first = screen.getByRole("article", { name: "影片 a.mp4，順序 1" });
    expect(first).toHaveClass("is-selected");
    expect(first).toHaveAttribute("aria-current", "true");
    expect(first).toHaveAttribute("tabindex", "0");
    expect(second).toHaveAttribute("tabindex", "-1");
  });

  it("moves the selection with the arrow keys and focuses the new card", () => {
    const Harness = () => {
      const [selected, setSelected] = useState("a");
      return <AssetGrid {...gridProps("GRID", selected, setSelected)} />;
    };
    render(<Harness />);
    const first = screen.getByRole("article", { name: "影片 a.mp4，順序 1" });
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowRight" });
    const second = screen.getByRole("article", { name: "影片 b.mp4，順序 2" });
    expect(second).toHaveClass("is-selected");
    expect(second).toHaveFocus();
    fireEvent.keyDown(second, { key: "End" });
    expect(screen.getByRole("article", { name: "照片 c.jpg，順序 3" })).toHaveClass("is-selected");
    fireEvent.keyDown(screen.getByRole("article", { name: "照片 c.jpg，順序 3" }), { key: "ArrowRight" });
    expect(screen.getByRole("article", { name: "照片 c.jpg，順序 3" })).toHaveClass("is-selected");
  });

  it("keeps cards to thumbnail, basic info and the trim handles", () => {
    render(<AssetGrid {...gridProps("GRID", "a")} />);
    const card = screen.getByRole("article", { name: "影片 a.mp4，順序 1" });
    expect(within(card).getByText("a.mp4")).toBeInTheDocument();
    // trimmed: used / original duration
    expect(within(card).getByText("0:10 / 0:20")).toBeInTheDocument();
    expect(within(card).getByLabelText("已修剪")).toBeInTheDocument();
    expect(within(card).getByLabelText("字幕 3 則")).toBeInTheDocument();
    expect(within(card).getByLabelText("原音已關閉")).toBeInTheDocument();
    expect(within(card).queryByRole("checkbox")).not.toBeInTheDocument();
    expect(within(card).getAllByRole("slider")).toHaveLength(2);
    expect(within(card).queryByText(/影格分析|音量|安插/)).not.toBeInTheDocument();
  });

  it("trims on the card: shows the frame while a handle moves, saves when it is let go", () => {
    const props = gridProps("GRID", "a");
    render(<AssetGrid {...props} />);
    const start = screen.getByLabelText("a.mp4 起點");
    fireEvent.change(start, { target: { value: "3000" } });
    expect(props.onTrimPreview).toHaveBeenLastCalledWith("a", 3000);
    expect(props.onTrim).not.toHaveBeenCalled();
    fireEvent.pointerUp(start);
    expect(props.onTrim).toHaveBeenCalledWith("a", { inMs: 3000, outMs: 12_000 });
    fireEvent.change(screen.getByLabelText("a.mp4 停止點"), { target: { value: "9000" } });
    expect(props.onTrimPreview).toHaveBeenLastCalledWith("a", 8900);
  });

  it("picks the card up from anywhere except the trim handles and the menu", () => {
    const onGridDragStart = vi.fn();
    render(<AssetGrid {...gridProps("GRID", "a")} onGridDragStart={onGridDragStart} />);
    const card = screen.getByRole("article", { name: "影片 a.mp4，順序 1" });
    const dataTransfer = { setData: vi.fn() };
    fireEvent.pointerDown(screen.getByLabelText("a.mp4 起點"));
    fireEvent.dragStart(card, { dataTransfer });
    expect(onGridDragStart).not.toHaveBeenCalled();
    fireEvent.pointerDown(screen.getByRole("button", { name: "播放 a.mp4" }));
    fireEvent.dragStart(card, { dataTransfer });
    expect(onGridDragStart).toHaveBeenCalledWith("a");
  });

  it("renders a compact 40px list row with number, name, duration and status icons", () => {
    render(<AssetGrid {...gridProps("LIST", "b")} />);
    const row = screen.getByRole("article", { name: "影片 a.mp4，順序 1" });
    expect(row).toHaveClass("is-list");
    expect(row).not.toHaveAttribute("draggable", "true");
    expect(row.querySelector(".sequence-number")).toHaveTextContent("01");
    expect(within(row).getByText("0:10 / 0:20")).toBeInTheDocument();
    expect(within(row).getByLabelText("已修剪")).toBeInTheDocument();
    expect(row.querySelector(".thumb-frame")).toBeNull();
    expect(screen.getByRole("article", { name: "影片 b.mp4，順序 2" })).toHaveClass("is-selected");
  });
});

describe("SourcesWorkspace", () => {
  function renderWorkspace(overrides: Partial<SourcesWorkspaceProps> = {}) {
    const props: SourcesWorkspaceProps = {
      ...gridProps("GRID", "a"),
      film: buildTimelineOverview(project),
      clock: new FilmClock(),
      wideLibrary: false,
      onError: vi.fn(),
      onShowFilm: vi.fn(),
      onSelectedAssetChange: vi.fn(),
      insertionDataByAsset: new Map(),
      outputRangesByAsset: new Map(),
      gridOutputIncludeIntro: false,
      header: <div>header</div>,
      toolbar: <div>toolbar</div>,
      footer: null,
      onOpen: vi.fn(),
      onOpenVolume: vi.fn(),
      onOpenMaterialAnalysis: vi.fn(),
      onOpenMediaInsertion: vi.fn(),
      onProjectUpdated: vi.fn(),
      onAssetUpdated: vi.fn(),
      onRemove: vi.fn(),
      onMove: vi.fn(),
      ...overrides,
    } as SourcesWorkspaceProps;
    return { props, ...render(<SourcesWorkspace {...props} />) };
  }

  const openMore = () => {
    fireEvent.click(screen.getByRole("button", { name: "更多" }));
    return screen.getByRole("complementary", { name: "更多設定" });
  };

  it("keeps the tools and 更多設定 on the selected clip", () => {
    installApi();
    const { props, rerender } = renderWorkspace();
    expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
    expect(within(openMore()).getByText("a.mp4")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("article", { name: "影片 b.mp4，順序 2" }));
    expect(props.onSelectedAssetChange).toHaveBeenCalledWith("b");
    // The film goes to the start of the clip that was chosen.
    expect(props.clock.get().timeMs).toBe(10_000);
    rerender(<SourcesWorkspace {...props} selectedAssetId="b" />);
    expect(screen.getByRole("button", { name: "從正片移除 b.mp4" })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
  });

  it("falls back to the first clip when nothing is selected", () => {
    installApi();
    renderWorkspace({ selectedAssetId: undefined });
    expect(screen.getByRole("article", { name: "影片 a.mp4，順序 1" })).toHaveClass("is-selected");
  });

  it("an audio-track toggle in the inspector calls setMainAudioGates and updates the project", async () => {
    const api = installApi();
    const { props } = renderWorkspace();
    const inspector = openMore();
    expect(within(inspector).getByRole("checkbox", { name: "原音" })).not.toBeChecked();
    fireEvent.click(within(inspector).getByRole("checkbox", { name: "BGM" }));
    await waitFor(() =>
      expect(api.setMainAudioGates).toHaveBeenCalledWith("a", {
        original: false,
        voice: true,
        bgm: false,
        sfx: true,
      }),
    );
    await waitFor(() => expect(props.onProjectUpdated).toHaveBeenCalledWith(project));
    expect(await within(inspector).findByText(/BGM已關閉/)).toBeInTheDocument();
    expect(within(inspector).queryByText(/[✓–]/)).not.toBeInTheDocument();
  });

  it("sets start and end under the film by dragging, stepping or typing", async () => {
    const api = installApi();
    const { props } = renderWorkspace();
    const start = screen.getByLabelText("從這裡開始時間");
    expect(start).toHaveValue("0:02.00");
    fireEvent.click(screen.getByRole("button", { name: "剪頭尾" }));
    const handle = screen.getByLabelText("片段起點");
    fireEvent.change(handle, { target: { value: "3000" } });
    expect(props.clock.get().peek).toEqual({ assetId: "a", sourceMs: 3000 });
    fireEvent.pointerUp(handle);
    await waitFor(() => expect(api.setPreviewRange).toHaveBeenLastCalledWith("a", { inMs: 3000, outMs: 12_000 }));
    await waitFor(() => expect(props.onProjectUpdated).toHaveBeenCalledWith(project));
    fireEvent.click(screen.getByRole("button", { name: "到這裡結束往前 0.1 秒" }));
    await waitFor(() => expect(api.setPreviewRange).toHaveBeenLastCalledWith("a", { inMs: 3000, outMs: 11_900 }));
    fireEvent.change(start, { target: { value: "4.5" } });
    fireEvent.keyDown(start, { key: "Enter" });
    await waitFor(() => expect(api.setPreviewRange).toHaveBeenLastCalledWith("a", { inMs: 4500, outMs: 11_900 }));
    // Nonsense puts the old value back.
    fireEvent.change(start, { target: { value: "abc" } });
    fireEvent.blur(start);
    expect(start).toHaveValue("0:04.50");
  });

  it("splits at the playhead with S, uses a clip again, and says when the playhead is elsewhere", async () => {
    const api = installApi();
    const { props } = renderWorkspace();
    act(() => props.clock.seek(4_000));
    fireEvent.keyDown(document.body, { key: "s" });
    // 4 s into the film is 6 s into the source: the clip starts at 2 s.
    await waitFor(() => expect(api.copyTimelineAsset).toHaveBeenCalledWith("a", 6_000));
    await waitFor(() => expect(props.onSelectedAssetChange).toHaveBeenCalledWith("b"));
    fireEvent.click(screen.getByRole("button", { name: "再用一次" }));
    await waitFor(() => expect(api.copyTimelineAsset).toHaveBeenLastCalledWith("a", undefined));
    act(() => props.clock.seek(15_000));
    await waitFor(() => expect(screen.getByRole("button", { name: "分割" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "分割" }));
    expect(screen.getByRole("alert")).toHaveTextContent("先把播放位置移到這個片段裡");
    expect(api.copyTimelineAsset).toHaveBeenCalledTimes(2);
  });

  it("changes the volume of the whole clip and leaves several volume segments to their own editor", async () => {
    const api = installApi();
    const { props, rerender } = renderWorkspace();
    const volume = screen.getByLabelText(/^音量/);
    fireEvent.change(volume, { target: { value: "150" } });
    fireEvent.pointerUp(volume);
    await waitFor(() =>
      expect(api.setVolumeSegments).toHaveBeenCalledWith("a", [
        { id: "clip-volume", startMs: 2_000, endMs: 12_000, volumePercent: 150 },
      ]),
    );
    const parts = [
      { id: "1", startMs: 2_000, endMs: 4_000, volumePercent: 50 },
      { id: "2", startMs: 5_000, endMs: 6_000, volumePercent: 80 },
    ];
    const several = { ...clips[0], volumeSegments: parts };
    rerender(<SourcesWorkspace {...props} assets={[several, clips[1], clips[2]]} />);
    fireEvent.click(screen.getByRole("button", { name: "分段音量" }));
    expect(props.onOpenVolume).toHaveBeenCalledWith(several);
  });

  it("routes the tool buttons, reorder and remove to the same handlers the card used", () => {
    installApi();
    const { props } = renderWorkspace();
    const inspector = openMore();
    fireEvent.click(within(inspector).getByRole("button", { name: /^音量區段/ }));
    expect(props.onOpenVolume).toHaveBeenCalledWith(clips[0]);
    fireEvent.click(within(inspector).getByRole("button", { name: /於影片時段插入照片或影片/ }));
    expect(props.onOpenMediaInsertion).toHaveBeenCalledWith(clips[0]);
    fireEvent.click(within(inspector).getByRole("button", { name: /^刪除／排除部分片段/ }));
    expect(props.onOpen).toHaveBeenCalledWith(clips[0]);
    fireEvent.click(within(inspector).getByRole("button", { name: "影格分析 → 字幕" }));
    expect(props.onOpenMaterialAnalysis).toHaveBeenCalledWith(clips[0]);
    expect(screen.getByRole("button", { name: "往前 a.mp4" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "往後 a.mp4" }));
    expect(props.onMove).toHaveBeenCalledWith("a", 1);
    fireEvent.click(screen.getByRole("button", { name: "從正片移除 a.mp4" }));
    expect(props.onRemove).toHaveBeenCalledWith(clips[0]);
  });

  it("shows the photo-only controls for a selected photo", () => {
    installApi();
    renderWorkspace({ selectedAssetId: "c" });
    const inspector = openMore();
    expect(within(inspector).getByRole("combobox", { name: "c.jpg 照片顯示時間" })).toHaveValue("5000");
    expect(within(inspector).getByRole("checkbox", { name: /^拍照音效/ })).toBeChecked();
    expect(screen.queryByRole("button", { name: "剪頭尾" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "分割" })).not.toBeInTheDocument();
  });

  it("plays the film from the preview copies and starts at a clip from its play button", async () => {
    const api = installApi();
    const { props } = renderWorkspace();
    await waitFor(() => expect(api.ensurePreview).toHaveBeenCalledWith("a", "VIDEO_PROXY"));
    expect(await screen.findByLabelText("素材預覽 a.mp4")).toHaveAttribute(
      "src",
      "preview-media://cache/a/VIDEO_PROXY",
    );
    // The next clip is loaded ahead, so the cut does not wait.
    expect(await screen.findByLabelText("素材預覽 b.mp4")).toBeInTheDocument();
    expect(screen.getByText("x")).toHaveClass("film-caption");
    fireEvent.click(screen.getByRole("button", { name: "播放 b.mp4" }));
    expect(props.onSelectedAssetChange).toHaveBeenCalledWith("b");
    expect(props.clock.get()).toMatchObject({ timeMs: 10_000, playing: true });
    fireEvent.keyDown(document.body, { key: " " });
    expect(props.clock.get().playing).toBe(false);
    fireEvent.change(screen.getByRole("slider", { name: "播放進度" }), { target: { value: "31000" } });
    expect(props.onSelectedAssetChange).toHaveBeenLastCalledWith("c");
  });

  it("starts over with the space bar at the end of the film", () => {
    installApi();
    const { props } = renderWorkspace();
    act(() => props.clock.seek(props.film.totalMs));
    fireEvent.keyDown(document.body, { key: " " });
    expect(props.clock.get()).toMatchObject({ timeMs: 0, playing: true });
    act(() => props.clock.pause());
  });

  it("plays with the space bar after a button was clicked; a button reached with the keyboard is pressed", () => {
    installApi();
    const { props } = renderWorkspace();
    const button = screen.getByRole("button", { name: "再用一次" });
    const ring = vi.spyOn(button, "matches").mockReturnValue(false);
    button.focus();
    fireEvent.keyDown(button, { key: " " });
    expect(props.clock.get().playing).toBe(true);
    act(() => props.clock.pause());
    button.blur();
    ring.mockReturnValue(true);
    button.focus();
    fireEvent.keyDown(button, { key: " " });
    expect(props.clock.get().playing).toBe(false);
  });

  it("puts the start and stop points back when the project refuses them", async () => {
    const api = installApi();
    api.setPreviewRange.mockRejectedValue(new Error("裁切範圍必須位於影片內"));
    const { props } = renderWorkspace();
    const card = screen.getByLabelText("a.mp4 起點");
    fireEvent.change(card, { target: { value: "3000" } });
    fireEvent.pointerUp(card);
    await waitFor(() => expect(props.onError).toHaveBeenCalledWith("裁切範圍必須位於影片內"));
    await waitFor(() => expect(card).toHaveValue("2000"));
    fireEvent.click(screen.getByRole("button", { name: "到這裡結束往前 0.1 秒" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("裁切範圍必須位於影片內");
    await waitFor(() => expect(screen.getByLabelText("到這裡結束時間")).toHaveValue("0:12.00"));
  });

  it("does not save a handle that was only touched, and shows the time that was really used", async () => {
    const api = installApi();
    renderWorkspace();
    fireEvent.click(screen.getByRole("button", { name: "剪頭尾" }));
    fireEvent.pointerUp(screen.getByLabelText("片段起點"));
    fireEvent.blur(screen.getByLabelText("片段停止點"));
    expect(api.setPreviewRange).not.toHaveBeenCalled();
    // The clip already ends later than this start allows: 0.1 s is always left.
    const start = screen.getByLabelText("從這裡開始時間");
    fireEvent.change(start, { target: { value: "99" } });
    fireEvent.keyDown(start, { key: "Enter" });
    await waitFor(() => expect(start).toHaveValue("0:11.90"));
  });

  it("offers no tools for footage that is only in the intro", () => {
    installApi();
    const onlyIntro = asset("intro");
    const withIntro = {
      ...project,
      sources: [...clips, onlyIntro],
      introSegments: [{ id: "i1", assetId: "intro", inMs: 0, outMs: 4_000 }],
    } as unknown as ProjectManifest;
    renderWorkspace({ project: withIntro, film: buildTimelineOverview(withIntro), selectedAssetId: "intro" });
    expect(screen.getByText(/這一段只用在片頭/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /從正片移除/ })).not.toBeInTheDocument();
  });

  it("offers no photo lengths for a video whose length is still being read", () => {
    installApi();
    const reading = asset("b", { mediaInfo: undefined, metadataState: "PENDING" });
    renderWorkspace({ assets: [clips[0], reading, clips[2]], selectedAssetId: "b" });
    expect(document.querySelector(".clip-bar__seconds")).toBeNull();
  });

  it("says that the preview is being prepared until it can play", async () => {
    const api = installApi();
    const ready = api.ensurePreview.getMockImplementation()!;
    api.ensurePreview.mockImplementation(async (id, variant) => {
      if (variant === "VIDEO_PROXY") await new Promise(() => undefined);
      return ready(id, variant);
    });
    renderWorkspace({ assets: [clips[0]], selectedAssetId: "a" });
    expect(screen.getByText("正在準備預覽…")).toBeInTheDocument();
    await waitFor(() => expect(api.ensurePreview).toHaveBeenCalledWith("a", "VIDEO_PROXY"));
  });

  it("shows the start page between the intro and the main film, and plays through it", () => {
    installApi();
    const withIntro = {
      ...project,
      introSegments: [{ id: "i1", assetId: "a", inMs: 0, outMs: 4_000 }],
    } as unknown as ProjectManifest;
    const film = buildTimelineOverview(withIntro, {
      prependIntro: true,
      mainStartCard: { line1: "漫步風光", line2: "旅程開始", durationSeconds: 3, transitionStyle: "HARD_CUT" } as never,
    });
    const { props } = renderWorkspace({ project: withIntro, film });
    act(() => props.clock.seek(5_000));
    expect(screen.getByText("旅程開始")).toBeInTheDocument();
    expect(props.onSelectedAssetChange).not.toHaveBeenCalled();
  });

  it("lets pictures advance the film and stops at the end", async () => {
    installApi();
    const { props } = renderWorkspace();
    act(() => {
      props.clock.seek(34_800);
      props.clock.play();
    });
    await waitFor(() => expect(props.clock.get().playing).toBe(false), { timeout: 5000 });
    expect(props.clock.get().timeMs).toBeGreaterThan(34_900);
  });

  it("stays with the edited clip when the film changes under a resting playhead", () => {
    installApi();
    const { props, rerender } = renderWorkspace({ selectedAssetId: "b" });
    act(() => props.clock.seek(22_000));
    const moved = { ...project, timelineOrder: ["b", "a", "c"] } as ProjectManifest;
    rerender(<SourcesWorkspace {...props} project={moved} film={buildTimelineOverview(moved)} />);
    expect(props.clock.get().timeMs).toBe(0);
    act(() => props.clock.showFrame({ assetId: "a", sourceMs: 3_000 }));
    rerender(<SourcesWorkspace {...props} film={buildTimelineOverview(project)} />);
    expect(props.clock.get()).toMatchObject({ timeMs: 1_000, peek: undefined });
  });

  it("gives the whole width to the library when asked", () => {
    installApi();
    renderWorkspace({ wideLibrary: true });
    expect(screen.queryByRole("region", { name: "預覽" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("article")).toHaveLength(3);
  });
});

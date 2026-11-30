// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectManifest, SourceAsset, ViewMode } from "../../src/shared/domain";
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
  subtitleCues: [{ id: "cue", sourceAssetId: "a", startMs: 0, endMs: 1_000, text: "x" }],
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

  it("keeps cards to thumbnail and basic info: status icons only, no editing controls", () => {
    render(<AssetGrid {...gridProps("GRID", "a")} />);
    const card = screen.getByRole("article", { name: "影片 a.mp4，順序 1" });
    expect(within(card).getByText("a.mp4")).toBeInTheDocument();
    // trimmed: used / original duration plus a range line
    expect(within(card).getByText("0:10 / 0:20")).toBeInTheDocument();
    expect(card.querySelector(".card-range i")).not.toBeNull();
    expect(within(card).getByLabelText("已修剪")).toBeInTheDocument();
    expect(within(card).getByLabelText("字幕 3 則")).toBeInTheDocument();
    expect(within(card).getByLabelText("原音已關閉")).toBeInTheDocument();
    expect(within(card).queryByRole("checkbox")).not.toBeInTheDocument();
    expect(within(card).queryByRole("slider")).not.toBeInTheDocument();
    expect(within(card).queryByText(/影格分析|音量|安插/)).not.toBeInTheDocument();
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

describe("SourcesWorkspace inspector", () => {
  function renderWorkspace(overrides: Partial<SourcesWorkspaceProps> = {}) {
    const props: SourcesWorkspaceProps = {
      ...gridProps("GRID", "a"),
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

  it("binds the inspector to the selected asset and follows the selection", () => {
    installApi();
    const { props, rerender } = renderWorkspace();
    const inspector = screen.getByRole("complementary", { name: "片段設定" });
    expect(within(inspector).getByText("a.mp4")).toBeInTheDocument();
    expect(within(inspector).getByRole("button", { name: "從正片移除 a.mp4" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("article", { name: "影片 b.mp4，順序 2" }));
    expect(props.onSelectedAssetChange).toHaveBeenCalledWith("b");
    rerender(<SourcesWorkspace {...props} selectedAssetId="b" />);
    expect(
      within(screen.getByRole("complementary", { name: "片段設定" })).getByRole("button", {
        name: "從正片移除 b.mp4",
      }),
    ).toBeInTheDocument();
  });

  it("falls back to the first clip when nothing is selected", () => {
    installApi();
    renderWorkspace({ selectedAssetId: undefined });
    expect(screen.getByRole("article", { name: "影片 a.mp4，順序 1" })).toHaveClass("is-selected");
  });

  it("an audio-track toggle in the inspector calls setMainAudioGates and updates the project", async () => {
    const api = installApi();
    const { props } = renderWorkspace();
    const inspector = screen.getByRole("complementary", { name: "片段設定" });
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

  it("changing IN in the inspector persists the range through setPreviewRange", async () => {
    const api = installApi();
    const { props } = renderWorkspace();
    const inHandle = within(screen.getByRole("complementary", { name: "片段設定" })).getByLabelText("片段起點");
    fireEvent.change(inHandle, { target: { value: "3000" } });
    fireEvent.pointerUp(inHandle);
    await waitFor(() => expect(api.setPreviewRange).toHaveBeenCalledWith("a", { inMs: 3000, outMs: 12_000 }));
    await waitFor(() => expect(props.onAssetUpdated).toHaveBeenCalled());
    expect(props.onProjectUpdated).toHaveBeenCalledWith(project);
  });

  it("routes the tool buttons, reorder and remove to the same handlers the card used", () => {
    installApi();
    const { props } = renderWorkspace();
    const inspector = screen.getByRole("complementary", { name: "片段設定" });
    fireEvent.click(within(inspector).getByRole("button", { name: /^音量區段/ }));
    expect(props.onOpenVolume).toHaveBeenCalledWith(clips[0]);
    fireEvent.click(within(inspector).getByRole("button", { name: /於影片時段插入照片或影片/ }));
    expect(props.onOpenMediaInsertion).toHaveBeenCalledWith(clips[0]);
    fireEvent.click(within(inspector).getByRole("button", { name: /^刪除／排除部分片段/ }));
    expect(props.onOpen).toHaveBeenCalledWith(clips[0]);
    fireEvent.click(within(inspector).getByRole("button", { name: "影格分析 → 字幕" }));
    expect(props.onOpenMaterialAnalysis).toHaveBeenCalledWith(clips[0]);
    expect(within(inspector).getByRole("button", { name: "上移 a.mp4" })).toBeDisabled();
    fireEvent.click(within(inspector).getByRole("button", { name: "下移 a.mp4" }));
    expect(props.onMove).toHaveBeenCalledWith("a", 1);
    fireEvent.click(within(inspector).getByRole("button", { name: "從正片移除 a.mp4" }));
    expect(props.onRemove).toHaveBeenCalledWith(clips[0]);
  });

  it("shows the photo-only controls for a selected photo", () => {
    installApi();
    renderWorkspace({ selectedAssetId: "c" });
    const inspector = screen.getByRole("complementary", { name: "片段設定" });
    expect(within(inspector).getByRole("combobox", { name: "c.jpg 照片顯示時間" })).toHaveValue("5000");
    expect(within(inspector).getByRole("checkbox", { name: /預設相機快門音效/ })).toBeChecked();
    expect(within(inspector).queryByLabelText("片段起點")).not.toBeInTheDocument();
  });

  it("the viewer plays the selected clip's proxy and starts when the card play button is used", async () => {
    const api = installApi();
    const { props } = renderWorkspace();
    await waitFor(() => expect(api.ensurePreview).toHaveBeenCalledWith("a", "VIDEO_PROXY"));
    const player = await screen.findByLabelText("素材預覽 a.mp4");
    expect(player).toHaveAttribute("src", "preview-media://cache/a/VIDEO_PROXY");
    expect(player).toHaveProperty("muted", true);
    expect(screen.getByRole("slider", { name: "播放進度" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "播放 b.mp4" }));
    expect(props.onSelectedAssetChange).toHaveBeenCalledWith("b");
  });
});

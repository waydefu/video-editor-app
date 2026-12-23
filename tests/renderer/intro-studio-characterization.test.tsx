// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IntroStudio } from "../../src/renderer/components/IntroStudio";
import type { IntroAnalysisProgress, IntroSuggestion, ProjectManifest, SourceAsset } from "../../src/shared/domain";

afterEach(cleanup);

const videoA = {
  id: "video-a",
  kind: "VIDEO",
  fileName: "a.mp4",
  previewCacheKey: "key-a",
  mediaInfo: { durationMs: 20_000 },
} as unknown as SourceAsset;
const videoB = {
  id: "video-b",
  kind: "VIDEO",
  fileName: "b.mp4",
  previewCacheKey: "key-b",
  mediaInfo: { durationMs: 20_000 },
} as unknown as SourceAsset;

function segment(id: string, asset: SourceAsset, inMs = 0, outMs = 4_000): IntroSuggestion {
  return {
    id,
    assetId: asset.id,
    fileName: asset.fileName,
    inMs,
    outMs,
    score: 0,
    reasons: [],
    origin: "MANUAL",
    analysisMode: "LOCAL_SIGNAL_ONLY",
  };
}

function makeProject(segments: IntroSuggestion[]): ProjectManifest {
  return {
    id: "intro-characterization",
    name: "intro-characterization",
    sources: [videoA, videoB],
    introSegments: segments,
    timelineOrder: [videoA.id, videoB.id],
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
  } as unknown as ProjectManifest;
}

function setup(initial: ProjectManifest, overrides: Record<string, unknown> = {}) {
  const onProjectUpdated = vi.fn();
  const onClose = vi.fn();
  const unsubscribeProgress = vi.fn();
  const listeners: { progress?: (progress: IntroAnalysisProgress) => void } = {};
  const api = {
    onIntroAnalysisProgress: vi.fn((listener: (progress: IntroAnalysisProgress) => void) => {
      listeners.progress = listener;
      return unsubscribeProgress;
    }),
    onSubtitlePreviewProgress: vi.fn(() => vi.fn()),
    getUserPreferences: async () => ({ renderDefaults: { introPreviewIncludeBgm: false } }),
    ensureMetadata: vi.fn(async (id: string) => (id === videoB.id ? videoB : videoA)),
    ensureClipPreview: vi.fn(async () => ({ url: "preview://clip" })),
    ensurePreview: vi.fn(async () => ({ url: "preview://image" })),
    cancelClipPreview: vi.fn(async () => undefined),
    cancelPreview: vi.fn(async () => undefined),
    getProject: vi.fn(async () => initial),
    setIntroTargetDuration: vi.fn(async () => initial),
    setIntroSegmentMaxDuration: vi.fn(async () => initial),
    setAiStoryContext: vi.fn(async () => initial),
    setIntroSegments: vi.fn(async (next: IntroSuggestion[]) => ({ ...initial, introSegments: next })),
    removeIntroSegment: vi.fn(async (id: string) => ({
      ...initial,
      introSegments: initial.introSegments.filter((item) => item.id !== id),
    })),
    analyzeIntro: vi.fn(),
    cancelIntroAnalysis: vi.fn(async () => undefined),
    getPreviewOutputHistory: vi.fn(async () => ({ outputs: [] })),
    ...overrides,
  };
  Object.defineProperty(window, "sourceApp", { configurable: true, value: api });
  const view = render(
    <IntroStudio project={initial} videos={[videoA, videoB]} onClose={onClose} onProjectUpdated={onProjectUpdated} />,
  );
  return { api, view, onProjectUpdated, onClose, listeners, unsubscribeProgress };
}

describe("IntroStudio characterization", () => {
  describe("segment add / remove / reorder", () => {
    it("adds an existing asset as a manual segment, selects it and reports success", async () => {
      const { api, onProjectUpdated } = setup(makeProject([]));
      fireEvent.change(screen.getByLabelText("專案既有片頭素材"), { target: { value: videoB.id } });
      fireEvent.click(screen.getByRole("button", { name: "加入既有素材" }));
      await waitFor(() => expect(api.setIntroSegments).toHaveBeenCalledTimes(1));
      const [sent] = api.setIntroSegments.mock.calls[0] as unknown as [IntroSuggestion[]];
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ assetId: videoB.id, inMs: 0, outMs: 5_000, origin: "MANUAL" });
      expect(await screen.findByText("已把「b.mp4」加入片頭；來源檔保持唯讀。")).toBeInTheDocument();
      expect(onProjectUpdated).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("button", { name: /預覽片頭第 1 段 b\.mp4/, pressed: true })).toBeInTheDocument();
    });

    it("rejects an add that would exceed the target duration without writing", async () => {
      const project = { ...makeProject([segment("s1", videoA)]), introTargetDurationMs: 6_000 } as ProjectManifest;
      const { api } = setup(project);
      fireEvent.click(screen.getByRole("button", { name: "加入既有素材" }));
      expect(await screen.findByText("加入後會超過目前片頭最長時間；請先增加上限或縮短其他片段。")).toBeInTheDocument();
      expect(api.setIntroSegments).not.toHaveBeenCalled();
    });

    it("removes a segment through the API and shows the failure when removal is rejected", async () => {
      const removeIntroSegment = vi
        .fn()
        .mockRejectedValueOnce(new Error("移除失敗"))
        .mockImplementation(async () => makeProject([segment("s2", videoB)]));
      const { onProjectUpdated } = setup(makeProject([segment("s1", videoA), segment("s2", videoB)]), {
        removeIntroSegment,
      });
      fireEvent.click(screen.getByRole("button", { name: /從片頭移除 a\.mp4/ }));
      expect(await screen.findByText("移除失敗")).toBeInTheDocument();
      expect(onProjectUpdated).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: /從片頭移除 a\.mp4/ }));
      await waitFor(() => expect(onProjectUpdated).toHaveBeenCalledTimes(1));
      expect(removeIntroSegment).toHaveBeenLastCalledWith("s1");
      expect(removeIntroSegment).toHaveBeenCalledTimes(2);
    });

    it("shows a failed photo sound delay beside its slider", async () => {
      const photo = { id: "photo", kind: "IMAGE", fileName: "p.jpg", previewCacheKey: "key-p" } as SourceAsset;
      const insertionAudio = { sfxEnabled: true, sfxVolumePercent: 70 } as IntroSuggestion["insertionAudio"];
      setup(
        {
          ...makeProject([{ ...segment("s1", photo), insertionAudio }]),
          sources: [photo, videoA],
          photoSoundEffect: { displayName: "快門" },
        } as ProjectManifest,
        {
          getPhotoSoundState: vi.fn(async () => ({ kind: "DEFAULT", defaultAvailable: true })),
          setPhotoSoundDelay: vi.fn().mockRejectedValue(new Error("專案檔無法寫入")),
        },
      );
      fireEvent.click(screen.getByRole("button", { name: /展開|裁切|聲音|詳細/ }));
      const slider = await screen.findByRole("slider", { name: /拍照音效延後/ });
      fireEvent.change(slider, { target: { value: "0.5" } });
      fireEvent.pointerUp(slider);
      expect(await screen.findByText("專案檔無法寫入")).toBe(
        within(screen.getByRole("group", { name: "拍照音效檔" })).getByRole("alert"),
      );
    });

    it("reorders with the move menu and persists the new order", async () => {
      const { api } = setup(makeProject([segment("s1", videoA), segment("s2", videoB)]));
      fireEvent.click(screen.getByRole("button", { name: "片頭第 1 段更多設定" }));
      expect(screen.getByRole("menuitem", { name: "往前一個順位" })).toBeDisabled();
      fireEvent.click(screen.getByRole("menuitem", { name: "往後一個順位" }));
      await waitFor(() => expect(api.setIntroSegments).toHaveBeenCalledTimes(1));
      expect((api.setIntroSegments.mock.calls[0][0] as unknown as IntroSuggestion[]).map((item) => item.id)).toEqual([
        "s2",
        "s1",
      ]);
      expect(await screen.findByText("片頭順序已保存；對應字幕已依疊化秒數同步移動。")).toBeInTheDocument();
    });

    it("reorders by dragging a card onto another and saves once on drop", async () => {
      const { api } = setup(makeProject([segment("s1", videoA), segment("s2", videoB)]));
      const dataTransfer = { effectAllowed: "", dropEffect: "", setData: vi.fn() };
      const handle = screen.getByRole("button", { name: /選擇並拖曳片頭第 1 段 a\.mp4/ });
      const target = document.querySelector('[data-segment-id="s2"]') as HTMLElement;
      fireEvent.dragStart(handle, { dataTransfer });
      fireEvent.dragOver(target, { dataTransfer });
      expect(api.setIntroSegments).not.toHaveBeenCalled();
      fireEvent.drop(target, { dataTransfer });
      await waitFor(() => expect(api.setIntroSegments).toHaveBeenCalledTimes(1));
      expect((api.setIntroSegments.mock.calls[0][0] as unknown as IntroSuggestion[]).map((item) => item.id)).toEqual([
        "s2",
        "s1",
      ]);
      expect(await screen.findByText(/已用滑鼠調整片頭順序；目前為第 2 段/)).toBeInTheDocument();
    });

    it("keeps single-flight: a second move while the first is saving is ignored", async () => {
      let finish!: (value: ProjectManifest) => void;
      const initial = makeProject([segment("s1", videoA), segment("s2", videoB)]);
      const setIntroSegments = vi.fn(
        () =>
          new Promise<ProjectManifest>((resolve) => {
            finish = resolve;
          }),
      );
      setup(initial, { setIntroSegments });
      fireEvent.click(screen.getByRole("button", { name: "片頭第 1 段更多設定" }));
      fireEvent.click(screen.getByRole("menuitem", { name: "往後一個順位" }));
      expect(setIntroSegments).toHaveBeenCalledTimes(1);
      await act(async () => finish({ ...initial, introSegments: [segment("s2", videoB), segment("s1", videoA)] }));
    });
  });

  describe("analysis progress and cancel", () => {
    it("shows progress, cancels once and reports the cancellation", async () => {
      let rejectAnalysis: (reason: unknown) => void = () => undefined;
      const analyzeIntro = vi.fn(
        () =>
          new Promise<never>((_resolve, reject) => {
            rejectAnalysis = reject;
          }),
      );
      const { api, listeners } = setup(makeProject([]), { analyzeIntro });
      fireEvent.click(screen.getByRole("button", { name: "開始分析" }));
      expect(await screen.findByText("準備影片資訊與有效快取…")).toBeInTheDocument();
      expect(analyzeIntro).toHaveBeenCalledWith([videoA.id, videoB.id], 90_000, 15_000);
      expect(screen.getByText("0 / 2 支影片")).toBeInTheDocument();

      act(() => listeners.progress?.({ phase: "ANALYZING", processed: 1, total: 2, currentName: "a.mp4" }));
      expect(screen.getByText("正在抽樣 a.mp4…")).toBeInTheDocument();
      expect(screen.getByText("1 / 2 支影片")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "取消分析" }));
      expect(api.cancelIntroAnalysis).toHaveBeenCalledTimes(1);
      const cancelling = screen.getByRole("button", { name: "正在取消…" });
      expect(cancelling).toBeDisabled();
      await act(async () => rejectAnalysis(new Error("使用者取消")));
      expect(await screen.findByText("精彩片頭分析已取消。")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "正在取消…" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "開始分析" })).toBeEnabled();
    });

    it("drops a late analysis result after unmount and releases the progress listener", async () => {
      let resolveAnalysis!: (value: unknown) => void;
      const analyzeIntro = vi.fn(
        () =>
          new Promise((resolve) => {
            resolveAnalysis = resolve;
          }),
      );
      const { api, view, unsubscribeProgress, onProjectUpdated } = setup(makeProject([]), { analyzeIntro });
      fireEvent.click(screen.getByRole("button", { name: "開始分析" }));
      await screen.findByText("準備影片資訊與有效快取…");
      const updatesBefore = onProjectUpdated.mock.calls.length;
      view.unmount();
      expect(unsubscribeProgress).toHaveBeenCalledTimes(1);
      await act(async () =>
        resolveAnalysis({
          suggestions: [],
          generatedAt: "2026-01-01T00:00:00.000Z",
          analysisMode: "LOCAL_SIGNAL_ONLY",
        }),
      );
      expect(api.getProject).not.toHaveBeenCalled();
      expect(api.setIntroSegments).not.toHaveBeenCalled();
      expect(onProjectUpdated.mock.calls.length).toBe(updatesBefore);
    });
  });

  describe("preview errors", () => {
    it("shows a preview error and switches to the clip proxy fallback", async () => {
      const ensureMetadata = vi.fn().mockRejectedValueOnce(new Error("無法開啟原檔")).mockResolvedValue(videoA);
      const { api } = setup(makeProject([segment("s1", videoA, 1_000, 5_000)]), { ensureMetadata });
      expect(await screen.findByText("片段無法預覽")).toBeInTheDocument();
      expect(screen.getByText("無法開啟原檔")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "改用快速短代理" }));
      await waitFor(() => expect(api.ensureClipPreview).toHaveBeenCalledWith(videoA.id, 1_000, 5_000));
      await waitFor(() => expect(screen.queryByText("片段無法預覽")).not.toBeInTheDocument());
    });

    it("ignores AbortError from a superseded preview request", async () => {
      const abort = Object.assign(new Error("aborted"), { name: "AbortError" });
      const ensureMetadata = vi.fn().mockRejectedValue(abort);
      setup(makeProject([segment("s1", videoA)]), { ensureMetadata });
      await waitFor(() => expect(ensureMetadata).toHaveBeenCalled());
      await act(async () => {});
      expect(screen.queryByText("片段無法預覽")).not.toBeInTheDocument();
    });

    it("cancels the pending clip proxy when the selected segment changes before it resolves", async () => {
      let resolveClip!: (value: { url: string }) => void;
      const ensureClipPreview = vi.fn(
        () =>
          new Promise<{ url: string }>((resolve) => {
            resolveClip = resolve;
          }),
      );
      const ensureMetadata = vi.fn().mockRejectedValueOnce(new Error("無法開啟原檔")).mockResolvedValue(videoA);
      const { api } = setup(makeProject([segment("s1", videoA, 1_000, 5_000), segment("s2", videoB)]), {
        ensureMetadata,
        ensureClipPreview,
      });
      await screen.findByText("片段無法預覽");
      fireEvent.click(screen.getByRole("button", { name: "改用快速短代理" }));
      await waitFor(() => expect(ensureClipPreview).toHaveBeenCalledTimes(1));
      const list = screen.getAllByRole("toolbar")[1];
      fireEvent.click(within(list).getByRole("button", { name: /預覽片頭第 2 段 b\.mp4/ }));
      await waitFor(() => expect(api.cancelClipPreview).toHaveBeenCalledWith(videoA.id, 1_000, 5_000));
      await act(async () => resolveClip({ url: "preview://late" }));
    });
  });
});

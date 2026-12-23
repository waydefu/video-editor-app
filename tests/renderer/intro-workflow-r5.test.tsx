// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IntroStudio } from "../../src/renderer/components/IntroStudio";
import type { ProjectManifest, SourceAsset } from "../../src/shared/domain";

afterEach(cleanup);
const video = { id: "video", kind: "VIDEO", fileName: "video.mp4", mediaInfo: { durationMs: 10_000 } } as SourceAsset;
const project = {
  id: "intro-fixture",
  name: "intro-fixture",
  sources: [video],
  introSegments: [],
  timelineOrder: [video.id],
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
function setup(overrides: object = {}, initial = project) {
  const api = {
    onIntroAnalysisProgress: vi.fn(),
    clearIntroAnalysisProgressListeners: vi.fn(),
    onSubtitlePreviewProgress: vi.fn(() => vi.fn()),
    getUserPreferences: async () => ({ renderDefaults: { introPreviewIncludeBgm: false } }),
    setIntroTargetDuration: vi.fn(async () => project),
    setIntroSegmentMaxDuration: vi.fn(async () => project),
    setAiStoryContext: vi.fn(async () => project),
    chooseIntroFiles: vi.fn(async () => ({ cancelled: true })),
    analyzeIntro: vi.fn(),
    getPreviewOutputHistory: vi.fn(async () => ({ outputs: [] })),
    ...overrides,
  };
  Object.defineProperty(window, "sourceApp", { configurable: true, value: api });
  const view = render(<IntroStudio project={initial} videos={[video]} onClose={vi.fn()} onProjectUpdated={vi.fn()} />);
  return { api, view };
}
const setTarget = (value: string) =>
  fireEvent.change(screen.getByLabelText("片頭最長時間（分鐘:秒數）"), { target: { value } });
const setMax = (value: string) => fireEvent.change(screen.getByLabelText("片頭每段最高秒數"), { target: { value } });

describe("Intro multi-step settings workflow", () => {
  it("validates both durations before any project mutation", async () => {
    const { api } = setup();
    setTarget("2:00");
    setMax("23");
    fireEvent.click(screen.getByRole("button", { name: "套用上限並均衡" }));
    await act(async () => {});
    expect(api.setIntroTargetDuration).not.toHaveBeenCalled();
    expect(api.setIntroSegmentMaxDuration).not.toHaveBeenCalled();
    expect(screen.getByLabelText("片頭最長時間（分鐘:秒數）")).toHaveValue("2:00");
  });

  it("does not save AI direction or import files when analysis/import settings are invalid", async () => {
    const { api } = setup();
    setMax("23");
    fireEvent.click(screen.getByRole("button", { name: "開始分析" }));
    await act(async () => {});
    expect(api.setAiStoryContext).not.toHaveBeenCalled();
    expect(api.analyzeIntro).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /從其他資料夾選擇/ }));
    await act(async () => {});
    expect(api.chooseIntroFiles).not.toHaveBeenCalled();
  });

  it("keeps preparation single-flight and never writes another setting after the old workspace unmounts", async () => {
    let resolve!: (p: ProjectManifest) => void;
    const setAiStoryContext = vi.fn(
      () =>
        new Promise<ProjectManifest>((r) => {
          resolve = r;
        }),
    );
    const { api, view } = setup({ setAiStoryContext });
    const start = screen.getByRole("button", { name: "開始分析" });
    fireEvent.click(start);
    fireEvent.click(start);
    expect(setAiStoryContext).toHaveBeenCalledOnce();
    view.unmount();
    await act(async () => resolve(project));
    expect(api.setIntroTargetDuration).not.toHaveBeenCalled();
    expect(api.setIntroSegmentMaxDuration).not.toHaveBeenCalled();
    expect(api.analyzeIntro).not.toHaveBeenCalled();
  });

  it("keeps newer duration drafts when only the story direction is saved", async () => {
    setup();
    setTarget("2:00");
    setMax("12");
    fireEvent.click(screen.getByRole("button", { name: "保存文字與基底設定" }));
    await act(async () => {});
    expect(screen.getByLabelText("片頭最長時間（分鐘:秒數）")).toHaveValue("2:00");
    expect(screen.getByLabelText("片頭每段最高秒數")).toHaveValue(12);
  });
  it("blocks color and segment mutations while imported metadata is still pending", async () => {
    const initial = {
      ...project,
      introSegments: [
        {
          id: "existing",
          assetId: video.id,
          fileName: video.fileName,
          inMs: 0,
          outMs: 3000,
          score: 0,
          reasons: [],
          origin: "MANUAL",
          analysisMode: "LOCAL_SIGNAL_ONLY",
        },
      ],
    } as ProjectManifest;
    const newAsset = { ...video, id: "new" };
    let finish!: (asset: SourceAsset) => void;
    const ensureMetadata = vi.fn((id: string) =>
      id === "new"
        ? new Promise<SourceAsset>((r) => {
            finish = r;
          })
        : Promise.resolve(video),
    );
    const removeIntroSegment = vi.fn();
    const setProjectColorSettings = vi.fn();
    const setIntroSegments = vi.fn(async () => initial);
    const { view } = setup(
      {
        ensureMetadata,
        removeIntroSegment,
        setProjectColorSettings,
        setIntroSegments,
        chooseIntroFiles: vi.fn(async () => ({
          cancelled: false,
          project: initial,
          addedAssetIds: [newAsset.id],
          errors: [],
        })),
      },
      initial,
    );
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /從其他資料夾選擇/ })));
    const remove = screen.getByRole("button", { name: /從片頭移除/ });
    expect(remove).toBeDisabled();
    fireEvent.click(remove);
    expect(removeIntroSegment).not.toHaveBeenCalled();
    expect(
      screen
        .getByText(/沿用相同色彩/)
        .closest("label")
        ?.querySelector("input"),
    ).toBeDisabled();
    view.unmount();
    await act(async () => finish(newAsset));
    expect(setIntroSegments).not.toHaveBeenCalled();
  });

  it("adds picked files that are already in the project and says beside the button what was left out", async () => {
    const short = { ...video, id: "short", fileName: "short.mp4", mediaInfo: { durationMs: 1_000 } } as SourceAsset;
    const updated = { ...project, sources: [video, short] } as ProjectManifest;
    const setIntroSegments = vi.fn(async (introSegments) => ({ ...updated, introSegments }));
    setup({
      setIntroSegments,
      ensureMetadata: vi.fn(async (id: string) => updated.sources.find((asset) => asset.id === id)),
      chooseIntroFiles: vi.fn(async () => ({
        cancelled: false,
        project: updated,
        errors: [],
        addedAssetIds: [short.id],
        selectedAssetIds: [short.id, video.id],
      })),
    });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /從其他資料夾選擇/ })));
    // The file that cannot be used does not stop the ones after it.
    expect(setIntroSegments).toHaveBeenCalledWith([expect.objectContaining({ assetId: video.id })]);
    const result = within(screen.getByRole("region", { name: "手動加入片頭素材" })).getByRole("status");
    expect(result).toHaveTextContent("已加入 1 個片段");
    expect(result).toHaveTextContent("short.mp4：「short.mp4」可用範圍少於 3 秒，不能加入片頭。");
  });

  it("changes nothing when no picked file can be used", async () => {
    const setIntroSegments = vi.fn();
    setup({
      setIntroSegments,
      chooseIntroFiles: vi.fn(async () => ({ cancelled: false, project, errors: [], addedAssetIds: [] })),
    });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /從其他資料夾選擇/ })));
    expect(setIntroSegments).not.toHaveBeenCalled();
    expect(within(screen.getByRole("region", { name: "手動加入片頭素材" })).getByRole("alert")).toHaveTextContent(
      "沒有加入片段。",
    );
  });
});

// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ShortsStudio } from "../../src/renderer/components/ShortsStudio";
import type { ConcatRenderEstimate, ProjectManifest, ShortsFraming } from "../../src/shared/domain";

afterEach(cleanup);

const CLIP = { id: "clip", assetId: "a", fileName: "clip.mp4", inMs: 1_000, outMs: 11_000 };
const VIDEO = {
  id: "a",
  fileName: "clip.mp4",
  kind: "VIDEO",
  metadataState: "READY",
  mediaInfo: { displayWidth: 1920, displayHeight: 1080 },
};
const PHOTO = { id: "p", fileName: "photo.jpg", kind: "IMAGE", metadataState: "READY" };

const project = (patch: object = {}) =>
  ({
    id: "fixture",
    sources: [VIDEO, PHOTO],
    bgmTracks: [],
    introSegments: [CLIP],
    ...patch,
  }) as unknown as ProjectManifest;

const mode = {
  estimatedTemporaryBytes: 1,
  estimatedPeakRamBytes: 1,
  estimatedRenderTimeMs: 1,
  warnings: [],
  warningLevel: "SAFE",
};
const estimate = (patch: object = {}) =>
  ({
    canRender: true,
    estimatedOutputBytes: 1,
    estimatedRenderTimeMs: 1,
    currentFreeBytes: 1,
    estimatedFreeAfterBytes: 1,
    modeEstimates: { lowMemory: mode, normal: mode },
    ...patch,
  }) as unknown as ConcatRenderEstimate;

let tokens = 0;
const install = (patch: object = {}) => {
  const api = {
    prepareConcatOutput: vi.fn(async () => ({ token: `tok-${(tokens += 1)}`, displayPath: "o.mp4" })),
    getUserPreferences: async () => ({ renderDefaults: {} }),
    estimateConcatRender: vi.fn(async () => estimate()),
    startConcatRender: vi.fn(async (_request: unknown) => ({ jobId: "j", outputPath: "o.mp4", sizeBytes: 1 })),
    setShortsFraming: vi.fn(async (shortsFraming: ShortsFraming) => project({ shortsFraming })),
    ensureIntroThumbnail: vi.fn(async (assetId: string) => ({ url: `still://${assetId}`, cacheStatus: "HIT" })),
    ensurePreview: vi.fn(async (assetId: string) => ({ url: `photo://${assetId}` })),
    ...patch,
  };
  Object.defineProperty(window, "sourceApp", { configurable: true, value: api });
  return api;
};
const open = (manifest = project()) => {
  const onProjectUpdated = vi.fn();
  render(<ShortsStudio project={manifest} onClose={vi.fn()} onProjectUpdated={onProjectUpdated} />);
  return onProjectUpdated;
};
const produce = () => screen.getByRole("button", { name: /輸出 Shorts/ });
const reason = () => screen.findByText(/^無法輸出：/);

describe("why Shorts cannot be produced", () => {
  it.each([
    ["no clips", project({ introSegments: [] }), {}, /先到片頭頁確認片段/],
    [
      "an unreadable source",
      project({ sources: [{ ...VIDEO, metadataState: "FAILED", metadataError: "檔案已移動" }] }),
      {},
      /「clip\.mp4」無法讀取：檔案已移動/,
    ],
    [
      "a photo shown too long",
      project({ introSegments: [{ ...CLIP, assetId: "p", inMs: 0, outMs: 9_000 }] }),
      {},
      /照片「photo\.jpg」目前 9\.0 秒，須為 3～7 秒/,
    ],
    [
      "a clip too short for the transition",
      project({ introSegments: [CLIP, { ...CLIP, id: "short", outMs: 1_300 }] }),
      {},
      /第 2 個片段「clip\.mp4」只有 0\.3 秒/,
    ],
    [
      "a full disk",
      project(),
      { estimateConcatRender: async () => estimate({ canRender: false, warning: "磁碟空間不足" }) },
      /磁碟空間不足/,
    ],
  ])("says so beside the button for %s", async (_name, manifest, api, text) => {
    install(api);
    open(manifest);
    expect(await reason()).toHaveTextContent(text);
    expect(produce()).toBeDisabled();
  });

  it("offers another try when no output location was given", async () => {
    install({
      prepareConcatOutput: vi
        .fn()
        .mockRejectedValueOnce(new Error("輸出資料夾不存在"))
        .mockResolvedValue({ token: "tok", displayPath: "o.mp4" }),
    });
    open();
    expect(await reason()).toHaveTextContent("無法取得輸出位置：輸出資料夾不存在");
    fireEvent.click(screen.getByRole("button", { name: "重試" }));
    await waitFor(() => expect(produce()).toBeEnabled());
    expect(screen.queryByText(/^無法輸出：/)).toBeNull();
  });

  it("offers the CPU when Intel QSV does not work, and uses it", async () => {
    const encoders = [
      { videoCodec: "H265_QSV", available: false, failureReason: "找不到裝置" },
      { videoCodec: "H265", available: true },
    ];
    const api = install({ estimateConcatRender: vi.fn(async () => estimate({ hardwareCapabilities: { encoders } })) });
    open();
    expect(await reason()).toHaveTextContent("找不到裝置");
    fireEvent.click(screen.getByRole("button", { name: "改用 H.265 CPU（較慢）" }));
    await waitFor(() => expect(produce()).toBeEnabled());
    fireEvent.click(produce());
    await waitFor(() =>
      expect(api.startConcatRender).toHaveBeenCalledWith(expect.objectContaining({ videoCodec: "H265" })),
    );
    expect(api.estimateConcatRender).toHaveBeenLastCalledWith(expect.objectContaining({ videoCodec: "H265" }));
  });

  it.each([
    [
      "a busy Intel GPU",
      { hardwareCapabilities: { encoders: [{ videoCodec: "H265_QSV", available: false, failureReason: "延後測試" }] } },
      /延後測試/,
    ],
    ["a full disk", { canRender: false, warning: "磁碟空間不足" }, /磁碟空間不足/],
  ])("can check again after %s", async (_name, blocked, text) => {
    install({
      estimateConcatRender: vi.fn().mockResolvedValueOnce(estimate(blocked)).mockResolvedValue(estimate()),
    });
    open();
    expect(await reason()).toHaveTextContent(text);
    fireEvent.click(screen.getByRole("button", { name: "重試" }));
    await waitFor(() => expect(produce()).toBeEnabled());
    expect(screen.queryByText(/^無法輸出：/)).toBeNull();
  });

  it("does not limit the length", async () => {
    install();
    open(project({ introSegments: [{ ...CLIP, outMs: 301_000 }] }));
    await waitFor(() => expect(produce()).toBeEnabled());
    expect(screen.getByText(/不限長度/)).toHaveTextContent("超過 3 分鐘");
  });

  it("keeps the reason of a failed render after the resources are checked again", async () => {
    const api = install({
      startConcatRender: vi.fn().mockRejectedValueOnce(new Error("來源檔案已變更")).mockResolvedValue({ jobId: "j" }),
    });
    open();
    await waitFor(() => expect(produce()).toBeEnabled());
    fireEvent.click(produce());
    expect(await screen.findByRole("alert")).toHaveTextContent("來源檔案已變更");
    // Opening, the check before the start, and the new output location afterwards.
    await waitFor(() => expect(api.estimateConcatRender.mock.calls.length).toBeGreaterThanOrEqual(3));
    await waitFor(() => expect(produce()).toBeEnabled());
    expect(screen.getByRole("alert")).toHaveTextContent("來源檔案已變更");
    fireEvent.click(produce());
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});

describe("Shorts 9:16 frame", () => {
  const CROP: ShortsFraming = { mode: "CROP", centerXPercent: 50, centerYPercent: 50, sizePercent: 50 };
  const frame = () => screen.findByRole("group", { name: /9:16 裁切框/ });

  it("saves a chosen frame on the project and sends it with the render", async () => {
    const api = install();
    const onProjectUpdated = open();
    expect(await screen.findByAltText("clip.mp4 預覽")).toHaveAttribute("src", "still://a");
    expect(api.ensureIntroThumbnail).toHaveBeenCalledWith("a", 1_000, 11_000);
    fireEvent.click(screen.getByRole("button", { name: "裁切成 9:16 滿版" }));
    const expected = { ...CROP, sizePercent: 100 };
    await waitFor(() =>
      expect(onProjectUpdated).toHaveBeenCalledWith(expect.objectContaining({ shortsFraming: expected })),
    );
    await waitFor(() => expect(produce()).toBeEnabled());
    fireEvent.click(produce());
    await waitFor(() =>
      expect(api.startConcatRender).toHaveBeenCalledWith(expect.objectContaining({ shortsFraming: expected })),
    );
  });

  it("saves a drag or a held key once, when it ends", async () => {
    const api = install();
    open(project({ shortsFraming: CROP }));
    const box = await frame();
    const stage = box.parentElement!;
    stage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 960, height: 540 }) as DOMRect;
    fireEvent.pointerDown(box, { clientX: 480, clientY: 270 });
    for (const clientX of [500, 540, 576]) fireEvent.pointerMove(stage, { clientX, clientY: 270 });
    expect(api.setShortsFraming).not.toHaveBeenCalled();
    fireEvent.pointerUp(stage);
    expect(api.setShortsFraming.mock.calls).toEqual([[{ ...CROP, centerXPercent: 60 }]]);

    fireEvent.pointerDown(box, { clientX: 480, clientY: 270 });
    fireEvent.pointerUp(stage);
    expect(api.setShortsFraming).toHaveBeenCalledTimes(1);

    for (const key of ["ArrowLeft", "ArrowLeft", "+"]) fireEvent.keyDown(box, { key });
    fireEvent.keyUp(box, { key: "+" });
    expect(api.setShortsFraming.mock.calls.slice(1)).toEqual([[{ ...CROP, centerXPercent: 58, sizePercent: 52 }]]);
    await act(async () => {});
  });

  it("keeps a position that this clip cannot show for the clips that can", async () => {
    const api = install();
    const upright = { ...VIDEO, mediaInfo: { displayWidth: 1080, displayHeight: 1920 } };
    const saved = { ...CROP, centerXPercent: 70, sizePercent: 100 };
    open(project({ sources: [upright], shortsFraming: saved }));
    const box = await frame();
    // The frame fills this upright clip, so nothing on screen moves.
    fireEvent.keyDown(box, { key: "ArrowLeft" });
    fireEvent.keyUp(box, { key: "ArrowLeft" });
    expect(api.setShortsFraming).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: "-" });
    fireEvent.keyUp(box, { key: "-" });
    expect(api.setShortsFraming.mock.calls).toEqual([[{ ...saved, sizePercent: 98 }]]);
    await act(async () => {});
  });

  it("previews any clip, a photo included, and tells when the frame could not be saved", async () => {
    const api = install({ setShortsFraming: vi.fn().mockRejectedValue(new Error("專案檔無法寫入")) });
    open(
      project({
        introSegments: [CLIP, { ...CLIP, id: "still", assetId: "p", fileName: "photo.jpg", inMs: 0, outMs: 5_000 }],
      }),
    );
    const row = screen.getByText("photo.jpg").closest("article")!;
    const scrollIntoView = vi.fn();
    screen.getByRole("region", { name: "Shorts 9:16 畫面範圍" }).parentElement!.scrollIntoView = scrollIntoView;
    fireEvent.click(within(row).getByRole("button", { name: "預覽這段" }));
    expect(scrollIntoView).toHaveBeenCalled();
    expect(await screen.findByAltText("photo.jpg 預覽")).toHaveAttribute("src", "photo://p");
    expect(api.ensurePreview).toHaveBeenCalledWith("p", "IMAGE_PREVIEW");
    fireEvent.click(screen.getByRole("button", { name: "裁切成 9:16 滿版" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("專案檔無法寫入");
  });
});

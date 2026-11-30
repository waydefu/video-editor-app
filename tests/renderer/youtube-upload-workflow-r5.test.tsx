// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { YoutubeUploadModal } from "../../src/renderer/components/YoutubeUploadModal";
import type { AiPublishAssets } from "../../src/shared/domain";

afterEach(cleanup);
const assets = {
  titles: [{ id: "title", text: "AI title" }],
  selectedTitleId: "title",
  description: "AI description",
  englishSummary: "",
  hashtags: [],
  chapters: [],
  thumbnails: [],
} as unknown as AiPublishAssets;
function setup(
  overrides: object = {},
  automaticUpload = false,
  publishAssets?: AiPublishAssets,
  loadCurrentPublishAssets = true,
) {
  const api = {
    getYoutubeSettings: vi.fn(async () => ({ connected: true, targetChannelName: "channel", channelTitle: "channel" })),
    getUserPreferences: vi.fn(async () => ({ youtubeUploadDefaults: { privacyStatus: "unlisted" } })),
    getAiPublishAssets: vi.fn(async () => null),
    updateUserPreferences: vi.fn(async () => undefined),
    onYoutubeUploadProgress: vi.fn(),
    clearYoutubeUploadProgressListeners: vi.fn(),
    uploadYoutubeVideo: vi.fn(),
    authorizeYoutubeThumbnailCandidate: vi.fn(async () => ({ uploadToken: "thumb-token" })),
    ...overrides,
  };
  Object.defineProperty(window, "sourceApp", { configurable: true, value: api });
  render(
    <YoutubeUploadModal
      automaticUpload={automaticUpload}
      loadCurrentPublishAssets={loadCurrentPublishAssets}
      publishAssets={publishAssets}
      renderResult={{
        jobId: "job",
        purpose: "CONCAT",
        outputPath: "C:/output/video.mp4",
        sizeBytes: 1000,
        durationMs: 60000,
      }}
      onOpenSettings={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  return api;
}

describe("YouTube upload metadata validation and review", () => {
  it("does not silently truncate UTF-8 text and blocks invalid descriptions and titles before review", async () => {
    const api = setup();
    const title = await screen.findByLabelText(/影片標題/);
    const description = screen.getByLabelText(/說明/);
    fireEvent.click(screen.getByRole("radio", { name: "不是兒童內容" }));
    const text = "中".repeat(1667);
    fireEvent.change(description, { target: { value: text } });
    expect(description).toHaveValue(text);
    expect(screen.getByText(/5001\/5000.*位元組/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "檢查上傳內容" })).toBeDisabled();
    fireEvent.change(description, { target: { value: "合法說明" } });
    fireEvent.change(title, { target: { value: "trim <title>" } });
    expect(screen.getByRole("button", { name: "檢查上傳內容" })).toBeDisabled();
    fireEvent.change(title, { target: { value: "合法標題" } });
    expect(screen.getByRole("button", { name: "檢查上傳內容" })).toBeEnabled();
    expect(api.uploadYoutubeVideo).not.toHaveBeenCalled();
  });

  it("uses late AI assets only for pristine fields, preserving an edit made while loading", async () => {
    let resolve!: (a: AiPublishAssets) => void;
    setup({
      getAiPublishAssets: vi.fn(
        () =>
          new Promise<AiPublishAssets>((r) => {
            resolve = r;
          }),
      ),
    });
    const title = await screen.findByLabelText(/影片標題/);
    fireEvent.change(title, { target: { value: "My own title" } });
    await act(async () => resolve(assets));
    expect(title).toHaveValue("My own title");
    expect(screen.getByLabelText(/說明/)).toHaveValue("AI description");
  });

  it("falls back to explicit confirmation after an invalid automatic attempt, rather than uploading on edit", async () => {
    const invalid = { ...assets, titles: [{ id: "title", text: "invalid <title>" }] } as AiPublishAssets;
    const api = setup({}, true, invalid);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/停止/));
    expect(api.uploadYoutubeVideo).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "返回修改" }));
    const title = await screen.findByLabelText(/影片標題/);
    fireEvent.change(title, { target: { value: "corrected" } });
    await act(async () => {});
    expect(api.uploadYoutubeVideo).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "檢查上傳內容" })).toBeEnabled();
  });
  it("does not automatically upload when privacy defaults fail to load", async () => {
    const api = setup({ getUserPreferences: vi.fn().mockRejectedValue(new Error("preferences corrupt")) }, true);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/停止/));
    expect(api.uploadYoutubeVideo).not.toHaveBeenCalled();
    expect(screen.getByRole("checkbox", { name: /我已播放檢查影片/ })).not.toBeChecked();
  });
  it("does not retrieve current-project publishing assets for a historical output", async () => {
    const api = setup({}, false, undefined, false);
    await screen.findByLabelText(/影片標題/);
    expect(api.getAiPublishAssets).not.toHaveBeenCalled();
  });
  it("does not report a successful thumbnail retry when the API is unavailable", async () => {
    const withThumb = {
      ...assets,
      selectedThumbnailId: "thumb",
      thumbnails: [{ id: "thumb", outputPath: "C:/thumb.jpg" }],
    } as AiPublishAssets;
    setup(
      {
        uploadYoutubeVideo: vi.fn(async () => ({
          videoId: "v",
          videoUrl: "https://youtu.be/v",
          requestedPrivacyStatus: "unlisted",
          thumbnailStatus: "FAILED",
          thumbnailError: "failed",
        })),
      },
      true,
      withThumb,
    );
    fireEvent.click(await screen.findByRole("button", { name: "重試縮圖" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/不支援/));
    expect(screen.getByRole("button", { name: "重試縮圖" })).toBeEnabled();
    expect(screen.queryByText("影片與選定縮圖都已送出。")).not.toBeInTheDocument();
  });
});

describe("YouTube upload thumbnail authorization and listener cleanup", () => {
  it("unsubscribes only its own progress listener on unmount", async () => {
    const off = vi.fn();
    const api = setup({ onYoutubeUploadProgress: vi.fn(() => off) });
    await screen.findByLabelText(/影片標題/);
    expect(off).not.toHaveBeenCalled();
    cleanup();
    expect(off).toHaveBeenCalledTimes(1);
    expect(api.clearYoutubeUploadProgressListeners).not.toHaveBeenCalled();
  });

  it("asks the main process to authorize the selected candidate by id", async () => {
    const withThumb = {
      ...assets,
      selectedThumbnailId: "thumb",
      thumbnails: [{ id: "thumb", outputPath: "C:/thumb.jpg" }],
    } as AiPublishAssets;
    const api = setup({}, false, withThumb);
    await screen.findByLabelText(/影片標題/);
    await waitFor(() => expect(api.authorizeYoutubeThumbnailCandidate).toHaveBeenCalledWith("thumb"));
  });

  it("sends no thumbnail token when the main process refuses to authorize the file", async () => {
    const withThumb = {
      ...assets,
      selectedThumbnailId: "thumb",
      thumbnails: [{ id: "thumb", outputPath: "C:/thumb.jpg" }],
    } as AiPublishAssets;
    const api = setup(
      {
        authorizeYoutubeThumbnailCandidate: vi.fn(async () => null),
        uploadYoutubeVideo: vi.fn(async () => ({ videoId: "v", videoUrl: "u", requestedPrivacyStatus: "unlisted" })),
      },
      true,
      withThumb,
    );
    await waitFor(() => expect(api.uploadYoutubeVideo).toHaveBeenCalled());
    const request = (api.uploadYoutubeVideo.mock.calls as unknown[][])[0]![0] as Record<string, unknown>;
    expect(request).not.toHaveProperty("thumbnailToken");
    expect(request).not.toHaveProperty("thumbnailPath");
  });
});

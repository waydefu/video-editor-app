// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PhotoSoundMissingNotice, PhotoSoundPicker } from "../../src/renderer/components/PhotoSoundPicker";
import { PreviewStage } from "../../src/renderer/components/intro-studio/PreviewStage";
import type { InsertionAudioPlan, PhotoSoundState } from "../../src/shared/domain";

afterEach(cleanup);

const original: PhotoSoundState = { kind: "DEFAULT", choiceLost: false, defaultAvailable: true };
const chosen: PhotoSoundState = { ...original, kind: "CHOSEN", name: "pop.wav", durationMs: 400 };
const none: PhotoSoundState = { ...original, kind: "NONE", defaultAvailable: false };

/** An app that remembers the sound the way the main process does. */
function mockApp(state: PhotoSoundState, next: PhotoSoundState | null = chosen) {
  const change = (value: PhotoSoundState | null) => async () => {
    if (value) state = value;
    return value;
  };
  const api = {
    getPhotoSoundState: vi.fn(async () => state),
    choosePhotoSound: vi.fn(change(next)),
    useDefaultPhotoSound: vi.fn(change(original)),
  };
  Object.defineProperty(window, "sourceApp", { configurable: true, value: api });
  return api;
}
const address = () => screen.getByLabelText("試聽拍照音效").getAttribute("src");

it("chooses another sound, plays it from a new address and goes back to the original", async () => {
  mockApp(original);
  render(<PhotoSoundPicker />);
  expect(await screen.findByText(/原本的相機快門聲/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "改回原本的快門聲" })).not.toBeInTheDocument();
  const before = address();
  fireEvent.click(screen.getByRole("button", { name: "選擇音效檔…" }));
  expect(await screen.findByText(/pop\.wav/)).toBeInTheDocument();
  expect(address()).not.toBe(before);
  fireEvent.click(screen.getByRole("button", { name: "改回原本的快門聲" }));
  expect(await screen.findByText(/原本的相機快門聲/)).toBeInTheDocument();
});

it("changes nothing when the dialog is cancelled and shows why a file was refused", async () => {
  const api = mockApp(original, null);
  render(<PhotoSoundPicker />);
  await screen.findByText(/原本的相機快門聲/);
  const before = address();
  fireEvent.click(screen.getByRole("button", { name: "選擇音效檔…" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "選擇音效檔…" })).toBeEnabled());
  expect(address()).toBe(before);
  api.choosePhotoSound.mockRejectedValueOnce(new Error("這個檔案無法當成音效使用"));
  fireEvent.click(screen.getByRole("button", { name: "選擇音效檔…" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("這個檔案無法當成音效使用");
});

it("says when the original is not there to go back to, and when a sound is long", async () => {
  mockApp({ ...chosen, defaultAvailable: false, durationMs: 95_000 });
  render(<PhotoSoundPicker />);
  expect(await screen.findByRole("button", { name: "改回原本的快門聲" })).toBeDisabled();
  expect(screen.getByText(/這個音效長 95 秒/)).toBeInTheDocument();
});

it("warns before an export only while its photos would be silent", async () => {
  const withPhoto = { sfxEvents: [{ source: "PACKAGED_SHUTTER" }] } as unknown as InsertionAudioPlan;
  mockApp(none);
  const { rerender } = render(<PhotoSoundMissingNotice plan={() => withPhoto} />);
  expect(await screen.findByRole("alert")).toHaveTextContent("這次輸出的照片不會有拍照聲");
  rerender(<PhotoSoundMissingNotice plan={() => ({ sfxEvents: [] })} />);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  rerender(<PhotoSoundMissingNotice plan={() => withPhoto} />);
  fireEvent.click(screen.getByRole("button", { name: "選擇音效檔…" }));
  await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
});

it("says before an export that the chosen sound is gone and the original will be used", async () => {
  const withPhoto = { sfxEvents: [{ source: "PACKAGED_SHUTTER" }] } as unknown as InsertionAudioPlan;
  mockApp({ ...original, choiceLost: true });
  render(<PhotoSoundMissingNotice plan={() => withPhoto} />);
  expect(await screen.findByRole("alert")).toHaveTextContent("改用原本的相機快門聲");
});

it("does not give the previous video's address to a photo, nor the photo's to a video", () => {
  mockApp(original);
  const stage = (kind: "IMAGE" | "VIDEO", url: string, mode: string) => (
    <PreviewStage
      {...({
        selected: { id: "s", fileName: "f", inMs: 0, outMs: 3_000 },
        selectedAsset: { id: "a", kind },
        selectedDisplayWidth: 16,
        selectedDisplayHeight: 9,
        activeColorPreset: { cssFilter: "none" },
        preview: { url, mode },
      } as unknown as Parameters<typeof PreviewStage>[0])}
    />
  );
  const { container, rerender } = render(stage("IMAGE", "source-media://asset/video", "ORIGINAL"));
  expect(container.querySelector("img")).toBeNull();
  rerender(stage("IMAGE", "preview-media://image_preview/a", "IMAGE"));
  expect(container.querySelector("img")).toHaveAttribute("src", "preview-media://image_preview/a");
  rerender(stage("VIDEO", "preview-media://image_preview/a", "IMAGE"));
  expect(container.querySelector("video")).toBeNull();
});

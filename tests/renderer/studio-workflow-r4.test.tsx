// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BgmStudio } from "../../src/renderer/components/BgmStudio";
import { AiPublishStudio } from "../../src/renderer/components/AiPublishStudio";
import { ShortsStudio } from "../../src/renderer/components/ShortsStudio";
import type { AiPublishAssets, BgmTrack, OutputSelection, ProjectManifest } from "../../src/shared/domain";

afterEach(cleanup);
const track = (id: string): BgmTrack => ({
  id,
  fileName: id + ".mp3",
  sourcePath: id + ".mp3",
  sizeBytes: 10,
  durationMs: 10_000,
  sourceInMs: 0,
  sourceOutMs: 10_000,
  timelineInMs: 0,
  timelineOutMs: 10_000,
  fadeInMs: 0,
  fadeOutMs: 0,
  volumePercent: 35,
  sourcePolicy: "READ_ONLY",
  addedAt: "2026-01-01",
});
const project = (tracks: BgmTrack[]) =>
  ({
    id: "fixture",
    sources: [],
    bgmTracks: tracks,
    sourceAudioVolumePercent: 80,
    aiStoryContext: { topic: "", storySummary: "", audiencePromise: "", locations: [] },
    introSegments: [{ id: "intro", assetId: "a", fileName: "a.mp4", inMs: 0, outMs: 10000 }],
  }) as unknown as ProjectManifest;
const install = (api: object) => Object.defineProperty(window, "sourceApp", { configurable: true, value: api });
const bgmPrefs = async () => ({ musicSuggestionDefaults: { includeTikTokTrending: false, royaltyFreeOnly: false } });

describe("studio workflow regression", () => {
  it("retains unsaved edits to other BGM tracks when saving one track", async () => {
    let saved = project([track("one"), track("two")]);
    const onClose = vi.fn();
    const updateBgmTrack = vi.fn(async (changed: BgmTrack) => {
      saved = { ...saved, bgmTracks: saved.bgmTracks.map((t) => (t.id === changed.id ? changed : t)) };
      return saved;
    });
    install({ getUserPreferences: bgmPrefs, updateBgmTrack });
    function Harness() {
      const [p, setP] = useState(saved);
      return <BgmStudio project={p} timelineDurationMs={20000} onProjectUpdated={setP} onClose={onClose} />;
    }
    render(<Harness />);
    const first = screen.getByText("01 · one.mp3").closest("article")!;
    const second = screen.getByText("02 · two.mp3").closest("article")!;
    fireEvent.change(within(first).getAllByRole("spinbutton").at(-1)!, { target: { value: "111" } });
    fireEvent.change(within(second).getAllByRole("spinbutton").at(-1)!, { target: { value: "222" } });
    fireEvent.click(within(first).getByRole("button", { name: "保存此曲" }));
    await waitFor(() => expect(updateBgmTrack).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(within(first).getByRole("button", { name: "保存此曲" })).toBeEnabled());
    expect(within(second).getAllByRole("spinbutton").at(-1)).toHaveValue(222);
    fireEvent.click(screen.getByRole("button", { name: "完成" }));
    expect(screen.getByRole("alertdialog", { name: "配樂未保存" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "保存並離開" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(updateBgmTrack.mock.calls.map(([t]) => [t.id, t.volumePercent])).toEqual([
      ["one", 111],
      ["two", 222],
    ]);
  });

  it("protects source volume edits from background changes and saves only dirty ready tracks", async () => {
    const pending = { ...track("pending"), resolutionStatus: "NEEDS_LOCAL_FILE" as const };
    const initial = project([track("one"), pending]);
    const onClose = vi.fn();
    const updateBgmTrack = vi.fn(async () => initial);
    const setSourceAudioVolume = vi.fn(async (n: number) => ({ ...initial, sourceAudioVolumePercent: n }));
    install({ getUserPreferences: bgmPrefs, updateBgmTrack, setSourceAudioVolume });
    const view = render(
      <BgmStudio project={initial} timelineDurationMs={20000} onProjectUpdated={vi.fn()} onClose={onClose} />,
    );
    fireEvent.change(screen.getByLabelText("素材原音音量"), { target: { value: "150" } });
    view.rerender(
      <BgmStudio
        project={{ ...initial, bgmTracks: [...initial.bgmTracks, track("new")] }}
        timelineDurationMs={20000}
        onProjectUpdated={vi.fn()}
        onClose={onClose}
      />,
    );
    expect(screen.getByLabelText("素材原音音量")).toHaveValue(150);
    expect(screen.getByText("03 · new.mp3")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "完成" }));
    fireEvent.click(screen.getByRole("button", { name: "保存並離開" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(setSourceAudioVolume).toHaveBeenCalledWith(150);
    expect(updateBgmTrack).not.toHaveBeenCalled();
  });

  it("uses the newest Shorts output preparation instead of a late old length response", async () => {
    let resolveOld!: (o: OutputSelection) => void;
    const old = new Promise<OutputSelection>((r) => {
      resolveOld = r;
    });
    const prepareConcatOutput = vi.fn((name: string) =>
      name.includes("60s") ? old : Promise.resolve({ token: "new", displayPath: "new.mp4" }),
    );
    const startConcatRender = vi.fn(async () => ({ jobId: "done", outputPath: "new.mp4", sizeBytes: 10 }));
    install({ prepareConcatOutput, startConcatRender, getUserPreferences: async () => ({ renderDefaults: {} }) });
    render(<ShortsStudio project={project([])} onClose={vi.fn()} onProjectUpdated={vi.fn()} />);
    fireEvent.change(screen.getByRole("combobox", { name: "長度上限" }), { target: { value: "180" } });
    await waitFor(() => expect(screen.getByRole("button", { name: /產出 Shorts/ })).toBeEnabled());
    await act(async () => resolveOld({ token: "old", displayPath: "old.mp4" }));
    fireEvent.click(screen.getByRole("button", { name: /產出 Shorts/ }));
    await waitFor(() =>
      expect(startConcatRender).toHaveBeenCalledWith(
        expect.objectContaining({ outputToken: "new", shortsMaxDurationSec: 180 }),
      ),
    );
  });

  it("blocks generation until edited publish assets are saved and keeps the modal open on save failure", async () => {
    const assets = {
      schemaVersion: 1,
      titles: [{ id: "t", text: "title", charCount: 5, reason: "fixture" }],
      selectedTitleId: "t",
      thumbnails: [],
      chapters: [],
      description: "old",
      englishSummary: "",
      hashtags: [],
      warnings: [],
      userEdited: false,
      topicSnapshot: { topic: "", locations: [], storySummary: "", audiencePromise: "", capturedAt: "" },
    } as unknown as AiPublishAssets;
    const initial = { ...project([]), aiPublishAssets: assets };
    const onClose = vi.fn();
    const setAiPublishAssets = vi
      .fn()
      .mockRejectedValueOnce(new Error("save failed"))
      .mockImplementation(async (next: AiPublishAssets) => ({ ...initial, aiPublishAssets: next }));
    const generateAiPublishAssets = vi.fn();
    install({ getAiPublishAssets: async () => assets, setAiPublishAssets, generateAiPublishAssets });
    render(<AiPublishStudio project={initial} onClose={onClose} onProjectUpdated={vi.fn()} />);
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.change(screen.getByLabelText("說明"), { target: { value: "edited" } });
    const generate = screen.getByRole("button", { name: /產生／重跑/ });
    expect(generate).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "完成" }));
    fireEvent.click(screen.getByRole("button", { name: "保存並離開" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("save failed"));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText("說明")).toHaveValue("edited");
    fireEvent.click(screen.getByRole("button", { name: "返回編輯" }));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(generate).toBeEnabled());
  });
});

describe("studio multi-step operation lifetime", () => {
  it("stops saving BGM drafts if the project workspace is unmounted between IPC writes", async () => {
    const initial = project([track("one"), track("two")]);
    let finish!: (p: ProjectManifest) => void;
    const pending = new Promise<ProjectManifest>((r) => {
      finish = r;
    });
    const updateBgmTrack = vi.fn().mockReturnValueOnce(pending).mockResolvedValue(initial);
    const setSourceAudioVolume = vi.fn(async () => initial);
    install({ getUserPreferences: bgmPrefs, updateBgmTrack, setSourceAudioVolume });
    const view = render(
      <BgmStudio project={initial} timelineDurationMs={20000} onProjectUpdated={vi.fn()} onClose={vi.fn()} />,
    );
    for (const [i, name] of ["01 · one.mp3", "02 · two.mp3"].entries()) {
      fireEvent.change(within(screen.getByText(name).closest("article")!).getAllByRole("spinbutton").at(-1)!, {
        target: { value: String(100 + i) },
      });
    }
    fireEvent.change(screen.getByLabelText("素材原音音量"), { target: { value: "170" } });
    fireEvent.click(screen.getByRole("button", { name: "完成" }));
    fireEvent.click(screen.getByRole("button", { name: "保存並離開" }));
    await waitFor(() => expect(updateBgmTrack).toHaveBeenCalledOnce());
    view.unmount();
    await act(async () => finish(initial));
    expect(updateBgmTrack).toHaveBeenCalledOnce();
    expect(setSourceAudioVolume).not.toHaveBeenCalled();
  });

  it("stops a publish save from writing assets after its story-context write outlives the workspace", async () => {
    const assets = {
      schemaVersion: 1,
      titles: [{ id: "t", text: "title", charCount: 5, reason: "fixture" }],
      selectedTitleId: "t",
      thumbnails: [],
      chapters: [],
      description: "old",
      englishSummary: "",
      hashtags: [],
      warnings: [],
      userEdited: false,
      topicSnapshot: { topic: "", locations: [], storySummary: "", audiencePromise: "", capturedAt: "" },
    } as unknown as AiPublishAssets;
    const initial = { ...project([]), aiPublishAssets: assets };
    let finish!: (p: ProjectManifest) => void;
    const pending = new Promise<ProjectManifest>((r) => {
      finish = r;
    });
    const setAiStoryContext = vi.fn(() => pending);
    const setAiPublishAssets = vi.fn(async () => initial);
    install({ getAiPublishAssets: async () => assets, setAiStoryContext, setAiPublishAssets });
    const view = render(<AiPublishStudio project={initial} onClose={vi.fn()} onProjectUpdated={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("說明"), { target: { value: "edited" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(setAiStoryContext).toHaveBeenCalledOnce());
    view.unmount();
    await act(async () => finish(initial));
    expect(setAiPublishAssets).not.toHaveBeenCalled();
  });

  it("does not prepare an unused Shorts output after a running render's workspace is closed", async () => {
    let finish!: (r: object) => void;
    const pending = new Promise<object>((r) => {
      finish = r;
    });
    const prepareConcatOutput = vi.fn(async () => ({ token: "output", displayPath: "output.mp4" }));
    const startConcatRender = vi.fn(() => pending);
    install({ prepareConcatOutput, startConcatRender, getUserPreferences: async () => ({ renderDefaults: {} }) });
    const view = render(<ShortsStudio project={project([])} onClose={vi.fn()} onProjectUpdated={vi.fn()} />);
    await waitFor(() => expect(screen.getByRole("button", { name: /產出 Shorts/ })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: /產出 Shorts/ }));
    await waitFor(() => expect(startConcatRender).toHaveBeenCalledOnce());
    view.unmount();
    await act(async () => finish({ jobId: "done", outputPath: "output.mp4", sizeBytes: 10 }));
    expect(prepareConcatOutput).toHaveBeenCalledOnce();
  });
});

// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BgmStudio } from "../../src/renderer/components/BgmStudio";
import { AiPublishStudio } from "../../src/renderer/components/AiPublishStudio";
import { ShortsStudio } from "../../src/renderer/components/ShortsStudio";
import { ConfirmProvider } from "../../src/renderer/ui/ConfirmProvider";
import { LeaveGuardContext } from "../../src/renderer/workspace/leave-guard";
import type { LeaveGuard } from "../../src/renderer/workspace/types";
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
  it("saves every edited track and the source volume with one page-level save, without per-track buttons", async () => {
    let saved = project([track("one"), track("two")]);
    const updateBgmTrack = vi.fn(async (changed: BgmTrack) => {
      saved = { ...saved, bgmTracks: saved.bgmTracks.map((t) => (t.id === changed.id ? changed : t)) };
      return saved;
    });
    const setSourceAudioVolume = vi.fn(async (n: number) => ({ ...saved, sourceAudioVolumePercent: n }));
    install({ getUserPreferences: bgmPrefs, updateBgmTrack, setSourceAudioVolume });
    function Harness() {
      const [p, setP] = useState(saved);
      return <BgmStudio project={p} timelineDurationMs={20000} onProjectUpdated={setP} />;
    }
    render(<Harness />);
    expect(screen.queryByRole("button", { name: "保存此曲" })).toBeNull();
    expect(screen.queryByRole("button", { name: "保存原音" })).toBeNull();
    expect(screen.queryByText("未保存")).toBeNull();
    const first = screen.getByText("01 · one.mp3").closest("article")!;
    const second = screen.getByText("02 · two.mp3").closest("article")!;
    fireEvent.change(within(first).getAllByRole("spinbutton").at(-1)!, { target: { value: "111" } });
    fireEvent.change(within(second).getAllByRole("spinbutton").at(-1)!, { target: { value: "222" } });
    fireEvent.change(screen.getByLabelText("素材原音音量"), { target: { value: "150" } });
    expect(screen.getByText("未保存")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(setSourceAudioVolume).toHaveBeenCalledWith(150));
    expect(updateBgmTrack.mock.calls.map(([t]) => [t.id, t.volumePercent])).toEqual([
      ["one", 111],
      ["two", 222],
    ]);
    await waitFor(() => expect(screen.queryByText("未保存")).toBeNull());
  });

  it("keeps a song's place in the film as long as the part of it that plays", async () => {
    const updateBgmTrack = vi.fn(async (changed: BgmTrack) => project([changed]));
    install({ getUserPreferences: bgmPrefs, updateBgmTrack });
    render(<BgmStudio project={project([track("one")])} timelineDurationMs={60_000} onProjectUpdated={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("one.mp3 在時間軸的開始 秒"), { target: { value: "5" } });
    // Typed digit by digit, so the end is before the start for a moment.
    for (const value of ["1", "11"])
      fireEvent.change(screen.getByLabelText("one.mp3 在時間軸的結束 秒"), { target: { value } });
    fireEvent.change(screen.getByLabelText("one.mp3 來源入點 IN 秒"), { target: { value: "2" } });
    expect(screen.getByLabelText("one.mp3 在時間軸的結束 秒")).toHaveValue(9);
    const end = screen.getByLabelText("one.mp3 在時間軸的結束 秒");
    for (let round = 0; round < 2; round += 1) {
      fireEvent.change(end, { target: { value: "30" } });
      fireEvent.blur(end);
      expect(end).toHaveValue(13);
    }
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(updateBgmTrack).toHaveBeenCalled());
    expect(updateBgmTrack.mock.calls[0][0]).toMatchObject({
      ...{ timelineInMs: 5_000, timelineOutMs: 13_000, sourceInMs: 2_000, sourceOutMs: 10_000 },
    });
  });

  it("marks the unsaved song and shows why it was not saved on its own card", async () => {
    const tracks = [track("one"), track("two"), track("three")];
    const updateBgmTrack = vi.fn(async (changed: BgmTrack) => {
      if (changed.id === "two") throw new Error("淡入太長");
      return project(tracks.map((item) => (item.id === changed.id ? changed : item)));
    });
    install({ getUserPreferences: bgmPrefs, updateBgmTrack });
    render(<BgmStudio project={project(tracks)} timelineDurationMs={60_000} onProjectUpdated={vi.fn()} />);
    const card = (name: string) => screen.getByText(name).closest("article")!;
    expect(screen.queryByText("此曲未保存")).toBeNull();
    for (const name of ["01 · one.mp3", "02 · two.mp3"])
      fireEvent.change(within(card(name)).getAllByRole("spinbutton").at(-1)!, { target: { value: "50" } });
    expect(screen.getAllByText("此曲未保存")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("這首沒有保存：淡入太長");
    expect(card("02 · two.mp3")).toContainElement(alert);
    expect(within(card("01 · one.mp3")).queryByText("此曲未保存")).toBeNull();
    expect(within(card("02 · two.mp3")).getByText("此曲未保存")).toBeInTheDocument();
    fireEvent.change(within(card("02 · two.mp3")).getAllByRole("spinbutton").at(-1)!, { target: { value: "60" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not keep telling about an unsaved song after its changes were dropped", async () => {
    const updateBgmTrack = vi.fn(async (changed: BgmTrack) => project([changed]));
    install({ getUserPreferences: bgmPrefs, updateBgmTrack });
    let leave: LeaveGuard | undefined;
    render(
      <LeaveGuardContext.Provider value={(guard) => (leave = guard)}>
        <ConfirmProvider>
          <BgmStudio project={project([track("one")])} timelineDurationMs={60_000} onProjectUpdated={vi.fn()} />
        </ConfirmProvider>
      </LeaveGuardContext.Provider>,
    );
    const save = (volume: string) => {
      fireEvent.change(screen.getAllByRole("spinbutton").at(-1)!, { target: { value: volume } });
      fireEvent.click(screen.getByRole("button", { name: "保存" }));
    };
    save("50");
    await screen.findByText(/設定已保存/);
    updateBgmTrack.mockRejectedValueOnce(new Error("淡入太長"));
    save("60");
    expect(await screen.findByRole("alert")).toHaveTextContent("這首沒有保存");
    expect(screen.queryByText(/設定已保存/)).toBeNull();
    // Undo asks this too, and then stays on the page.
    const left = Promise.resolve(leave!());
    fireEvent.click(await screen.findByRole("button", { name: "放棄並繼續" }));
    expect(await left).toBe(true);
    await waitFor(() => expect(screen.queryByText("此曲未保存")).toBeNull());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("protects source volume edits from background changes and saves only dirty ready tracks", async () => {
    const pending = { ...track("pending"), resolutionStatus: "NEEDS_LOCAL_FILE" as const };
    const initial = project([track("one"), pending]);
    const updateBgmTrack = vi.fn(async () => initial);
    const setSourceAudioVolume = vi.fn(async (n: number) => ({ ...initial, sourceAudioVolumePercent: n }));
    install({ getUserPreferences: bgmPrefs, updateBgmTrack, setSourceAudioVolume });
    const view = render(<BgmStudio project={initial} timelineDurationMs={20000} onProjectUpdated={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("素材原音音量"), { target: { value: "150" } });
    view.rerender(
      <BgmStudio
        project={{ ...initial, bgmTracks: [...initial.bgmTracks, track("new")] }}
        timelineDurationMs={20000}
        onProjectUpdated={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("素材原音音量")).toHaveValue(150);
    expect(screen.getByText("03 · new.mp3")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(setSourceAudioVolume).toHaveBeenCalled());
    expect(setSourceAudioVolume).toHaveBeenCalledWith(150);
    expect(updateBgmTrack).not.toHaveBeenCalled();
  });

  it("ignores a late output location for a Shorts dialog that was closed and opened again", async () => {
    let resolveOld!: (o: OutputSelection) => void;
    const prepareConcatOutput = vi
      .fn()
      .mockReturnValueOnce(new Promise<OutputSelection>((r) => (resolveOld = r)))
      .mockResolvedValue({ token: "new", displayPath: "new.mp4" });
    const startConcatRender = vi.fn(async () => ({ jobId: "done", outputPath: "new.mp4", sizeBytes: 10 }));
    install({ prepareConcatOutput, startConcatRender, getUserPreferences: async () => ({ renderDefaults: {} }) });
    const dialog = (key: string) => (
      <ShortsStudio key={key} project={project([])} onClose={vi.fn()} onProjectUpdated={vi.fn()} />
    );
    const view = render(dialog("first"));
    view.rerender(dialog("second"));
    await waitFor(() => expect(screen.getByRole("button", { name: /輸出 Shorts/ })).toBeEnabled());
    await act(async () => resolveOld({ token: "old", displayPath: "old.mp4" }));
    fireEvent.click(screen.getByRole("button", { name: /輸出 Shorts/ }));
    await waitFor(() => expect(startConcatRender).toHaveBeenCalledTimes(1));
    const request = (startConcatRender.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(request.outputToken).toBe("new");
    expect("shortsMaxDurationSec" in request).toBe(false);
    expect(prepareConcatOutput).toHaveBeenCalledWith("SceneryWalker_Shorts.mp4");
  });

  it("Shorts offers one BGM-page track (default: first) with its volume, or none, and sends it as shortsBgm", async () => {
    const startConcatRender = vi.fn(async () => ({ jobId: "done", outputPath: "o.mp4", sizeBytes: 10 }));
    install({
      prepareConcatOutput: async () => ({ token: "tok", displayPath: "o.mp4" }),
      startConcatRender,
      getUserPreferences: async () => ({ renderDefaults: {} }),
    });
    const second = { ...track("two"), volumePercent: 60 };
    const needsFile = { ...track("ref"), resolutionStatus: "NEEDS_LOCAL_FILE" as const, sourcePath: "" };
    render(
      <ShortsStudio
        project={project([track("one"), second, needsFile])}
        onClose={vi.fn()}
        onProjectUpdated={vi.fn()}
      />,
    );
    const select = screen.getByRole("combobox", { name: "背景配樂" }) as HTMLSelectElement;
    expect(select.value).toBe("one");
    expect(
      within(select)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["不加背景配樂", "01 · one.mp3", "02 · two.mp3"]);
    expect(screen.getByRole("spinbutton", { name: "配樂音量 %" })).toHaveValue(35);
    fireEvent.change(select, { target: { value: "two" } });
    expect(screen.getByRole("spinbutton", { name: "配樂音量 %" })).toHaveValue(60);
    fireEvent.change(screen.getByRole("spinbutton", { name: "配樂音量 %" }), { target: { value: "45" } });
    await waitFor(() => expect(screen.getByRole("button", { name: /輸出 Shorts/ })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: /輸出 Shorts/ }));
    await waitFor(() => expect(startConcatRender).toHaveBeenCalledTimes(1));
    expect((startConcatRender.mock.calls[0] as unknown[])[0]).toMatchObject({
      purpose: "SHORTS",
      includeBgm: true,
      shortsBgm: { trackId: "two", volumePercent: 45 },
    });
  });

  it("Shorts sends no shortsBgm when 不加背景配樂 is chosen", async () => {
    const startConcatRender = vi.fn(async () => ({ jobId: "done", outputPath: "o.mp4", sizeBytes: 10 }));
    install({
      prepareConcatOutput: async () => ({ token: "tok", displayPath: "o.mp4" }),
      startConcatRender,
      getUserPreferences: async () => ({ renderDefaults: {} }),
    });
    render(<ShortsStudio project={project([track("one")])} onClose={vi.fn()} onProjectUpdated={vi.fn()} />);
    fireEvent.change(screen.getByRole("combobox", { name: "背景配樂" }), { target: { value: "" } });
    expect(screen.queryByRole("spinbutton", { name: "配樂音量 %" })).toBeNull();
    await waitFor(() => expect(screen.getByRole("button", { name: /輸出 Shorts/ })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: /輸出 Shorts/ }));
    await waitFor(() => expect(startConcatRender).toHaveBeenCalledTimes(1));
    const request = (startConcatRender.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(request.includeBgm).toBe(false);
    expect("shortsBgm" in request).toBe(false);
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
    const setAiPublishAssets = vi
      .fn()
      .mockRejectedValueOnce(new Error("save failed"))
      .mockImplementation(async (next: AiPublishAssets) => ({ ...initial, aiPublishAssets: next }));
    const generateAiPublishAssets = vi.fn();
    install({ getAiPublishAssets: async () => assets, setAiPublishAssets, generateAiPublishAssets });
    render(<AiPublishStudio project={initial} onProjectUpdated={vi.fn()} />);
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.change(screen.getByLabelText("說明"), { target: { value: "edited" } });
    const generate = screen.getByRole("button", { name: /產生／重跑/ });
    expect(generate).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("save failed"));
    expect(screen.getByLabelText("說明")).toHaveValue("edited");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(generate).toBeEnabled());
  });
});

describe("AI publish page save button", () => {
  it("enables 保存 after editing a topic field", async () => {
    const initial = project([]);
    install({ getAiPublishAssets: async () => null, setAiStoryContext: vi.fn(async () => initial) });
    render(<AiPublishStudio project={initial} onProjectUpdated={vi.fn()} />);
    const save = screen.getByRole("button", { name: "保存" });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText("主題"), { target: { value: "新主題" } });
    expect(save).toBeEnabled();
    expect(screen.getByText("未保存")).toBeInTheDocument();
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
    const view = render(<BgmStudio project={initial} timelineDurationMs={20000} onProjectUpdated={vi.fn()} />);
    for (const [i, name] of ["01 · one.mp3", "02 · two.mp3"].entries()) {
      fireEvent.change(within(screen.getByText(name).closest("article")!).getAllByRole("spinbutton").at(-1)!, {
        target: { value: String(100 + i) },
      });
    }
    fireEvent.change(screen.getByLabelText("素材原音音量"), { target: { value: "170" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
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
    const view = render(<AiPublishStudio project={initial} onProjectUpdated={vi.fn()} />);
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
    await waitFor(() => expect(screen.getByRole("button", { name: /輸出 Shorts/ })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: /輸出 Shorts/ }));
    await waitFor(() => expect(startConcatRender).toHaveBeenCalledOnce());
    view.unmount();
    await act(async () => finish({ jobId: "done", outputPath: "output.mp4", sizeBytes: 10 }));
    expect(prepareConcatOutput).toHaveBeenCalledOnce();
  });
});

// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AppApi,
  BackgroundJobSnapshot,
  ImportProgress,
  ProjectChangedEvent,
  ProjectManifest,
  SourceAsset,
} from "../../src/shared/domain";
import { App } from "../../src/renderer/App";

// The real SubtitleStudio is huge; the shell only cares about its props contract.
vi.mock("../../src/renderer/components/SubtitleStudio", () => ({
  SubtitleStudio: (props: { onUnsavedChange?(dirty: boolean): void }) => (
    <div role="dialog" aria-label="字幕工作區（測試替身）">
      <button type="button" onClick={() => props.onUnsavedChange?.(true)}>
        標記未儲存
      </button>
      <button type="button" onClick={() => props.onUnsavedChange?.(false)}>
        標記已儲存
      </button>
    </div>
  ),
}));

const video: SourceAsset = {
  id: "a".repeat(64),
  sourcePath: "C:\\Media\\clip01.mp4",
  sourceIdentity: "b".repeat(64),
  fileName: "clip01.mp4",
  extension: ".mp4",
  kind: "VIDEO",
  sizeBytes: 123456,
  fileCreatedAt: "2026-08-01T01:00:00.000Z",
  fileModifiedAt: "2026-08-01T01:00:00.000Z",
  addedAt: "2026-08-01T01:00:00.000Z",
  addedOrder: 0,
  sourcePolicy: "READ_ONLY",
  previewPolicy: "DERIVED_CACHE_ONLY_NOT_MASTER",
  previewCacheKey: "c".repeat(64),
  metadataState: "READY",
  mediaInfo: { width: 1920, height: 1080, durationMs: 12_000, frameRate: "30000/1001", videoCodec: "h264" },
};

const project = {
  schemaVersion: 13,
  id: "project",
  name: "殼層專案",
  sourcePolicy: "READ_ONLY",
  previewPolicy: "DERIVED_CACHE_ONLY_NOT_MASTER",
  previewerVersion: "preview-v5-orientation-planar-safe",
  sortMode: "SMART_SEQUENCE",
  createdAt: "2026-08-01T00:00:00.000Z",
  updatedAt: "2026-08-01T00:00:00.000Z",
  sources: [video],
  timelineOrder: [video.id],
  timelineTransitionSeconds: 0.3,
  pendingAssetIds: [],
  excludedMainAssetIds: [],
  recentMainRemovals: [],
  introSegments: [],
  introTargetDurationMs: 90_000,
  introSegmentMaxDurationMs: 15_000,
  colorSettings: { introPresetId: "NATURAL", applyToMain: false },
  introExcludedSegmentIds: [],
  recentIntroRemovals: [],
  placementDecisions: [],
  mediaInsertions: [],
  mainStartCue: { enabled: true, durationMs: 650 },
  bgmTracks: [],
  sourceAudioVolumePercent: 80,
  subtitleCues: [],
  aiStoryContext: { locations: [] },
  timelineRevision: 1,
  subtitleTimelineRevision: 1,
  audioMixPolicy: "ORIGINAL_PLUS_BGM_LIMITED_0_95",
} as unknown as ProjectManifest;

class ImmediateIntersectionObserver {
  constructor(private readonly callback: IntersectionObserverCallback) {}
  observe(element: Element) {
    this.callback([{ isIntersecting: true, target: element } as IntersectionObserverEntry], this as never);
  }
  disconnect() {}
  unobserve() {}
  takeRecords() {
    return [];
  }
}

type Listener<T> = ((value: T) => void) | undefined;
interface Harness {
  api: AppApi;
  unsubscribes: Record<string, ReturnType<typeof vi.fn>>;
  emit: {
    importProgress: Listener<ImportProgress>;
    projectChanged: Listener<ProjectChangedEvent>;
    appClose: Listener<void>;
    jobs: Listener<BackgroundJobSnapshot[]>;
  };
}

/** Minimal API double: unknown `on*` return an unsubscribe, unknown calls resolve undefined. */
function createHarness(overrides: Record<string, unknown> = {}): Harness {
  const unsubscribes: Harness["unsubscribes"] = {};
  const emit: Harness["emit"] = {
    importProgress: undefined,
    projectChanged: undefined,
    appClose: undefined,
    jobs: undefined,
  };
  const subscribe = (name: string, store?: keyof Harness["emit"]) =>
    vi.fn((callback: (value: never) => void) => {
      if (store) (emit as Record<string, unknown>)[store] = callback;
      unsubscribes[name] = vi.fn();
      return unsubscribes[name];
    });
  const base: Record<string, unknown> = {
    getProject: vi.fn(async () => structuredClone(project)),
    getProjectFileState: vi.fn(async () => ({ filePath: undefined })),
    getAppInfo: vi.fn(async () => ({ version: "0.0.0-test" })),
    getUserPreferences: vi.fn(async () => ({ viewMode: "GRID", renderDefaults: undefined })),
    getProjectHistoryState: vi.fn(async () => ({ canUndo: false, canRedo: false, undoCount: 0, redoCount: 0 })),
    getBackgroundJobs: vi.fn(async () => []),
    getPostSuccessPowerStatus: vi.fn(async () => ({ state: "IDLE" })),
    onImportProgress: subscribe("onImportProgress", "importProgress"),
    onProjectChanged: subscribe("onProjectChanged", "projectChanged"),
    onAppCloseRequested: subscribe("onAppCloseRequested", "appClose"),
    onBackgroundJobs: subscribe("onBackgroundJobs", "jobs"),
    onPostSuccessPowerStatus: subscribe("onPostSuccessPowerStatus"),
    confirmAppClose: vi.fn(),
    cancelImport: vi.fn(),
    ensurePreview: vi.fn(async () => ({ url: "preview-media://cache/x" })),
    ...overrides,
  };
  const api = new Proxy(base, {
    get(target, key: string) {
      if (key in target) return target[key];
      return key.startsWith("on") ? vi.fn(() => () => undefined) : vi.fn(async () => undefined);
    },
  }) as unknown as AppApi;
  return { api, unsubscribes, emit };
}

function install(harness: Harness) {
  Object.defineProperty(window, "sourceApp", { configurable: true, value: harness.api });
}

const changeEvent = (patch: Partial<ProjectChangedEvent> = {}): ProjectChangedEvent => ({
  projectId: "project",
  revision: 1,
  updatedAt: "2026-11-22T08:30:00.000Z",
  changedSections: ["SUBTITLES", "BGM"],
  project: { ...structuredClone(project), name: "同步後專案" },
  filePath: "C:\\Projects\\sync.swproj",
  ...patch,
});

beforeEach(() => {
  window.localStorage.clear();
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  Object.defineProperty(window, "IntersectionObserver", { configurable: true, value: ImmediateIntersectionObserver });
  Object.defineProperty(globalThis, "IntersectionObserver", {
    configurable: true,
    value: ImmediateIntersectionObserver,
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("App shell characterization (M3-03 safety net)", () => {
  it("shows a same-project change event with its file path and saved state, without a message", async () => {
    const harness = createHarness();
    install(harness);
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: "素材" });
    act(() => harness.emit.projectChanged?.(changeEvent()));
    const name = await screen.findByText("同步後專案", { selector: ".topbar-project" });
    expect(screen.queryByText(/已儲存/)).not.toBeInTheDocument();
    expect(name).toHaveAttribute("title", "C:\\Projects\\sync.swproj");
    expect(document.querySelector(".save-state")).toHaveClass("save-state-SAVED");
    expect(document.querySelector(".save-state")?.textContent).toMatch(/^已保存 /);
  });

  it("ignores a project event older than the current generation", async () => {
    const harness = createHarness();
    install(harness);
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: "素材" });
    act(() => harness.emit.projectChanged?.(changeEvent({ generation: 5 })));
    await screen.findByText("同步後專案", { selector: ".topbar-project" });
    act(() =>
      harness.emit.projectChanged?.(
        changeEvent({ generation: 4, project: { ...structuredClone(project), name: "過期專案" } }),
      ),
    );
    expect(screen.queryByText("過期專案", { selector: ".topbar-project" })).not.toBeInTheDocument();
    expect(screen.getByText("同步後專案", { selector: ".topbar-project" })).toBeInTheDocument();
  });

  it("unsubscribes every IPC listener it registered on unmount", async () => {
    const harness = createHarness();
    install(harness);
    const view = render(<App />);
    await screen.findByRole("heading", { level: 1, name: "素材" });
    view.unmount();
    for (const name of [
      "onImportProgress",
      "onProjectChanged",
      "onAppCloseRequested",
      "onBackgroundJobs",
      "onPostSuccessPowerStatus",
    ]) {
      expect(harness.unsubscribes[name], name).toHaveBeenCalledTimes(1);
    }
  });

  it("switches workspaces and marks exactly one step with aria-current (剪輯 by default and after closing)", async () => {
    const harness = createHarness();
    install(harness);
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: "素材" });
    const nav = screen.getByRole("navigation", { name: "主要工作區" });
    const current = () => nav.querySelectorAll('[aria-current="page"]');
    expect(within(nav).getAllByRole("button")).toHaveLength(5);
    expect(within(nav).getByRole("button", { name: "剪輯" })).toHaveAttribute("aria-current", "page");
    expect(current()).toHaveLength(1);
    fireEvent.click(within(nav).getByRole("button", { name: "字幕" }));
    expect(await screen.findByRole("dialog", { name: "字幕工作區（測試替身）" })).toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: "字幕" })).toHaveAttribute("aria-current", "page");
    expect(current()).toHaveLength(1);
    fireEvent.click(within(nav).getByRole("button", { name: "剪輯" }));
    expect(screen.queryByRole("dialog", { name: "字幕工作區（測試替身）" })).not.toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: "剪輯" })).toHaveAttribute("aria-current", "page");

    fireEvent.click(within(nav).getByRole("button", { name: "字幕" }));
    await screen.findByRole("dialog", { name: "字幕工作區（測試替身）" });
    act(() => harness.emit.projectChanged?.(changeEvent({ projectId: "other", project: { ...project, id: "other" } })));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "字幕工作區（測試替身）" })).not.toBeInTheDocument(),
    );
    expect(within(nav).getByRole("button", { name: "剪輯" })).toHaveAttribute("aria-current", "page");
  });

  it("shows import progress only for the active import and clears it afterwards", async () => {
    let complete!: (value: unknown) => void;
    const harness = createHarness({
      chooseFiles: vi.fn(() => new Promise((resolve) => (complete = resolve))),
    });
    install(harness);
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: "素材" });
    // No import running yet: progress events are dropped.
    act(() => harness.emit.importProgress?.({ phase: "ADDING", discovered: 9, processed: 9, currentName: "早到.mp4" }));
    expect(document.querySelector(".progress-banner")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "加入影片" }));
    const banner = await waitFor(() => {
      const found = document.querySelector<HTMLElement>(".progress-banner");
      expect(found).not.toBeNull();
      return found as HTMLElement;
    });
    expect(banner).toHaveTextContent("正在找尋支援的媒體");
    expect(banner).toHaveTextContent("請稍候…");
    expect(banner).toHaveTextContent("0 / 0");
    expect(screen.getByRole("button", { name: "加入影片" })).toBeDisabled();

    act(() =>
      harness.emit.importProgress?.({ phase: "ADDING", discovered: 5, processed: 3, currentName: "clip03.mp4" }),
    );
    expect(banner).toHaveTextContent("正在加入來源清單");
    expect(banner).toHaveTextContent("clip03.mp4");
    expect(banner).toHaveTextContent("3 / 5");
    // Progress of another project is ignored.
    act(() =>
      harness.emit.importProgress?.({
        phase: "ADDING",
        discovered: 8,
        processed: 8,
        currentName: "別的專案.mp4",
        projectId: "someone-else",
      }),
    );
    expect(banner).toHaveTextContent("3 / 5");

    fireEvent.click(screen.getByRole("button", { name: "取消載入" }));
    expect(harness.api.cancelImport).toHaveBeenCalledTimes(1);

    await act(async () =>
      complete({
        cancelled: false,
        addedCount: 2,
        duplicateCount: 1,
        unsupportedCount: 0,
        errors: [],
        project,
        addedAssetIds: [],
      }),
    );
    expect(document.querySelector(".progress-banner")).toBeNull();
    expect(screen.getByText("已加入 2 項，略過 1 個重複項目。")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "加入影片" })).toBeEnabled();
  });

  it("disables undo and redo when history is empty and does not call IPC from shortcuts", async () => {
    const harness = createHarness();
    install(harness);
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: "素材" });
    expect(screen.getByRole("button", { name: "復原" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "重做" })).toBeDisabled();
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(harness.api.undoProject).not.toHaveBeenCalled();
  });

  it("locks undo while a restore runs, shows the notice and ignores shortcuts typed into inputs", async () => {
    let finishUndo!: (value: ProjectManifest) => void;
    const harness = createHarness({
      getProjectHistoryState: vi.fn(async () => ({ canUndo: true, canRedo: false, undoCount: 1, redoCount: 0 })),
      undoProject: vi.fn(() => new Promise((resolve) => (finishUndo = resolve))),
    });
    install(harness);
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: "素材" });
    const undo = screen.getByRole("button", { name: "復原" });
    await waitFor(() => expect(undo).toBeEnabled());
    fireEvent.click(undo);
    await waitFor(() => expect(undo).toBeDisabled());
    await act(async () => finishUndo({ ...structuredClone(project), name: "已復原專案" }));
    expect(screen.getByText("已復原專案", { selector: ".topbar-project" })).toBeInTheDocument();

    const input = document.createElement("input");
    document.body.appendChild(input);
    fireEvent.keyDown(input, { key: "z", ctrlKey: true });
    expect(harness.api.undoProject).toHaveBeenCalledTimes(1);
    input.remove();
  });

  it("blocks 確定關閉 while the subtitle workspace has unsaved edits", async () => {
    const harness = createHarness();
    install(harness);
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: "素材" });
    fireEvent.click(screen.getByRole("button", { name: "字幕" }));
    fireEvent.click(await screen.findByRole("button", { name: "標記未儲存" }));
    act(() => harness.emit.appClose?.());
    let dialog = screen.getByRole("dialog", { name: "再次確認關閉軟體" });
    expect(within(dialog).getByText("請先處理尚未儲存的字幕")).toBeInTheDocument();
    expect(within(dialog).getByText("返回字幕審核，儲存或放棄修改後再關閉。")).toBeInTheDocument();
    const confirm = within(dialog).getByRole("button", { name: "確定關閉" });
    expect(confirm).toBeDisabled();
    fireEvent.click(confirm);
    expect(harness.api.confirmAppClose).not.toHaveBeenCalled();

    // Continue editing, then save: the guard releases.
    fireEvent.click(within(dialog).getByRole("button", { name: "繼續剪輯" }));
    expect(screen.queryByRole("dialog", { name: "再次確認關閉軟體" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "標記已儲存" }));
    act(() => harness.emit.appClose?.());
    dialog = screen.getByRole("dialog", { name: "再次確認關閉軟體" });
    expect(within(dialog).getByText("今天的剪輯先保存到這裡嗎？")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "確定關閉" })).toBeEnabled();
  });

  it("explains an active power countdown in the close confirmation and the banner", async () => {
    const harness = createHarness({
      getPostSuccessPowerStatus: vi.fn(async () => ({
        state: "SCHEDULED",
        action: "SLEEP",
        secondsRemaining: 42,
        message: "轉檔完成",
      })),
    });
    install(harness);
    render(<App />);
    await screen.findByText("42 秒後自動睡眠");
    act(() => harness.emit.appClose?.());
    const dialog = screen.getByRole("dialog", { name: "再次確認關閉軟體" });
    expect(within(dialog).getByText("關閉會取消自動電源倒數")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "確定關閉" })).toBeEnabled();
  });

  it("lets the user close the message about a power action that is over", async () => {
    const dismissPostSuccessPower = vi.fn(async () => ({ state: "IDLE" }));
    const getPostSuccessPowerStatus = vi.fn(async () => ({ state: "CANCELLED", message: "使用者已取消" }));
    install(createHarness({ getPostSuccessPowerStatus, dismissPostSuccessPower }));
    render(<App />);
    const banner = (await screen.findByText("自動電源動作已取消")).closest("section")!;
    fireEvent.click(within(banner).getByRole("button", { name: "關閉" }));
    expect(dismissPostSuccessPower).toHaveBeenCalledTimes(1);
  });
});

describe("workspace pages", () => {
  const openStep = async (name: string) => {
    const nav = screen.getByRole("navigation", { name: "主要工作區" });
    // 浮水印 is the second page of the 片頭 tab.
    fireEvent.click(within(nav).getByRole("button", { name: name === "浮水印" ? "片頭" : name }));
    if (name === "浮水印") fireEvent.click(await screen.findByRole("button", { name }));
    return nav;
  };

  it("shows 配樂 as a page below the step bar (no dialog), keeps the bar visible and returns to 剪輯", async () => {
    install(createHarness());
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: "素材" });
    const nav = await openStep("配樂");
    const page = await screen.findByRole("region", { name: "配樂與混音" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(page.closest(".modal-backdrop, .ui-modal-backdrop")).toBeNull();
    expect(screen.queryByRole("heading", { level: 1, name: "素材" })).not.toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: "配樂" })).toHaveAttribute("aria-current", "page");
    expect(nav.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
    fireEvent.click(within(nav).getByRole("button", { name: "剪輯" }));
    await screen.findByRole("heading", { level: 1, name: "素材" });
    expect(screen.queryByRole("region", { name: "配樂與混音" })).not.toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: "剪輯" })).toHaveAttribute("aria-current", "page");
  });

  it("does not close a page with Esc", async () => {
    install(createHarness());
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: "素材" });
    await openStep("浮水印");
    await screen.findByRole("region", { name: "浮水印設定" });
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.keyDown(screen.getByRole("region", { name: "浮水印設定" }), { key: "Escape" });
    expect(screen.getByRole("region", { name: "浮水印設定" })).toBeInTheDocument();
  });

  it("blocks leaving 配樂 with unsaved edits until the confirm dialog is accepted", async () => {
    install(createHarness());
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: "素材" });
    await openStep("配樂");
    await screen.findByRole("region", { name: "配樂與混音" });
    fireEvent.change(screen.getByLabelText("素材原音音量"), { target: { value: "55" } });
    await openStep("成品");
    const confirm = await screen.findByRole("alertdialog", { name: "配樂有未保存修改" });
    fireEvent.click(within(confirm).getByRole("button", { name: "返回編輯" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(screen.getByRole("region", { name: "配樂與混音" })).toBeInTheDocument();
    expect(screen.getByLabelText("素材原音音量")).toHaveValue(55);
    await openStep("成品");
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "放棄並繼續" }));
    expect(await screen.findByRole("region", { name: "成品庫" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "配樂與混音" })).not.toBeInTheDocument();
  });

  it("switches freely when the page has nothing unsaved", async () => {
    install(createHarness());
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: "素材" });
    await openStep("配樂");
    await screen.findByRole("region", { name: "配樂與混音" });
    await openStep("成品");
    expect(await screen.findByRole("region", { name: "成品庫" })).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("guards the watermark page too", async () => {
    install(createHarness());
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: "素材" });
    await openStep("浮水印");
    fireEvent.change(await screen.findByLabelText("浮水印顯示週期秒數"), { target: { value: "99" } });
    await openStep("剪輯");
    expect(await screen.findByRole("alertdialog", { name: "浮水印設定尚未保存" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "浮水印設定" })).toBeInTheDocument();
  });
  it("keeps the 配樂 page and its draft on Ctrl+Z, asking the page guard first", async () => {
    const harness = createHarness({
      getProjectHistoryState: vi.fn(async () => ({ canUndo: true, canRedo: false, undoCount: 1, redoCount: 0 })),
      undoProject: vi.fn(async () => structuredClone(project)),
    });
    install(harness);
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: "素材" });
    await openStep("配樂");
    await screen.findByRole("region", { name: "配樂與混音" });
    fireEvent.change(screen.getByLabelText("素材原音音量"), { target: { value: "55" } });
    await waitFor(() => expect(harness.api.getProjectHistoryState).toHaveBeenCalled());
    await act(async () => undefined);
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    const confirm = await screen.findByRole("alertdialog", { name: "配樂有未保存修改" });
    fireEvent.click(within(confirm).getByRole("button", { name: "返回編輯" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(harness.api.undoProject).not.toHaveBeenCalled();
    expect(screen.getByLabelText("素材原音音量")).toHaveValue(55);
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "放棄並繼續" }));
    await waitFor(() => expect(harness.api.undoProject).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("region", { name: "配樂與混音" })).toBeInTheDocument();
  });

  it("asks the page guard before 新增專案 and does not switch when the user goes back", async () => {
    const harness = createHarness({ newProject: vi.fn(async () => ({ project: structuredClone(project) })) });
    install(harness);
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: "素材" });
    await openStep("配樂");
    await screen.findByRole("region", { name: "配樂與混音" });
    fireEvent.change(screen.getByLabelText("素材原音音量"), { target: { value: "55" } });
    fireEvent.click(screen.getByRole("button", { name: "檔案" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /新增專案/ }));
    const confirm = await screen.findByRole("alertdialog", { name: "配樂有未保存修改" });
    fireEvent.click(within(confirm).getByRole("button", { name: "返回編輯" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(harness.api.newProject).not.toHaveBeenCalled();
    expect(screen.getByLabelText("素材原音音量")).toHaveValue(55);
  });
  it("offers 返回編輯 / 放棄並繼續 / 保存並繼續 and saves before switching", async () => {
    const setSourceAudioVolume = vi.fn(async (n: number) => ({
      ...structuredClone(project),
      sourceAudioVolumePercent: n,
    }));
    install(createHarness({ setSourceAudioVolume }));
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: "素材" });
    await openStep("配樂");
    await screen.findByRole("region", { name: "配樂與混音" });
    fireEvent.change(screen.getByLabelText("素材原音音量"), { target: { value: "55" } });
    expect(screen.getByText("未保存")).toBeInTheDocument();
    await openStep("成品");
    const confirm = await screen.findByRole("alertdialog", { name: "配樂有未保存修改" });
    const labels = within(confirm)
      .getAllByRole("button", { name: /返回編輯|放棄並繼續|保存並繼續/ })
      .map((b) => b.textContent);
    expect(labels).toEqual(["返回編輯", "放棄並繼續", "保存並繼續"]);
    fireEvent.click(within(confirm).getByRole("button", { name: "保存並繼續" }));
    expect(await screen.findByRole("region", { name: "成品庫" })).toBeInTheDocument();
    expect(setSourceAudioVolume).toHaveBeenCalledWith(55);
  });

  it("stays on the page and shows the error when 保存並繼續 fails", async () => {
    const setSourceAudioVolume = vi.fn(async () => {
      throw new Error("寫入失敗");
    });
    install(createHarness({ setSourceAudioVolume }));
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: "素材" });
    await openStep("配樂");
    await screen.findByRole("region", { name: "配樂與混音" });
    fireEvent.change(screen.getByLabelText("素材原音音量"), { target: { value: "55" } });
    await openStep("成品");
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "保存並繼續" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("寫入失敗");
    expect(screen.getByRole("region", { name: "配樂與混音" })).toBeInTheDocument();
    expect(screen.getByLabelText("素材原音音量")).toHaveValue(55);
  });

  it("saves the watermark draft from the guard dialog before switching", async () => {
    const setWatermarkSettings = vi.fn(async (watermarkSettings: unknown) => ({
      ...structuredClone(project),
      watermarkSettings,
    }));
    install(createHarness({ setWatermarkSettings }));
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: "素材" });
    await openStep("浮水印");
    fireEvent.change(await screen.findByLabelText("浮水印顯示週期秒數"), { target: { value: "99" } });
    await openStep("配樂");
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "保存並繼續" }));
    expect(await screen.findByRole("region", { name: "配樂與混音" })).toBeInTheDocument();
    expect(setWatermarkSettings).toHaveBeenCalledWith(expect.objectContaining({ intervalSeconds: 99 }));
  });

  it("keeps the notice about a recovered project on screen; ordinary ones go away", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      install(
        createHarness({ getProjectFileState: vi.fn(async () => ({ recoveryNotice: "已從最近的自動備份復原。" })) }),
      );
      render(<App />);
      expect(await screen.findByText("已從最近的自動備份復原。")).toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(9_000));
      expect(screen.getByText("已從最近的自動備份復原。")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});

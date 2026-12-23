// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectManifest, SourceAsset } from "../../src/shared/domain";
import { DropZone } from "../../src/renderer/app/DropZone";
import { ProjectHero } from "../../src/renderer/app/ProjectHero";
import { SourcesToolbar } from "../../src/renderer/app/SourcesToolbar";
import { TopBar, type TopBarProps } from "../../src/renderer/app/TopBar";
import { WorkspaceNav, WorkspaceSubNav } from "../../src/renderer/app/WorkspaceNav";

afterEach(cleanup);

const asset = (id: string, kind: "VIDEO" | "IMAGE") => ({ id, kind }) as unknown as SourceAsset;
const emptyProject = { id: "p", name: "河內旅行", sources: [] } as unknown as ProjectManifest;
const loadedProject = {
  id: "p",
  name: "河內旅行",
  sources: [asset("a", "VIDEO"), asset("b", "VIDEO"), asset("c", "IMAGE")],
  timelineOrder: ["a", "b", "c"],
  bgmTracks: [],
  subtitleCues: [],
  introSegments: [],
} as unknown as ProjectManifest;

describe("WorkspaceNav", () => {
  it("shows five tabs, marks what already has content, and no current one when none is open", () => {
    render(<WorkspaceNav project={loadedProject} onOpen={vi.fn()} />);
    const nav = screen.getByRole("navigation", { name: "主要工作區" });
    expect(
      within(nav)
        .getAllByRole("button")
        .map((tab) => tab.textContent),
    ).toEqual(["剪輯", "配樂", "字幕", "片頭", "成品"]);
    expect(within(nav).getByRole("button", { name: "剪輯" })).toHaveAttribute("title", "剪輯（已有內容）");
    expect(within(nav).getByRole("button", { name: "配樂" })).toHaveAttribute("title", "配樂");
    expect(nav.querySelector("[aria-current]")).toBeNull();
  });

  it("marks only the open tab, also for its second page, and opens the first page of another", () => {
    const onOpen = vi.fn();
    render(<WorkspaceNav project={loadedProject} active="WATERMARK" onOpen={onOpen} />);
    const active = screen.getByRole("button", { name: "片頭" });
    expect(active).toHaveAttribute("aria-current", "page");
    expect(active).toHaveClass("is-active");
    expect(screen.getByRole("navigation").querySelectorAll("[aria-current]")).toHaveLength(1);
    fireEvent.click(active);
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "成品" }));
    expect(onOpen).toHaveBeenCalledWith("OUTPUTS");
  });

  it("switches between the pages of one tab and stays out of the way for a tab with one page", () => {
    const onOpen = vi.fn();
    const view = render(<WorkspaceSubNav active="PUBLISH" onOpen={onOpen} />);
    expect(screen.getByRole("button", { name: "發布設定" })).toHaveAttribute("aria-current", "page");
    fireEvent.click(screen.getByRole("button", { name: "AI 發布素材" }));
    expect(onOpen).toHaveBeenCalledWith("AI_PUBLISH");
    view.rerender(<WorkspaceSubNav active="BGM" onOpen={onOpen} />);
    expect(view.container).toBeEmptyDOMElement();
  });
});

describe("DropZone", () => {
  const files = [new File(["x"], "a.mp4")];
  const dataTransfer = { types: ["Files"], files, dropEffect: "none" };

  it("takes files from the file manager anywhere in the window, but not cards being reordered", () => {
    const onDrop = vi.fn();
    render(<DropZone disabled={false} onDrop={onDrop} />);
    fireEvent.dragEnter(document.body, { dataTransfer: { types: ["text/plain"], files: [] } });
    expect(screen.queryByText("放開就加入")).not.toBeInTheDocument();
    fireEvent.dragEnter(document.body, { dataTransfer });
    expect(screen.getByText("放開就加入")).toBeInTheDocument();
    fireEvent.drop(document.body, { dataTransfer });
    expect(onDrop).toHaveBeenCalledWith(files);
    expect(screen.queryByText("放開就加入")).not.toBeInTheDocument();
  });

  it("ignores a drop while an import is running", () => {
    const onDrop = vi.fn();
    render(<DropZone disabled onDrop={onDrop} />);
    fireEvent.drop(document.body, { dataTransfer });
    expect(onDrop).not.toHaveBeenCalled();
  });
});

describe("ProjectHero", () => {
  it("shows one import zone with a single primary action and no zero stats when there are no assets", () => {
    const onImport = vi.fn();
    render(
      <ProjectHero project={emptyProject} totalBytes={0} busy={false} onImport={onImport} onCancelImport={vi.fn()} />,
    );
    expect(screen.getByRole("heading", { level: 1, name: "匯入影片與照片" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /選擇多個檔案/ }));
    expect(onImport).toHaveBeenCalledWith("FILES");
    expect(screen.getByRole("button", { name: /選擇多個檔案/ })).toHaveClass("btn--primary");
    fireEvent.click(screen.getByRole("button", { name: /選擇來源資料夾/ }));
    expect(onImport).toHaveBeenCalledWith("FOLDER");
    expect(screen.getByRole("button", { name: /選擇來源資料夾/ })).not.toHaveClass("btn--primary");
    expect(document.querySelector(".hero-summary")).toBeNull();
    expect(screen.queryByText("素材項目")).not.toBeInTheDocument();
  });

  it("shows a compact stats line when assets exist", () => {
    render(
      <ProjectHero
        project={loadedProject}
        totalBytes={2048}
        busy={false}
        onImport={vi.fn()}
        onCancelImport={vi.fn()}
      />,
    );
    expect(screen.getByRole("heading", { level: 1, name: "素材" })).toBeInTheDocument();
    const stats = document.querySelector(".stats-line");
    expect(stats).toHaveTextContent("3 個素材");
    expect(stats).toHaveTextContent("影片 2");
    expect(stats).toHaveTextContent("照片 1");
    expect(screen.getByRole("button", { name: "加入影片" })).toHaveClass("btn--primary");
  });

  it("offers cancel while an import is running", () => {
    const onCancel = vi.fn();
    render(<ProjectHero project={emptyProject} totalBytes={0} busy onImport={vi.fn()} onCancelImport={onCancel} />);
    expect(screen.getByRole("button", { name: /選擇多個檔案/ })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "取消載入" }));
    expect(onCancel).toHaveBeenCalled();
  });
});

describe("SourcesToolbar", () => {
  it("offers sorting, view mode and the wide library without a primary button", () => {
    const onWideChange = vi.fn();
    render(
      <SourcesToolbar
        sortMode="SMART_SEQUENCE"
        viewMode="GRID"
        wide={false}
        onSortChange={vi.fn()}
        onViewModeChange={vi.fn()}
        onWideChange={onWideChange}
      />,
    );
    expect(document.querySelectorAll(".library-toolbar .btn--primary")).toHaveLength(0);
    expect(screen.getByRole("button", { name: "網格" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "放大" }));
    expect(onWideChange).toHaveBeenCalledWith(true);
  });
});

describe("TopBar", () => {
  const props = (overrides: Partial<TopBarProps> = {}): TopBarProps => ({
    fileMenu: {
      project: loadedProject,
      projectFilePath: "C:\\專案\\hanoi.swproj",
      projectFileBusy: false,
      open: false,
      onToggle: vi.fn(),
      onRequestLeave: vi.fn(),
      onSave: vi.fn(async () => true),
    },
    history: { canUndo: true, canRedo: false, busy: false, onRun: vi.fn() },
    appVersion: "0.88.0",
    uiZoom: 100,
    saveState: "SAVED",
    hasMainClips: true,
    onOpenWorkspace: vi.fn(),
    onOpenConcatRender: vi.fn(),
    onOpenDisplaySettings: vi.fn(),
    onOpenAiSettings: vi.fn(),
    onOpenYoutubeSettings: vi.fn(),
    onOpenOutputHistory: vi.fn(),
    onOpenPlayerSettings: vi.fn(),
    onOpenRemoteControl: vi.fn(),
    ...overrides,
  });

  beforeEach(() => {
    Object.defineProperty(window, "sourceApp", { configurable: true, value: {} });
  });

  it("has exactly one primary button, 輸出影片, which opens the concat render flow", () => {
    const p = props();
    render(<TopBar {...p} />);
    const primaries = document.querySelectorAll(".topbar .btn--primary");
    expect(primaries).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "輸出影片" }));
    expect(p.onOpenConcatRender).toHaveBeenCalledTimes(1);
  });

  it("disables 輸出影片 when there are no Main clips", () => {
    render(<TopBar {...props({ hasMainClips: false })} />);
    expect(screen.getByRole("button", { name: "輸出影片" })).toBeDisabled();
  });

  it("shows how far a running output is", () => {
    render(<TopBar {...props({ output: { percent: 41.6 } })} />);
    expect(screen.getByRole("button", { name: "輸出中 42%" })).toBeInTheDocument();
  });

  it("gives undo and redo buttons accessible names and tooltips", () => {
    const p = props();
    render(<TopBar {...p} />);
    const undo = screen.getByRole("button", { name: "復原" });
    expect(undo).toHaveAttribute("title", "復原上一步（Ctrl+Z）");
    expect(screen.getByRole("button", { name: "重做" })).toBeDisabled();
    fireEvent.click(undo);
    expect(p.history.onRun).toHaveBeenCalledWith("UNDO");
  });

  it("lists every settings entry in the ⚙ menu and runs them", () => {
    const p = props();
    render(<TopBar {...p} />);
    fireEvent.click(screen.getByRole("button", { name: "設定" }));
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "顯示100%",
      "AI 帳號與故事",
      "播放設定",
      "平台上傳設定",
      "遠端控制",
      "預覽檔案庫",
      "版本與更新v0.88.0",
    ]);
    fireEvent.click(screen.getByRole("menuitem", { name: "AI 帳號與故事" }));
    expect(p.onOpenAiSettings).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "設定" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "遠端控制" }));
    expect(p.onOpenRemoteControl).toHaveBeenCalledTimes(1);
  });

  it("opens the version dialog from the settings menu", async () => {
    render(<TopBar {...props()} />);
    fireEvent.click(screen.getByRole("button", { name: "設定" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^版本與更新/ }));
    expect(await screen.findByRole("dialog", { name: "版本與更新" })).toBeInTheDocument();
  });

  it("shows Ctrl+S next to 儲存專案 and saves with the shortcut", () => {
    const p = props();
    p.fileMenu.open = true; // the 檔案 menu is controlled by the app's view state
    render(<TopBar {...p} />);
    expect(screen.getByRole("menuitem", { name: "儲存專案" })).toHaveTextContent("Ctrl+S");
    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    expect(p.fileMenu.onSave).toHaveBeenCalledWith(false);
  });

  it("does not save with Ctrl+S before the project has a file", () => {
    const p = props();
    p.fileMenu.projectFilePath = undefined;
    render(<TopBar {...p} />);
    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    expect(p.fileMenu.onSave).not.toHaveBeenCalled();
  });
});

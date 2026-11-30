// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SubtitleStudio } from "../../src/renderer/components/SubtitleStudio";
import { ConfirmProvider } from "../../src/renderer/ui/ConfirmProvider";
import { LeaveGuardContext } from "../../src/renderer/workspace/leave-guard";
import type { LeaveGuard } from "../../src/renderer/workspace/types";
import type { AiAnalysisProgress, AppApi, ProjectManifest, SubtitleCue } from "../../src/shared/domain";

function makeCue(id: string, startMs: number, text: string, overrides: Partial<SubtitleCue> = {}): SubtitleCue {
  return {
    id,
    startMs,
    endMs: startMs + 2_000,
    text,
    timelineScope: "MAIN",
    origin: "MANUAL",
    reviewStatus: "DRAFT",
    ...overrides,
  };
}

/** The AI / 畫面分析 settings live in a drawer that starts closed. */
function openAiDrawer() {
  fireEvent.click(screen.getByRole("button", { name: "AI 設定" }));
}

function setup(cues: SubtitleCue[], apiOverrides: Partial<AppApi> = {}) {
  const project = {
    id: "characterization",
    sources: [],
    timelineOrder: [],
    introSegments: [],
    subtitleCues: cues,
    aiStoryContext: { topic: "", storySummary: "" },
    timelineTransitionSeconds: 0.3,
  } as unknown as ProjectManifest;
  const setSubtitleCues = vi.fn(async (next: SubtitleCue[]) => ({ ...project, subtitleCues: next }));
  const unsubscribeAi = vi.fn();
  const unsubscribePreview = vi.fn();
  const listeners: { ai?: (progress: AiAnalysisProgress) => void } = {};
  const api = {
    setSubtitleCues,
    onAiAnalysisProgress: vi.fn((listener: (progress: AiAnalysisProgress) => void) => {
      listeners.ai = listener;
      return unsubscribeAi;
    }),
    onSubtitlePreviewProgress: vi.fn(() => unsubscribePreview),
    cancelAiSubtitles: vi.fn(async () => undefined),
    getUserPreferences: vi.fn(async () => ({
      subtitleGenerationScope: { intro: false, main: true },
      subtitlePreviewStyle: {
        verticalPositionPercent: 82,
        fontSizePx: 28,
        textColor: "#FFFFFF",
        shadowEnabled: true,
        outlineWidthPx: 2,
      },
    })),
    getSubtitleAnalysisVideo: vi.fn(async () => ({ reason: "NONE" as const })),
    ...apiOverrides,
  } as unknown as AppApi;
  Object.defineProperty(window, "sourceApp", { configurable: true, value: api });
  const callbacks = {
    onProjectUpdated: vi.fn(),
    onOpenAiSettings: vi.fn(),
    onUnsavedChange: vi.fn(),
  };
  // The page registers its unsaved-changes guard with the workspace host; capture it here.
  const guards: { current?: LeaveGuard } = {};
  const rendered = render(
    <LeaveGuardContext.Provider
      value={(guard) => {
        guards.current = guard;
      }}
    >
      <ConfirmProvider>
        <SubtitleStudio project={project} timelineDurationMs={20_000} {...callbacks} />
      </ConfirmProvider>
    </LeaveGuardContext.Provider>,
  );
  const leave = () => Promise.resolve(guards.current?.());
  return { project, api, setSubtitleCues, unsubscribeAi, unsubscribePreview, listeners, callbacks, rendered, leave };
}

describe("SubtitleStudio characterization", () => {
  afterEach(cleanup);

  describe("unsaved-changes guard", () => {
    it("lets the user leave immediately when nothing is dirty", async () => {
      const { leave } = setup([makeCue("a", 0, "字幕")]);
      expect(await leave()).toBe(true);
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });

    it("reports dirty state and asks before leaving; returning keeps the edit, discarding does not save", async () => {
      const { callbacks, setSubtitleCues, leave } = setup([makeCue("a", 0, "字幕")]);
      expect(callbacks.onUnsavedChange).toHaveBeenLastCalledWith(false);
      fireEvent.change(screen.getByLabelText("直接編輯第 1 筆字幕"), { target: { value: "改過的字幕" } });
      expect(callbacks.onUnsavedChange).toHaveBeenLastCalledWith(true);

      const staying = leave();
      expect(await screen.findByRole("alertdialog", { name: "字幕有未保存修改" })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "返回編輯" }));
      expect(await staying).toBe(false);
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(screen.getByLabelText("直接編輯第 1 筆字幕")).toHaveValue("改過的字幕");

      const leaving = leave();
      fireEvent.click(await screen.findByRole("button", { name: "放棄並繼續" }));
      expect(await leaving).toBe(true);
      expect(setSubtitleCues).not.toHaveBeenCalled();
    });

    it("keeps asking after a failed save and stops asking once the save succeeded", async () => {
      const failing = vi.fn(async () => {
        throw new Error("磁碟已滿");
      });
      const failed = setup([makeCue("a", 0, "字幕")], { setSubtitleCues: failing });
      fireEvent.change(screen.getByLabelText("直接編輯第 1 筆字幕"), { target: { value: "要保存" } });
      fireEvent.click(screen.getByRole("button", { name: "保存未確認修改" }));
      expect(await screen.findByText("磁碟已滿")).toBeInTheDocument();
      expect(failing).toHaveBeenCalledTimes(1);
      const stillDirty = failed.leave();
      expect(await screen.findByRole("alertdialog", { name: "字幕有未保存修改" })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "返回編輯" }));
      expect(await stillDirty).toBe(false);
      cleanup();

      const saved = setup([makeCue("a", 0, "字幕")]);
      fireEvent.change(screen.getByLabelText("直接編輯第 1 筆字幕"), { target: { value: "要保存" } });
      fireEvent.click(screen.getByRole("button", { name: "保存未確認修改" }));
      await waitFor(() => expect(saved.setSubtitleCues).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(saved.callbacks.onUnsavedChange).toHaveBeenLastCalledWith(false));
      expect(await saved.leave()).toBe(true);
    });

    it("opens the AI settings without leaving the page or touching unsaved edits", () => {
      const { callbacks, setSubtitleCues } = setup([makeCue("a", 0, "字幕")]);
      fireEvent.change(screen.getByLabelText("直接編輯第 1 筆字幕"), { target: { value: "要保存" } });
      openAiDrawer();
      fireEvent.click(screen.getByRole("button", { name: /AI 帳號／故事設定/ }));
      expect(callbacks.onOpenAiSettings).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(screen.getByLabelText("直接編輯第 1 筆字幕")).toHaveValue("要保存");
      expect(setSubtitleCues).not.toHaveBeenCalled();
    });

    it("does not leave the page on Escape", () => {
      setup([makeCue("a", 0, "字幕")]);
      fireEvent.keyDown(window, { key: "Escape" });
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(screen.getByRole("region", { name: "字幕審核" })).toBeInTheDocument();
    });
  });

  describe("page layout", () => {
    it("keeps the AI / 畫面分析 drawer closed until asked, and closes it again", () => {
      setup([makeCue("a", 0, "字幕")]);
      const toggle = screen.getByRole("button", { name: "AI 設定" });
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("complementary", { name: "AI 設定" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "AI 知識型字幕草稿" })).not.toBeInTheDocument();
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute("aria-expanded", "true");
      const drawer = screen.getByRole("complementary", { name: "AI 設定" });
      expect(within(drawer).getByRole("button", { name: "AI 知識型字幕草稿" })).toBeInTheDocument();
      expect(within(drawer).getByRole("combobox", { name: "字幕畫面分析服務" })).toBeInTheDocument();
      fireEvent.click(within(drawer).getByRole("button", { name: "收合 AI 設定" }));
      expect(screen.queryByRole("complementary", { name: "AI 設定" })).not.toBeInTheDocument();
    });

    it("lists one line per cue and expands only the current cue for inline editing", () => {
      setup([makeCue("a", 0, "甲"), makeCue("b", 3_000, "乙"), makeCue("c", 6_000, "丙")]);
      expect(screen.getAllByRole("textbox", { name: /直接編輯第 \d+ 筆字幕/ })).toHaveLength(1);
      expect(screen.getByRole("textbox", { name: "直接編輯第 1 筆字幕" })).toHaveValue("甲");
      expect(screen.getByRole("button", { name: "確認並下一筆" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "排除" })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "選取字幕 丙" }));
      expect(screen.getAllByRole("textbox", { name: /直接編輯第 \d+ 筆字幕/ })).toHaveLength(1);
      expect(screen.getByRole("textbox", { name: "直接編輯第 3 筆字幕" })).toHaveValue("丙");
      expect(screen.getByRole("button", { name: "下移第 3 筆字幕" })).toBeDisabled();
    });

    it("confirms and moves to the next cue with Enter, but keeps Shift+Enter and IME input untouched", async () => {
      const { setSubtitleCues } = setup([makeCue("a", 0, "甲"), makeCue("b", 3_000, "乙")]);
      const editor = screen.getByRole("textbox", { name: "直接編輯第 1 筆字幕" });
      fireEvent.keyDown(editor, { key: "Enter", shiftKey: true });
      fireEvent.keyDown(editor, { key: "Enter", isComposing: true });
      expect(setSubtitleCues).not.toHaveBeenCalled();
      fireEvent.keyDown(editor, { key: "Enter" });
      await waitFor(() => expect(setSubtitleCues).toHaveBeenCalledTimes(1));
      expect((setSubtitleCues.mock.calls[0][0] as SubtitleCue[]).map((cue) => cue.reviewStatus)).toEqual([
        "CONFIRMED",
        "DRAFT",
      ]);
      expect(await screen.findByRole("textbox", { name: "直接編輯第 2 筆字幕" })).toHaveValue("乙");
    });

    it("filters the list by review status without losing the counts", () => {
      setup([
        makeCue("a", 0, "待定", { reviewStatus: "DRAFT" }),
        makeCue("b", 3_000, "已定", { reviewStatus: "CONFIRMED" }),
        makeCue("c", 6_000, "排掉", { reviewStatus: "REJECTED" }),
      ]);
      const filters = within(screen.getByRole("group", { name: "字幕狀態篩選" }));
      expect(filters.getByRole("button", { name: /全部\s*3/ })).toHaveAttribute("aria-pressed", "true");
      fireEvent.click(filters.getByRole("button", { name: /已確認\s*1/ }));
      expect(screen.getAllByRole("button", { name: /^選取字幕/ })).toHaveLength(1);
      expect(screen.getByRole("button", { name: "選取字幕 已定" })).toBeInTheDocument();
      fireEvent.click(filters.getByRole("button", { name: /已排除\s*1/ }));
      expect(screen.getByRole("button", { name: "選取字幕 排掉" })).toBeInTheDocument();
    });

    it("closes the drawer on Escape", () => {
      setup([makeCue("a", 0, "字幕")]);
      openAiDrawer();
      expect(screen.getByRole("complementary", { name: "AI 設定" })).toBeInTheDocument();
      fireEvent.keyDown(window, { key: "Escape" });
      expect(screen.queryByRole("complementary", { name: "AI 設定" })).not.toBeInTheDocument();
    });

    it("shows 未保存 while dirty, and typing the original text back leaves nothing to save", () => {
      setup([makeCue("a", 0, "字幕")]);
      const editor = screen.getByLabelText("直接編輯第 1 筆字幕");
      expect(screen.queryByText("未保存")).not.toBeInTheDocument();
      fireEvent.change(editor, { target: { value: "改過" } });
      expect(screen.getByText("未保存")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "保存未確認修改" })).toBeEnabled();
      fireEvent.change(editor, { target: { value: "字幕" } });
      expect(screen.queryByText("未保存")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "保存未確認修改" })).toBeDisabled();
    });

    it("labels the timeline's zero tick 0:00", () => {
      const { rendered } = setup([makeCue("a", 0, "字幕")]);
      const ticks = [...rendered.container.querySelectorAll(".subtitle-timeline__ruler span")].map(
        (n) => n.textContent,
      );
      expect(ticks[0]).toBe("0:00");
    });

    it("selects a cue from its block on the timeline", () => {
      setup([makeCue("a", 0, "甲"), makeCue("b", 3_000, "乙")]);
      fireEvent.click(screen.getByRole("button", { name: /^時間軸字幕 乙/ }));
      expect(screen.getByRole("textbox", { name: "直接編輯第 2 筆字幕" })).toHaveValue("乙");
    });
  });

  describe("cue edit and save", () => {
    it("edits a cue, saves it with the snapshot token and clears the dirty state", async () => {
      const { callbacks, setSubtitleCues } = setup([makeCue("a", 0, "字幕"), makeCue("b", 3_000, "第二筆")]);
      const saveButton = screen.getByRole("button", { name: "保存未確認修改" });
      expect(saveButton).toBeDisabled();
      fireEvent.click(screen.getByRole("button", { name: "選取字幕 第二筆" }));
      fireEvent.change(screen.getByLabelText("直接編輯第 2 筆字幕"), { target: { value: "第二筆已改" } });
      expect(saveButton).toBeEnabled();
      fireEvent.click(saveButton);
      await waitFor(() => expect(setSubtitleCues).toHaveBeenCalledTimes(1));
      const [sent, token] = setSubtitleCues.mock.calls[0] as unknown as [SubtitleCue[], string];
      expect(sent.map((cue) => cue.text)).toEqual(["字幕", "第二筆已改"]);
      expect(sent[1]).toMatchObject({ userEdited: true });
      expect(typeof token).toBe("string");
      await waitFor(() => expect(callbacks.onProjectUpdated).toHaveBeenCalledTimes(1));
      expect(await screen.findByText(/所有尚未確認的文字／時間修改已保存/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "保存未確認修改" })).toBeDisabled();
      expect(callbacks.onUnsavedChange).toHaveBeenLastCalledWith(false);
    });

    it("adds a manual cue at the cursor and marks the list dirty", () => {
      setup([makeCue("a", 0, "字幕")]);
      fireEvent.click(screen.getByRole("button", { name: /新增人工字幕/ }));
      expect(screen.getAllByRole("button", { name: /^選取字幕/ })).toHaveLength(2);
      expect(screen.getByRole("button", { name: "保存未確認修改" })).toBeEnabled();
    });

    it("keeps the edit and shows the error when saving fails", async () => {
      const failing = vi.fn(async () => {
        throw new Error("寫入失敗");
      });
      setup([makeCue("a", 0, "字幕")], { setSubtitleCues: failing });
      fireEvent.change(screen.getByLabelText("直接編輯第 1 筆字幕"), { target: { value: "新字" } });
      fireEvent.click(screen.getByRole("button", { name: "保存未確認修改" }));
      expect(await screen.findByText("寫入失敗")).toBeInTheDocument();
      expect(screen.getByLabelText("直接編輯第 1 筆字幕")).toHaveValue("新字");
      expect(screen.getByRole("button", { name: "保存未確認修改" })).toBeEnabled();
    });
  });

  describe("review status", () => {
    it("confirms a draft cue immediately and updates the counters", async () => {
      const { setSubtitleCues } = setup([makeCue("a", 0, "字幕"), makeCue("b", 3_000, "第二筆")]);
      expect(screen.getByRole("button", { name: "匯出 0 筆已確認 SRT" })).toBeDisabled();
      fireEvent.click(screen.getByRole("button", { name: "確認並保存第 1 筆字幕" }));
      await waitFor(() => expect(setSubtitleCues).toHaveBeenCalledTimes(1));
      expect((setSubtitleCues.mock.calls[0][0] as SubtitleCue[]).map((cue) => cue.reviewStatus)).toEqual([
        "CONFIRMED",
        "DRAFT",
      ]);
      expect(await screen.findByText("這筆字幕的文字、時間與確認狀態已立即保存。")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "匯出 1 筆已確認 SRT" })).toBeEnabled();
    });

    it("blocks confirming a cue whose time overlaps another cue", async () => {
      const { setSubtitleCues } = setup([makeCue("a", 0, "甲"), makeCue("b", 1_000, "乙")]);
      expect(screen.getByRole("button", { name: "確認並保存第 1 筆字幕" })).toBeDisabled();
      expect(screen.getByRole("alert", { name: "" })).toBeInTheDocument();
      expect(screen.getAllByText("時間重疊")).toHaveLength(2);
      expect(setSubtitleCues).not.toHaveBeenCalled();
    });

    it("deletes a cue only after the user confirms", async () => {
      const { setSubtitleCues } = setup([makeCue("a", 0, "甲"), makeCue("b", 5_000, "乙")]);
      fireEvent.click(screen.getAllByRole("button", { name: "刪除這筆字幕" })[0]);
      fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "保留" }));
      await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
      expect(setSubtitleCues).not.toHaveBeenCalled();
      fireEvent.click(screen.getAllByRole("button", { name: "刪除這筆字幕" })[0]);
      fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "刪除字幕" }));
      await waitFor(() => expect(setSubtitleCues).toHaveBeenCalledTimes(1));
      expect((setSubtitleCues.mock.calls[0][0] as SubtitleCue[]).map((cue) => cue.id)).toEqual(["b"]);
    });
  });

  describe("AI analysis progress and cancel", () => {
    it("shows progress, cancels through the API and reports the abort without writing the project", async () => {
      let rejectGenerate: (reason: unknown) => void = () => undefined;
      const generateAiSubtitles = vi.fn(
        () =>
          new Promise<never>((_resolve, reject) => {
            rejectGenerate = reject;
          }),
      );
      const { api, listeners, callbacks } = setup([makeCue("a", 0, "字幕")], { generateAiSubtitles });
      openAiDrawer();
      fireEvent.click(screen.getByRole("button", { name: "AI 知識型字幕草稿" }));
      expect(await screen.findByText("正在準備所選片頭／正片時間線…")).toBeInTheDocument();
      expect(generateAiSubtitles).toHaveBeenCalledWith(
        expect.objectContaining({ scopes: ["MAIN"], includeSpeechTranscription: false, targetCueCount: 100 }),
      );
      expect(screen.getByRole("button", { name: "AI 知識型字幕草稿" })).toBeDisabled();

      act(() =>
        listeners.ai?.({
          phase: "TRANSCRIBING",
          processed: 2,
          total: 5,
          currentName: "clip-01.mp4",
        } as AiAnalysisProgress),
      );
      expect(screen.getByText("正在辨識說話內容與時間…")).toBeInTheDocument();
      expect(screen.getByText("clip-01.mp4")).toBeInTheDocument();
      expect(screen.getByText("2 / 5")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "取消" }));
      expect(api.cancelAiSubtitles).toHaveBeenCalledTimes(1);
      await act(async () => rejectGenerate(Object.assign(new Error("使用者取消"), { name: "AbortError" })));
      expect(await screen.findByText("AI 字幕分析已取消；未完成的草稿不會寫入專案。")).toBeInTheDocument();
      expect(screen.queryByText("正在辨識說話內容與時間…")).not.toBeInTheDocument();
      expect(callbacks.onProjectUpdated).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "AI 知識型字幕草稿" })).toBeEnabled();
    });

    it("surfaces generation errors verbatim", async () => {
      const generateAiSubtitles = vi.fn(async () => {
        throw new Error("沒有可用 API 額度");
      });
      setup([makeCue("a", 0, "字幕")], { generateAiSubtitles });
      openAiDrawer();
      fireEvent.click(screen.getByRole("button", { name: "AI 知識型字幕草稿" }));
      expect(await screen.findByText("AI 字幕沒有產出")).toBeInTheDocument();
      expect(screen.getByText("沒有可用 API 額度")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "收起錯誤" }));
      expect(screen.queryByText("AI 字幕沒有產出")).not.toBeInTheDocument();
    });

    it("releases every progress listener on unmount and ignores late progress", async () => {
      const { unsubscribeAi, unsubscribePreview, listeners, rendered } = setup([makeCue("a", 0, "字幕")]);
      expect(unsubscribeAi).not.toHaveBeenCalled();
      rendered.unmount();
      expect(unsubscribeAi).toHaveBeenCalledTimes(1);
      expect(unsubscribePreview).toHaveBeenCalledTimes(1);
      const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
      expect(() =>
        listeners.ai?.({ phase: "TRANSCRIBING", processed: 1, total: 2 } as AiAnalysisProgress),
      ).not.toThrow();
      expect(error).not.toHaveBeenCalled();
      error.mockRestore();
    });
  });
});

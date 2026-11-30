import { useCallback, useEffect, useState } from "react";
import type { ProjectHistoryState } from "../../shared/domain";
import { activeModal } from "../modal-focus";
import { errorMessage } from "./types";
import type { ProjectStore } from "./useProjectStore";

interface UndoRedoOptions {
  store: ProjectStore;
  /** Closes dialogs only: undo/redo never leaves or closes the open page. */
  closeDialogs(): void;
  /** Asks the open page's unsaved-changes guard; false = stay and skip the undo. */
  confirmLeavePage(): true | Promise<boolean>;
  setNotice(value: string | undefined): void;
  setError(value: string | undefined): void;
}

/** Project undo/redo: availability, the running restore, and the Ctrl+Z / Ctrl+Y shortcuts. */
export function useUndoRedo({ store, closeDialogs, confirmLeavePage, setNotice, setError }: UndoRedoOptions) {
  const { project, renderEpoch, isCurrent, setProject } = store;
  const [historyState, setHistoryState] = useState<ProjectHistoryState>({
    canUndo: false,
    canRedo: false,
    undoCount: 0,
    redoCount: 0,
  });
  const [historyBusy, setHistoryBusy] = useState(false);

  useEffect(() => {
    if (!project) return;
    void window.sourceApp
      .getProjectHistoryState()
      .then((state) => {
        if (isCurrent()) setHistoryState(state);
      })
      .catch(() => undefined);
  }, [project]);

  const runHistory = useCallback(
    async (direction: "UNDO" | "REDO") => {
      if (historyBusy) return;
      const allowed = confirmLeavePage();
      if (allowed !== true && !(await allowed)) return;
      setHistoryBusy(true);
      setError(undefined);
      setNotice(undefined);
      try {
        const restored =
          direction === "UNDO" ? await window.sourceApp.undoProject() : await window.sourceApp.redoProject();
        if (!isCurrent()) return;
        closeDialogs();
        setProject(restored);
        setNotice(
          direction === "UNDO"
            ? "已復原上一步專案修改；來源媒體未受影響。"
            : "已重做下一步專案修改；來源媒體未受影響。",
        );
        const nextHistory = await window.sourceApp.getProjectHistoryState();
        if (isCurrent()) setHistoryState(nextHistory);
      } catch (reason) {
        if (isCurrent()) setError(errorMessage(reason));
      } finally {
        if (isCurrent()) setHistoryBusy(false);
      }
    },
    [historyBusy, renderEpoch, setProject],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.altKey || event.metaKey || activeModal()) return;
      const target = event.target as HTMLElement | null;
      if (target?.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target?.tagName ?? "")) return;
      const key = event.key.toLowerCase();
      const direction = key === "y" || (key === "z" && event.shiftKey) ? "REDO" : key === "z" ? "UNDO" : undefined;
      if (!direction) return;
      event.preventDefault();
      const available = direction === "UNDO" ? historyState.canUndo : historyState.canRedo;
      if (available) void runHistory(direction);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [historyState, runHistory]);

  return { historyState, historyBusy, setHistoryBusy, runHistory };
}

import { useState } from "react";
import type { ProjectChangedEvent, ProjectManifest } from "../../shared/domain";
import { hasUnsavedUserEdits } from "../../shared/unsaved-edits";
import { errorMessage, type LeaveAction } from "./types";
import type { ProjectStore } from "./useProjectStore";

interface ProjectFilesOptions {
  store: ProjectStore;
  closeProjectViews(): void;
  /** Open page's unsaved-changes guard; false aborts the project switch. */
  confirmLeavePage(): true | Promise<boolean>;
  setShowFileMenu(show: boolean): void;
  resetImport(): void;
  setNotice(value: string | undefined): void;
  /** Marks a notice that must not go away by itself. */
  setLastingNotice(value: string): void;
  setError(value: string | undefined): void;
}

/** Save / Save As / New / Open plus the unnamed-project leave guard. */
export function useProjectFiles({
  store,
  closeProjectViews,
  confirmLeavePage,
  setShowFileMenu,
  resetImport,
  setNotice,
  setLastingNotice,
  setError,
}: ProjectFilesOptions) {
  const {
    project,
    projectFilePath,
    activeEpoch,
    activeProjectIdRef,
    activeFileOperation,
    lastProjectEvent,
    setProjectState,
    setProjectFilePath,
    setSaveState,
    setSavedAt,
  } = store;
  const [projectFileBusy, setProjectFileBusy] = useState(false);
  const [leaveAction, setLeaveAction] = useState<LeaveAction>();

  const adoptProjectResult = (
    updated: ProjectManifest,
    replaced: boolean,
    startedAt: number,
    eventAtStart: ProjectChangedEvent | undefined,
  ) => {
    const event = lastProjectEvent.current;
    const matchingEvent =
      event !== undefined &&
      event !== eventAtStart &&
      event.projectId === updated.id &&
      event.updatedAt === updated.updatedAt &&
      JSON.stringify(event.project) === JSON.stringify(updated);
    if (activeEpoch.current !== startedAt) {
      // The main process normally broadcasts a replacement before its invoke
      // resolves. Accept only that exact, single matching event, not A→B→A
      // (or an unrelated later edit in the reopened project).
      return Boolean(replaced && activeEpoch.current === startedAt + 1 && matchingEvent);
    }
    if (event !== eventAtStart && !matchingEvent) return false;
    if (replaced) {
      activeEpoch.current += 1;
      resetImport();
    }
    activeProjectIdRef.current = updated.id;
    setProjectState(updated);
    return true;
  };

  /** Resolves true only when a project file was actually written (false on cancel or error). */
  const saveProjectFile = async (saveAs: boolean): Promise<boolean> => {
    if (activeFileOperation.current) return false;
    const operation = {};
    activeFileOperation.current = operation;
    const startedAt = activeEpoch.current;
    const eventAtStart = lastProjectEvent.current;
    setProjectFileBusy(true);
    setSaveState("SAVING");
    setError(undefined);
    setShowFileMenu(false);
    try {
      const result = saveAs ? await window.sourceApp.saveProjectAs() : await window.sourceApp.saveProject();
      if (!result) {
        if (activeEpoch.current === startedAt) setSaveState("SAVED");
        return false;
      }
      if (!adoptProjectResult(result.project, saveAs, startedAt, eventAtStart)) {
        if (activeEpoch.current === startedAt) setSaveState("SAVED");
        return false;
      }
      setProjectFilePath(result.filePath);
      setSaveState("SAVED");
      setSavedAt(result.project.updatedAt);
      setNotice(`專案「${result.project.name}」已安全儲存。來源媒體與 cache 未複製或修改。`);
      return true;
    } catch (reason) {
      if (activeEpoch.current === startedAt) {
        setSaveState("ERROR");
        setError(errorMessage(reason));
      }
      return false;
    } finally {
      if (activeFileOperation.current === operation) {
        activeFileOperation.current = undefined;
        setProjectFileBusy(false);
      }
    }
  };

  const createNewProject = async () => {
    if (activeFileOperation.current) return;
    const operation = {};
    activeFileOperation.current = operation;
    const startedAt = activeEpoch.current;
    const eventAtStart = lastProjectEvent.current;
    setProjectFileBusy(true);
    setError(undefined);
    setShowFileMenu(false);
    setLeaveAction(undefined);
    try {
      const result = await window.sourceApp.newProject();
      if (!adoptProjectResult(result.project, true, startedAt, eventAtStart)) return;
      closeProjectViews();
      setProjectFilePath(undefined);
      setSaveState("SAVED");
      setSavedAt(result.project.updatedAt);
      setNotice("已建立新專案。完成後請用「另存專案…」命名儲存；原專案檔未變更。");
    } catch (reason) {
      if (activeEpoch.current === startedAt) setError(errorMessage(reason));
    } finally {
      if (activeFileOperation.current === operation) {
        activeFileOperation.current = undefined;
        setProjectFileBusy(false);
      }
    }
  };

  const openProjectFile = async (fromBackup = false) => {
    if (activeFileOperation.current) return;
    const operation = {};
    activeFileOperation.current = operation;
    const startedAt = activeEpoch.current;
    const eventAtStart = lastProjectEvent.current;
    setProjectFileBusy(true);
    setError(undefined);
    setShowFileMenu(false);
    setLeaveAction(undefined);
    try {
      const result = fromBackup ? await window.sourceApp.openProjectBackup() : await window.sourceApp.openProject();
      if (!result) return;
      if (!adoptProjectResult(result.project, true, startedAt, eventAtStart)) return;
      closeProjectViews();
      setProjectFilePath(result.filePath);
      const backupNotice = "backupNotice" in result ? result.backupNotice : undefined;
      const message = fromBackup
        ? `已從自動備份開啟「${result.project.name}」。原本的專案檔沒有改動；確認內容後請用「另存專案…」儲存。`
        : `已開啟專案「${result.project.name}」；來源檔仍以唯讀引用。${backupNotice ? ` ${backupNotice}` : ""}`;
      setNotice(message);
      if (fromBackup || backupNotice) setLastingNotice(message);
    } catch (reason) {
      if (activeEpoch.current === startedAt) setError(errorMessage(reason));
    } finally {
      if (activeFileOperation.current === operation) {
        activeFileOperation.current = undefined;
        setProjectFileBusy(false);
      }
    }
  };

  const leaveTo = (action: LeaveAction | undefined) =>
    action === "OPEN" || action === "OPEN_BACKUP" ? openProjectFile(action === "OPEN_BACKUP") : createNewProject();

  /** New and Open share one guard: a project whose edits are in no project file is only left after save, discard, or cancel. */
  const requestLeaveProject = async (action: LeaveAction) => {
    if (activeFileOperation.current) return;
    setShowFileMenu(false);
    const pageAllows = confirmLeavePage();
    if (pageAllows !== true && !(await pageAllows)) return;
    const { notWrittenBack } = await window.sourceApp.getProjectFileState();
    if (project && (notWrittenBack || (!projectFilePath && hasUnsavedUserEdits(project)))) setLeaveAction(action);
    else await leaveTo(action);
  };

  const saveThenLeaveProject = async () => {
    const action = leaveAction;
    setLeaveAction(undefined);
    if (!action || !(await saveProjectFile(true))) return;
    await leaveTo(action);
  };

  const discardAndLeaveProject = () => leaveTo(leaveAction);

  return {
    projectFileBusy,
    leaveAction,
    setLeaveAction,
    saveProjectFile,
    requestLeaveProject,
    saveThenLeaveProject,
    discardAndLeaveProject,
  };
}

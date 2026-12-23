import { useEffect, useState } from "react";
import type { AppInfo, UserPreferences, ViewMode } from "../../shared/domain";
import { errorMessage } from "./types";
import type { ProjectStore } from "./useProjectStore";

interface ProjectSyncOptions {
  store: ProjectStore;
  setNotice(value: string | undefined): void;
  /** Marks a notice that must not go away by itself. */
  setLastingNotice(value: string): void;
  setError(value: string | undefined): void;
  setViewMode(mode: ViewMode): void;
  setRenderDefaults(defaults: UserPreferences["renderDefaults"]): void;
  /** Called when main announces a different project (or generation) so all project-scoped UI state resets. */
  onProjectSwitched(): void;
}

/**
 * Initial project restore plus main-process project change notifications.
 * A change for a different project/generation bumps the epoch, which makes
 * every in-flight async result of the previous project harmless.
 */
export function useProjectSync({
  store,
  setNotice,
  setLastingNotice,
  setError,
  setViewMode,
  setRenderDefaults,
  onProjectSwitched,
}: ProjectSyncOptions) {
  const {
    activeEpoch,
    activeProjectIdRef,
    serverGeneration,
    lastProjectEvent,
    setProjectState,
    setProjectFilePath,
    setSaveState,
    setSavedAt,
  } = store;
  const [appInfo, setAppInfo] = useState<AppInfo>();

  useEffect(() => {
    void Promise.all([
      window.sourceApp.getProject(),
      window.sourceApp.getProjectFileState(),
      window.sourceApp.getAppInfo(),
      window.sourceApp.getUserPreferences(),
    ])
      .then(([restored, fileState, info, preferences]) => {
        // Ignore a stale initial snapshot if a project-change event arrived first.
        if (activeEpoch.current === 0 && (!activeProjectIdRef.current || activeProjectIdRef.current === restored.id)) {
          activeProjectIdRef.current = restored.id;
          setProjectState(restored);
          setProjectFilePath(fileState.filePath);
          if (fileState.recoveryNotice) {
            setNotice(fileState.recoveryNotice);
            setLastingNotice(fileState.recoveryNotice);
          }
        }
        setAppInfo(info);
        setViewMode(preferences.viewMode);
        setRenderDefaults(preferences.renderDefaults);
      })
      .catch((reason: unknown) => {
        setError(errorMessage(reason));
      });
  }, []);

  useEffect(() => {
    if (!window.sourceApp.onProjectChanged) return;
    const offProjectChanged = window.sourceApp.onProjectChanged((change) => {
      if (
        change.generation !== undefined &&
        serverGeneration.current !== undefined &&
        change.generation < serverGeneration.current
      )
        return;
      if (
        activeProjectIdRef.current !== change.projectId ||
        (change.generation !== undefined &&
          serverGeneration.current !== undefined &&
          change.generation !== serverGeneration.current)
      ) {
        activeEpoch.current += 1;
        activeProjectIdRef.current = change.projectId;
        onProjectSwitched();
      }
      serverGeneration.current = change.generation;
      lastProjectEvent.current = change;
      setProjectState(structuredClone(change.project));
      setProjectFilePath(change.filePath);
      setSaveState("SAVED");
      setSavedAt(change.updatedAt);
    });
    return () => offProjectChanged?.();
  }, []);

  return { appInfo };
}

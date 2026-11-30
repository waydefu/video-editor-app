import { useCallback, useRef, useState } from "react";
import type { ProjectChangedEvent, ProjectManifest } from "../../shared/domain";
import type { SaveState } from "./types";

/**
 * The project document the whole window shows, plus the epoch bookkeeping that
 * keeps late async results (import, save, undo...) from landing in a project
 * that is no longer active.
 */
export function useProjectStore() {
  const [project, setProjectState] = useState<ProjectManifest>();
  const [projectFilePath, setProjectFilePath] = useState<string>();
  const [saveState, setSaveState] = useState<SaveState>("SAVED");
  const [savedAt, setSavedAt] = useState<string>();
  const activeProjectIdRef = useRef<string | undefined>(undefined);
  // The generation is independent of the project ID: A → B → A can reopen the same manifest.
  const activeEpoch = useRef(0);
  const serverGeneration = useRef<number | undefined>(undefined);
  const lastProjectEvent = useRef<ProjectChangedEvent | undefined>(undefined);
  const activeFileOperation = useRef<object | undefined>(undefined);
  const activeImport = useRef<object | undefined>(undefined);
  const renderEpoch = activeEpoch.current;
  const isCurrent = () => activeEpoch.current === renderEpoch;
  const setProject = useCallback(
    (updated: React.SetStateAction<ProjectManifest | undefined>) => {
      if (activeEpoch.current !== renderEpoch) return;
      if (
        typeof updated !== "function" &&
        updated &&
        activeProjectIdRef.current &&
        updated.id !== activeProjectIdRef.current
      )
        return;
      setProjectState(updated);
    },
    [renderEpoch],
  );

  return {
    project,
    setProjectState,
    setProject,
    projectFilePath,
    setProjectFilePath,
    saveState,
    setSaveState,
    savedAt,
    setSavedAt,
    activeProjectIdRef,
    activeEpoch,
    serverGeneration,
    lastProjectEvent,
    activeFileOperation,
    activeImport,
    renderEpoch,
    isCurrent,
  };
}

export type ProjectStore = ReturnType<typeof useProjectStore>;

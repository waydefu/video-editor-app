import { useEffect, useState } from "react";
import type { ImportProgress } from "../../shared/domain";
import { errorMessage } from "./types";
import type { ProjectStore } from "./useProjectStore";

interface ImportFlowOptions {
  store: ProjectStore;
  setNotice(value: string | undefined): void;
  setError(value: string | undefined): void;
  setPlacementQueue(ids: string[]): void;
}

/** File/folder import: busy flag, live progress from main, and the epoch-guarded result handling. */
export function useImportFlow({ store, setNotice, setError, setPlacementQueue }: ImportFlowOptions) {
  const { activeImport, activeProjectIdRef, serverGeneration, isCurrent, setProject } = store;
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<ImportProgress>();

  useEffect(() => {
    // Test doubles may return nothing; real preload always returns this listener's unsubscribe.
    const offImportProgress = window.sourceApp.onImportProgress((value) => {
      if (
        activeImport.current &&
        (!value.projectId || value.projectId === activeProjectIdRef.current) &&
        (value.generation === undefined ||
          serverGeneration.current === undefined ||
          value.generation === serverGeneration.current)
      )
        setProgress(value);
    });
    return () => offImportProgress?.();
  }, []);

  /** Drops the running import (a different project became active) and clears its UI. */
  const resetImport = () => {
    activeImport.current = undefined;
    setProgress(undefined);
    setBusy(false);
  };

  const runImport = async (mode: "FILES" | "FOLDER") => {
    const job = {};
    activeImport.current = job;
    const ownsImport = () => isCurrent() && activeImport.current === job;
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    setProgress({ phase: "DISCOVERING", discovered: 0, processed: 0 });
    try {
      const result = mode === "FILES" ? await window.sourceApp.chooseFiles() : await window.sourceApp.chooseFolder();
      if (!ownsImport() || (activeProjectIdRef.current && result.project.id !== activeProjectIdRef.current)) return;
      setProject(result.project);
      setPlacementQueue(result.addedAssetIds.filter((id) => result.project.pendingAssetIds.includes(id)));
      if (!result.cancelled) {
        setNotice(
          `已加入 ${result.addedCount} 項${result.duplicateCount ? `，略過 ${result.duplicateCount} 個重複項目` : ""}${
            result.unsupportedCount ? `，略過 ${result.unsupportedCount} 個不支援檔案` : ""
          }。`,
        );
        if (result.errors.length) setError(result.errors.join("\n"));
      }
    } catch (reason) {
      if (ownsImport()) setError(errorMessage(reason));
    } finally {
      if (ownsImport()) {
        activeImport.current = undefined;
        setBusy(false);
        setProgress(undefined);
      }
    }
  };

  return { busy, progress, runImport, resetImport };
}

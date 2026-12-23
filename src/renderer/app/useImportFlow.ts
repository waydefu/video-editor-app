import { useEffect, useState } from "react";
import type { ImportProgress, ImportResult } from "../../shared/domain";
import { musicImportSummary } from "../format";
import { errorMessage } from "./types";
import type { ProjectStore } from "./useProjectStore";

interface ImportFlowOptions {
  store: ProjectStore;
  setNotice(value: string | undefined): void;
  setError(value: string | undefined): void;
  setPlacementQueue(ids: string[]): void;
}

const importSummary = (result: ImportResult) =>
  `已加入 ${result.addedCount} 項${result.duplicateCount ? `，略過 ${result.duplicateCount} 個重複項目` : ""}${
    result.unsupportedCount ? `，略過 ${result.unsupportedCount} 個不支援檔案` : ""
  }`;

/** File/folder import (picked or dragged in): busy flag, live progress from main, and the epoch-guarded result handling. */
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

  const runImport = async (from: "FILES" | "FOLDER" | readonly File[]) => {
    const job = {};
    activeImport.current = job;
    const ownsImport = () => isCurrent() && activeImport.current === job;
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    setProgress({ phase: "DISCOVERING", discovered: 0, processed: 0 });
    try {
      if (typeof from !== "string") {
        const dropped = await window.sourceApp.importDropped?.(from);
        if (
          !dropped ||
          !ownsImport() ||
          (activeProjectIdRef.current && dropped.project.id !== activeProjectIdRef.current)
        )
          return;
        setProject(dropped.project);
        setPlacementQueue(
          (dropped.media?.addedAssetIds ?? []).filter((id) => dropped.project.pendingAssetIds.includes(id)),
        );
        const parts = [
          dropped.media && importSummary(dropped.media),
          dropped.music && musicImportSummary(dropped.music),
        ].filter(Boolean);
        if (parts.length) setNotice(`${parts.join("；")}。`);
        if (dropped.errors.length) setError(dropped.errors.join("\n"));
        return;
      }
      const result = from === "FILES" ? await window.sourceApp.chooseFiles() : await window.sourceApp.chooseFolder();
      if (!ownsImport() || (activeProjectIdRef.current && result.project.id !== activeProjectIdRef.current)) return;
      setProject(result.project);
      setPlacementQueue(result.addedAssetIds.filter((id) => result.project.pendingAssetIds.includes(id)));
      if (!result.cancelled) {
        setNotice(`${importSummary(result)}。`);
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

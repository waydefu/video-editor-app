import { useCallback, useState } from "react";
import type { SortMode, UserPreferences, ViewMode } from "../../shared/domain";
import { errorMessage } from "./types";
import type { ProjectStore } from "./useProjectStore";

/**
 * Source-list preferences: grid/list view mode, sort mode, and the render
 * defaults that drive the grid's output-time estimates.
 */
export function useSourceListControls({
  store,
  setError,
}: {
  store: ProjectStore;
  setError(value: string | undefined): void;
}) {
  const { isCurrent, setProject } = store;
  const [viewMode, setViewMode] = useState<ViewMode>("GRID");
  const [renderDefaults, setRenderDefaults] = useState<UserPreferences["renderDefaults"]>();

  const refreshRenderDefaults = useCallback(() => {
    void window.sourceApp
      .getUserPreferences()
      .then((preferences) => setRenderDefaults(preferences.renderDefaults))
      .catch(() => undefined);
  }, []);

  const changeSort = async (sortMode: SortMode) => {
    setError(undefined);
    try {
      setProject(await window.sourceApp.setSortMode(sortMode));
    } catch (reason) {
      if (!isCurrent()) return;
      setError(errorMessage(reason));
    }
  };

  const changeViewMode = async (next: ViewMode) => {
    const previous = viewMode;
    setViewMode(next);
    setError(undefined);
    try {
      await window.sourceApp.updateUserPreferences({ viewMode: next });
    } catch (reason) {
      setViewMode(previous);
      setError(errorMessage(reason));
    }
  };

  return {
    viewMode,
    setViewMode,
    renderDefaults,
    setRenderDefaults,
    refreshRenderDefaults,
    changeSort,
    changeViewMode,
  };
}

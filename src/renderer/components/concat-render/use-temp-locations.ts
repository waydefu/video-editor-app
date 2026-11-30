import { useEffect, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { RenderTempLocationConfig, RenderTempLocationStatus } from "../../../shared/domain";
import type { RenderTempApi } from "./api-types";
import { GIB } from "./constants";

/** User-configured render TEMP locations, their live capacity, and the job-location choice. */
export function useTempLocations({ setError }: { setError: Dispatch<SetStateAction<string | undefined>> }) {
  const [renderTempRefreshKey, setRenderTempRefreshKey] = useState(0);
  const [tempLocations, setTempLocations] = useState<RenderTempLocationConfig[]>([]);
  const [tempLocationStatuses, setTempLocationStatuses] = useState<RenderTempLocationStatus[]>([]);
  const [tempLocationSelection, setTempLocationSelection] = useState<"AUTO" | "PRIMARY" | "FALLBACK">("AUTO");

  useEffect(() => {
    const api = window.sourceApp as RenderTempApi;
    let active = true;
    if (typeof api.listRenderTempLocations === "function") {
      void api
        .listRenderTempLocations()
        .then((statuses) => {
          if (active) setTempLocationStatuses(statuses);
        })
        .catch((reason: unknown) => {
          if (active) setError(reason instanceof Error ? reason.message : String(reason));
        });
    }
    return () => {
      active = false;
    };
  }, [renderTempRefreshKey]);

  const saveTempLocations = async (next: RenderTempLocationConfig[]) => {
    const api = window.sourceApp as RenderTempApi;
    try {
      const saved = await api.setRenderTempLocations(next);
      setTempLocations(saved);
      setRenderTempRefreshKey((value) => value + 1);
      setError(undefined);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const changeTempReserve = (id: string, value: string) => {
    const reserveGiB = Number(value);
    if (!Number.isFinite(reserveGiB) || reserveGiB < 0 || reserveGiB > 1024) return;
    const next = tempLocations.map((item) =>
      item.id === id ? { ...item, reserveBytes: Math.round(reserveGiB * GIB) } : item,
    );
    setTempLocations(next);
    void saveTempLocations(next);
  };

  const addTempLocation = async () => {
    const api = window.sourceApp as RenderTempApi;
    try {
      const selected = await api.chooseRenderTempLocation();
      if (!selected) return;
      const next: RenderTempLocationConfig[] = [
        ...tempLocations,
        {
          id: `temp-${Date.now()}`,
          path: selected.path,
          role: tempLocations.some((item) => item.role === "PRIMARY") ? "FALLBACK" : "PRIMARY",
          enabled: true,
          allowFallback: true,
        },
      ];
      await saveTempLocations(next);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const chooseTempLocation = async (id: string) => {
    const api = window.sourceApp as RenderTempApi;
    try {
      const selected = await api.chooseRenderTempLocation();
      if (!selected) return;
      await saveTempLocations(tempLocations.map((item) => (item.id === id ? { ...item, path: selected.path } : item)));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const moveTempLocation = (index: number, delta: -1 | 1) => {
    const next = [...tempLocations];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target]!, next[index]!];
    void saveTempLocations(
      next.map((item, position) => ({
        ...item,
        role: position === 0 ? "PRIMARY" : "FALLBACK",
      })),
    );
  };

  const changeTempSelection = (selection: "AUTO" | "PRIMARY" | "FALLBACK") => {
    setTempLocationSelection(selection);
    void window.sourceApp
      .updateUserPreferences({ renderDefaults: { tempLocationSelection: selection } })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)));
  };

  const setAutoFallback = (enabled: boolean) => {
    void saveTempLocations(
      tempLocations.map((item) => (item.role === "FALLBACK" ? { ...item, allowFallback: enabled } : item)),
    );
  };

  return {
    renderTempRefreshKey,
    tempLocations,
    setTempLocations,
    tempLocationStatuses,
    setTempLocationStatuses,
    tempLocationSelection,
    setTempLocationSelection,
    saveTempLocations,
    changeTempReserve,
    addTempLocation,
    chooseTempLocation,
    moveTempLocation,
    changeTempSelection,
    setAutoFallback,
  };
}

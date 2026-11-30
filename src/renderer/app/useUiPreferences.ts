import { useCallback, useEffect, useState } from "react";
import {
  applyGridOutputIncludeIntro,
  applyGridOutputTimesVisible,
  applyUiTextSize,
  applyUiZoom,
  readGridOutputIncludeIntro,
  readGridOutputTimesVisible,
  readUiTextSize,
  readUiZoom,
  stepUiZoom,
  type UiTextSize,
  type UiZoomPercent,
} from "../ui-preferences";

/** Per-window display preferences (text size, zoom, grid output-time labels) and the Ctrl wheel/key zoom. */
export function useUiPreferences() {
  const [uiTextSize, setUiTextSize] = useState<UiTextSize>(() => readUiTextSize());
  const [uiZoom, setUiZoom] = useState<UiZoomPercent>(() => readUiZoom());
  const [showGridOutputTimes, setShowGridOutputTimes] = useState<boolean>(() => readGridOutputTimesVisible());
  const [gridOutputIncludeIntro, setGridOutputIncludeIntro] = useState<boolean>(() => readGridOutputIncludeIntro());

  useEffect(() => applyUiTextSize(uiTextSize), [uiTextSize]);
  useEffect(() => applyUiZoom(uiZoom), [uiZoom]);

  const changeUiZoom = useCallback((direction: -1 | 1) => {
    setUiZoom((current) => stepUiZoom(current, direction));
  }, []);

  useEffect(() => {
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey || event.altKey || event.metaKey) return;
      event.preventDefault();
      changeUiZoom(event.deltaY < 0 ? 1 : -1);
    };
    const onZoomKey = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.altKey || event.metaKey) return;
      const zoomIn = event.key === "ArrowUp" || event.key === "+" || event.key === "=";
      const zoomOut = event.key === "ArrowDown" || event.key === "-" || event.key === "_";
      if (!zoomIn && !zoomOut && event.key !== "0") return;
      event.preventDefault();
      if (event.key === "0") setUiZoom(100);
      else changeUiZoom(zoomIn ? 1 : -1);
    };
    window.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onZoomKey);
    return () => {
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onZoomKey);
    };
  }, [changeUiZoom]);

  const changeShowGridOutputTimes = (visible: boolean) => {
    applyGridOutputTimesVisible(visible);
    setShowGridOutputTimes(visible);
  };
  const changeGridOutputIncludeIntro = (include: boolean) => {
    applyGridOutputIncludeIntro(include);
    setGridOutputIncludeIntro(include);
  };

  return {
    uiTextSize,
    setUiTextSize,
    uiZoom,
    setUiZoom,
    showGridOutputTimes,
    gridOutputIncludeIntro,
    changeShowGridOutputTimes,
    changeGridOutputIncludeIntro,
  };
}

export type UiPreferences = ReturnType<typeof useUiPreferences>;

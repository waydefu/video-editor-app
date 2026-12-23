export type UiZoomPercent = 90 | 100 | 110 | 125 | 150;

/** Overall zoom is the single scaling mechanism (the html font size is fixed at 14px). */
export const UI_ZOOM_LEVELS: UiZoomPercent[] = [90, 100, 110, 125, 150];
const DEFAULT_UI_ZOOM_PERCENT: UiZoomPercent = 100;
export const UI_ZOOM_STORAGE_KEY = "scenerywalker.ui-zoom.v2";
/** Pre-0.89 preferences: 6-level text size (html font size px, default 18) and a 75-200% zoom. */
const LEGACY_UI_TEXT_SIZE_STORAGE_KEY = "scenerywalker.ui-text-size.v1";
const LEGACY_UI_ZOOM_STORAGE_KEY = "scenerywalker.ui-zoom.v1";
const LEGACY_DEFAULT_TEXT_SIZE = 18;

function nearestZoomLevel(percent: number): UiZoomPercent {
  return UI_ZOOM_LEVELS.reduce((best, level) => (Math.abs(level - percent) < Math.abs(best - percent) ? level : best));
}

/**
 * Maps the legacy text size (16..26px, default 18) and zoom (75..200%) to the equivalent overall zoom,
 * relative to the old default so users who never changed anything land on 100%, clamped to 90-150%.
 */
export function migrateLegacyUiZoom(legacyTextSize: number, legacyZoomPercent: number): UiZoomPercent {
  const textScale =
    Number.isFinite(legacyTextSize) && legacyTextSize > 0 ? legacyTextSize / LEGACY_DEFAULT_TEXT_SIZE : 1;
  const zoom = Number.isFinite(legacyZoomPercent) && legacyZoomPercent > 0 ? legacyZoomPercent : 100;
  return nearestZoomLevel(zoom * textScale);
}

export function readUiZoom(storage: Pick<Storage, "getItem"> = window.localStorage): UiZoomPercent {
  try {
    const parsed = Number(storage.getItem(UI_ZOOM_STORAGE_KEY));
    if (UI_ZOOM_LEVELS.includes(parsed as UiZoomPercent)) return parsed as UiZoomPercent;
    const legacyText = storage.getItem(LEGACY_UI_TEXT_SIZE_STORAGE_KEY);
    const legacyZoom = storage.getItem(LEGACY_UI_ZOOM_STORAGE_KEY);
    if (legacyText === null && legacyZoom === null) return DEFAULT_UI_ZOOM_PERCENT;
    return migrateLegacyUiZoom(
      legacyText === null ? LEGACY_DEFAULT_TEXT_SIZE : Number(legacyText),
      legacyZoom === null ? 100 : Number(legacyZoom),
    );
  } catch {
    return DEFAULT_UI_ZOOM_PERCENT;
  }
}

export function applyUiZoom(percent: UiZoomPercent, storage: Pick<Storage, "setItem"> = window.localStorage): void {
  if (window.sourceApp?.setUiZoomFactor) {
    document.documentElement.style.removeProperty("zoom");
    window.sourceApp.setUiZoomFactor(percent / 100);
  } else {
    document.documentElement.style.zoom = String(percent / 100);
  }
  document.documentElement.dataset.uiZoom = String(percent);
  try {
    storage.setItem(UI_ZOOM_STORAGE_KEY, String(percent));
  } catch {
    // The zoom still applies for this session if persistent storage is unavailable.
  }
}

export function stepUiZoom(current: UiZoomPercent, direction: -1 | 1): UiZoomPercent {
  const index = Math.max(0, UI_ZOOM_LEVELS.indexOf(current));
  return UI_ZOOM_LEVELS[Math.max(0, Math.min(UI_ZOOM_LEVELS.length - 1, index + direction))];
}

const GRID_OUTPUT_TIMES_VISIBLE_KEY = "scenerywalker.grid-output-times-visible.v1";
const GRID_OUTPUT_INCLUDE_INTRO_KEY = "scenerywalker.grid-output-include-intro.v1";

function readFlag(storage: Pick<Storage, "getItem">, key: string, fallback: boolean): boolean {
  try {
    const raw = storage.getItem(key);
    if (raw === null) return fallback;
    return raw === "1";
  } catch {
    return fallback;
  }
}

function applyFlag(value: boolean, storage: Pick<Storage, "setItem">, key: string): void {
  try {
    storage.setItem(key, value ? "1" : "0");
  } catch {
    // The display setting still applies for this session if persistent storage is unavailable.
  }
}

/** Grid cards show each clip's output time range after concatenation. Defaults on. */
export function readGridOutputTimesVisible(storage: Pick<Storage, "getItem"> = window.localStorage): boolean {
  return readFlag(storage, GRID_OUTPUT_TIMES_VISIBLE_KEY, true);
}

export function applyGridOutputTimesVisible(
  value: boolean,
  storage: Pick<Storage, "setItem"> = window.localStorage,
): void {
  applyFlag(value, storage, GRID_OUTPUT_TIMES_VISIBLE_KEY);
}

/** Output ranges include the intro + main-start card lead time. Defaults on. */
export function readGridOutputIncludeIntro(storage: Pick<Storage, "getItem"> = window.localStorage): boolean {
  return readFlag(storage, GRID_OUTPUT_INCLUDE_INTRO_KEY, true);
}

export function applyGridOutputIncludeIntro(
  value: boolean,
  storage: Pick<Storage, "setItem"> = window.localStorage,
): void {
  applyFlag(value, storage, GRID_OUTPUT_INCLUDE_INTRO_KEY);
}

const COLUMN_SPLIT_KEY_PREFIX = "scenerywalker.column-split.v1.";
export const COLUMN_SPLIT_MIN = 0.05;
export const COLUMN_SPLIT_MAX = 0.95;

/** Left column's share (0-1) of a two-column page, as dragged by the user; undefined = the page's default widths. */
export function readColumnSplit(
  pageId: string,
  storage: Pick<Storage, "getItem"> = window.localStorage,
): number | undefined {
  try {
    const raw = storage.getItem(COLUMN_SPLIT_KEY_PREFIX + pageId);
    const parsed = raw === null ? Number.NaN : Number(raw);
    return parsed >= COLUMN_SPLIT_MIN && parsed <= COLUMN_SPLIT_MAX ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** Passing undefined goes back to the page's default widths. */
export function applyColumnSplit(
  pageId: string,
  fraction: number | undefined,
  storage: Pick<Storage, "setItem" | "removeItem"> = window.localStorage,
): void {
  try {
    if (fraction === undefined) storage.removeItem(COLUMN_SPLIT_KEY_PREFIX + pageId);
    else storage.setItem(COLUMN_SPLIT_KEY_PREFIX + pageId, fraction.toFixed(4));
  } catch {
    // The widths still apply until the page is left if persistent storage is unavailable.
  }
}

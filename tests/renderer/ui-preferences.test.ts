import { describe, expect, it } from "vitest";
import {
  applyGridOutputIncludeIntro,
  applyGridOutputTimesVisible,
  readGridOutputIncludeIntro,
  readGridOutputTimesVisible,
  migrateLegacyUiZoom,
  readUiZoom,
  UI_ZOOM_STORAGE_KEY,
} from "../../src/renderer/ui-preferences";

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
}

describe("grid output time display flags", () => {
  it("defaults both flags on when nothing is stored", () => {
    const storage = memoryStorage();
    expect(readGridOutputTimesVisible(storage)).toBe(true);
    expect(readGridOutputIncludeIntro(storage)).toBe(true);
  });

  it("round-trips off and back on", () => {
    const storage = memoryStorage();
    applyGridOutputTimesVisible(false, storage);
    applyGridOutputIncludeIntro(false, storage);
    expect(readGridOutputTimesVisible(storage)).toBe(false);
    expect(readGridOutputIncludeIntro(storage)).toBe(false);
    applyGridOutputTimesVisible(true, storage);
    applyGridOutputIncludeIntro(true, storage);
    expect(readGridOutputTimesVisible(storage)).toBe(true);
    expect(readGridOutputIncludeIntro(storage)).toBe(true);
  });
});

describe("overall UI zoom migration", () => {
  it("defaults to 100% with nothing stored", () => {
    expect(readUiZoom(memoryStorage())).toBe(100);
  });

  it("keeps a saved new-format zoom", () => {
    expect(readUiZoom(memoryStorage({ [UI_ZOOM_STORAGE_KEY]: "125" }))).toBe(125);
  });

  it("maps legacy text size and zoom to the nearest zoom level relative to the old 18px default", () => {
    expect(migrateLegacyUiZoom(18, 100)).toBe(100);
    expect(migrateLegacyUiZoom(16, 100)).toBe(90);
    expect(migrateLegacyUiZoom(20, 100)).toBe(110);
    expect(migrateLegacyUiZoom(22, 100)).toBe(125);
    expect(migrateLegacyUiZoom(26, 100)).toBe(150);
    expect(migrateLegacyUiZoom(18, 75)).toBe(90);
    expect(migrateLegacyUiZoom(18, 200)).toBe(150);
    expect(migrateLegacyUiZoom(26, 200)).toBe(150);
    expect(migrateLegacyUiZoom(Number.NaN, Number.NaN)).toBe(100);
  });

  it("reads legacy storage keys when the new key is missing", () => {
    expect(readUiZoom(memoryStorage({ "scenerywalker.ui-text-size.v1": "22" }))).toBe(125);
    expect(
      readUiZoom(memoryStorage({ "scenerywalker.ui-text-size.v1": "16", "scenerywalker.ui-zoom.v1": "110" })),
    ).toBe(100);
    expect(readUiZoom(memoryStorage({ "scenerywalker.ui-zoom.v1": "125" }))).toBe(125);
  });

  it("prefers the new key over legacy keys", () => {
    expect(readUiZoom(memoryStorage({ [UI_ZOOM_STORAGE_KEY]: "90", "scenerywalker.ui-text-size.v1": "26" }))).toBe(90);
  });
});

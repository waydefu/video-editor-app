import { expect, it } from "vitest";
import { resourceProfileFromLegacy, type RenderResourceProfile } from "../../src/shared/render-resource";

it("ignores inherited object properties supplied as resource profile values", () => {
  for (const value of ["constructor", "__proto__", "toString"]) {
    expect(resourceProfileFromLegacy({ resourceProfile: value as RenderResourceProfile })).toBe("BALANCED");
    expect(resourceProfileFromLegacy({ resourceProfile: value as RenderResourceProfile, highSpeedMode: true })).toBe(
      "HIGH_SPEED",
    );
  }
  expect(resourceProfileFromLegacy({ resourceProfile: "LOW_DISK" })).toBe("LOW_DISK");
});

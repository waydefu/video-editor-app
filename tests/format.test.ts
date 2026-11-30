import { describe, expect, it } from "vitest";
import {
  formatBytes,
  formatDuration,
  formatMinuteSecondInput,
  formatRenderClock,
  formatResolution,
  parseMinuteSecondInput,
} from "../src/renderer/format";

describe("invalid numeric values render as a dash", () => {
  it("formatDuration keeps 0 and missing values as a dash and rejects negative or non-finite values", () => {
    expect(formatDuration(0)).toBe("—");
    expect(formatDuration(undefined)).toBe("—");
    expect(formatDuration(-1_000)).toBe("—");
    expect(formatDuration(Number.NaN)).toBe("—");
    expect(formatDuration(Number.POSITIVE_INFINITY)).toBe("—");
    expect(formatDuration(65_000)).toBe("1:05");
  });

  it("formatBytes rejects negative and non-finite values", () => {
    expect(formatBytes(-5)).toBe("—");
    expect(formatBytes(Number.NaN)).toBe("—");
    expect(formatBytes(Number.POSITIVE_INFINITY)).toBe("—");
    expect(formatBytes(512)).toBe("512 B");
  });

  it("formatResolution rejects zero, negative, and non-finite dimensions", () => {
    expect(formatResolution(1920, 1080)).toBe("1920 × 1080");
    expect(formatResolution(-1920, 1080)).toBe("—");
    expect(formatResolution(1920, Number.NaN)).toBe("—");
    expect(formatResolution(0, 1080)).toBe("—");
  });
});

describe("minute:second editing format", () => {
  it("parses total minutes, fractions, decimal commas, and optional hours", () => {
    expect(parseMinuteSecondInput("0:04.00")).toBe(4_000);
    expect(parseMinuteSecondInput("12:34.56")).toBe(754_560);
    expect(parseMinuteSecondInput("2:03,125")).toBe(123_125);
    expect(parseMinuteSecondInput("1:02:03.25")).toBe(3_723_250);
  });

  it("rejects ambiguous seconds-only, negative, and out-of-range seconds", () => {
    expect(parseMinuteSecondInput("75")).toBeUndefined();
    expect(parseMinuteSecondInput("-1:05")).toBeUndefined();
    expect(parseMinuteSecondInput("1:60")).toBeUndefined();
    expect(parseMinuteSecondInput("1:60:00")).toBeUndefined();
  });

  it("formats milliseconds as total minutes and hundredths without losing normal UI precision", () => {
    expect(formatMinuteSecondInput(0)).toBe("0:00.00");
    expect(formatMinuteSecondInput(65_430)).toBe("1:05.43");
    expect(formatMinuteSecondInput(3_723_250)).toBe("62:03.25");
    expect(parseMinuteSecondInput(formatMinuteSecondInput(65_430))).toBe(65_430);
  });

  it("formats render elapsed and ETA as fixed HH:MM:SS", () => {
    expect(formatRenderClock(0)).toBe("00:00:00");
    expect(formatRenderClock(305_999)).toBe("00:05:05");
    expect(formatRenderClock(13_456_000)).toBe("03:44:16");
  });
});

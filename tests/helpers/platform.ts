import { spawnSync } from "node:child_process";

/**
 * Watermark and Main-start title cards resolve Windows font files only, so these
 * tests can run only where the Windows font directory exists (the Windows CI).
 */
export const requiresWindowsFonts = process.platform === "win32";

/**
 * The app's FFmpeg invocations use the `-/filter_complex` option, which needs
 * FFmpeg 7 or newer. Evaluated once per test file; false when ffmpeg is missing
 * or its version cannot be read.
 */
export const requiresFfmpeg7 = ffmpegMajorVersion() >= 7;

// The Windows CI must run every guarded test: fail loudly instead of silently skipping.
if (process.env.CI && process.platform === "win32" && !requiresFfmpeg7) {
  throw new Error("CI on Windows requires FFmpeg 7+ on PATH; refusing to skip FFmpeg integration tests.");
}

function ffmpegMajorVersion(): number {
  const result = spawnSync("ffmpeg", ["-version"], { encoding: "utf8", windowsHide: true });
  if (result.error || result.status !== 0) return 0;
  const match = /ffmpeg version\s+[nN]?(\d+)/.exec(result.stdout ?? "");
  return match ? Number(match[1]) : 0;
}

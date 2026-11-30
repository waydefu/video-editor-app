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

function ffmpegMajorVersion(): number {
  const result = spawnSync("ffmpeg", ["-version"], { encoding: "utf8", windowsHide: true });
  if (result.error || result.status !== 0) return 0;
  const match = /ffmpeg version\s+[nN]?(\d+)/.exec(result.stdout ?? "");
  return match ? Number(match[1]) : 0;
}

// Pure string logic with no Node imports: shared by main, preload types and renderer builds.

const WINDOWS_DRIVE_ROOT = /^[A-Za-z]:[\\/]/;

/**
 * True only for a fixed-drive style absolute Windows path such as `C:\media\a.mp4` or `D:/media/a.mp4`.
 * UNC (`\\host\share`, `//host/share`), device (`\\.\`) and extended (`\\?\`) namespaces, drive-relative
 * (`C:foo`) and rooted-without-drive (`\foo`) paths are rejected: statting a UNC path makes Windows
 * authenticate against a remote host, so project files and renderer input must never reach it.
 * Evaluates Windows semantics regardless of the host platform so it is testable everywhere.
 */
export function isLocalAbsoluteWindowsPath(value: unknown): value is string {
  return typeof value === "string" && !value.includes("\0") && WINDOWS_DRIVE_ROOT.test(value);
}

function hostPlatform(): string {
  return (globalThis as { process?: { platform?: string } }).process?.platform ?? "win32";
}

/**
 * Platform-aware gate used at trust boundaries. On Windows it is the strict helper above; elsewhere
 * (development and tests on Linux/macOS) any absolute POSIX path without a NUL byte is local.
 */
export function isLocalAbsolutePath(value: unknown, platform: string = hostPlatform()): value is string {
  if (platform === "win32") return isLocalAbsoluteWindowsPath(value);
  return typeof value === "string" && value.length > 0 && !value.includes("\0") && value.startsWith("/");
}

import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import type { ProjectManifest } from "../../shared/domain";

export interface ProtectedPathEntry {
  /** Traditional Chinese label used only in the user-facing error message. */
  label: string;
  path: string;
}

interface LocationIdentity {
  /** Canonical path (realpath for existing entries, otherwise canonical parent + name). */
  key: string;
  dev?: bigint;
  ino?: bigint;
  /** realpath/stat failed with something other than "missing" (e.g. EACCES, EPERM, ELOOP). */
  unresolvedCode?: string;
}

export interface ProtectedPathCheckOptions {
  /**
   * Block when the output already exists and a protected path cannot be resolved
   * (for example a source in a folder without read permission), because an alias
   * of it could then go unnoticed. A missing output cannot alias an existing file,
   * so a new file name always passes. Off for project files: they are replaced by
   * rename, which never writes through an alias, and blocking them would lock the
   * user out of opening or saving the project.
   */
  failClosed?: boolean;
}

/** Max in-flight realpath/stat pairs; small enough not to starve other I/O or hit EMFILE. */
const IDENTITY_CONCURRENCY = 16;

function comparableKey(value: string): string {
  return process.platform === "win32" ? value.toLocaleLowerCase("en-US") : value;
}

function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}

async function identify(target: string): Promise<LocationIdentity> {
  const absolute = path.resolve(target);
  try {
    const real = await realpath(absolute);
    const info = await stat(real, { bigint: true });
    return { key: real, dev: info.dev, ino: info.ino };
  } catch (error) {
    if (!isMissing(error))
      return { key: absolute, unresolvedCode: (error as NodeJS.ErrnoException | undefined)?.code ?? "UNKNOWN" };
  }
  // The output usually does not exist yet. Canonicalize the nearest existing
  // ancestor so that a case or alias difference in a parent folder is still caught.
  const parent = path.dirname(absolute);
  if (parent === absolute) return { key: absolute };
  const canonicalParent = await identify(parent);
  return { key: path.join(canonicalParent.key, path.basename(absolute)) };
}

function isSameLocation(left: LocationIdentity, right: LocationIdentity): boolean {
  // File identity catches hard links and junction/symlink aliases on NTFS and POSIX.
  if (
    left.dev !== undefined &&
    left.ino !== undefined &&
    right.dev !== undefined &&
    right.ino !== undefined &&
    left.ino !== BigInt(0) &&
    left.dev === right.dev &&
    left.ino === right.ino
  )
    return true;
  return comparableKey(left.key) === comparableKey(right.key);
}

/**
 * Throws a Traditional Chinese error when outputPath is, or resolves to the same
 * file as, any protected path. Only compares; never copies, moves or writes.
 */
export async function assertOutputPathNotProtected(
  outputPath: string,
  protectedPaths: readonly ProtectedPathEntry[],
  options: ProtectedPathCheckOptions = {},
): Promise<void> {
  const output = await identify(outputPath);
  // An output that exists (or whose existence cannot be determined) could be an alias of an
  // unresolved protected path; a missing one cannot.
  const outputMayAlias = output.unresolvedCode !== undefined || output.ino !== undefined;
  const candidates = protectedPaths.filter((entry) => entry.path);
  // Identities are resolved with bounded concurrency, one batch at a time, then compared in the
  // original order, so the first conflicting entry (and its error) is the same as a sequential scan.
  for (let start = 0; start < candidates.length; start += IDENTITY_CONCURRENCY) {
    const batch = candidates.slice(start, start + IDENTITY_CONCURRENCY);
    const identities = await Promise.all(batch.map((entry) => identify(entry.path)));
    for (const [index, entry] of batch.entries()) {
      const identity = identities[index];
      if (isSameLocation(output, identity)) {
        throw new Error(
          `輸出路徑與${entry.label}為同一檔案（或其別名、硬連結），已阻擋輸出以保護原始素材；來源檔未被修改。請選擇其他檔名或位置。`,
        );
      }
      const unresolvedCode = identity.unresolvedCode ?? output.unresolvedCode;
      if (options.failClosed && outputMayAlias && unresolvedCode) {
        throw new Error(
          `無法確認輸出路徑是否與${entry.label}為同一檔案（無法讀取：${unresolvedCode}），已阻擋覆寫以保護原始素材；來源檔未被修改。請恢復讀取權限，或改用尚不存在的新檔名。`,
        );
      }
    }
  }
}

/** Every file the project references: source media (used or excluded) and background music. */
export function protectedProjectPaths(project: Pick<ProjectManifest, "sources" | "bgmTracks">): ProtectedPathEntry[] {
  return [
    ...project.sources.map((asset) => ({ label: `專案素材「${asset.fileName}」`, path: asset.sourcePath })),
    ...project.bgmTracks.map((track) => ({ label: `配樂「${track.fileName}」`, path: track.sourcePath ?? "" })),
  ];
}

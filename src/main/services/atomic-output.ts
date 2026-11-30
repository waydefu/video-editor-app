import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, link, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileVersion, sameFileVersion, type FileVersion } from "./file-version";

const RETRYABLE_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);
// Errors meaning "this filesystem cannot hard-link" (for example FAT or exFAT). These
// are not refusals: the no-replace publish falls back to exclusive copy (non-atomic visibility, never replace).
const LINK_UNSUPPORTED_CODES = new Set(["EPERM", "ENOTSUP", "EOPNOTSUPP", "EINVAL", "ENOSYS"]);
const MAX_RENAME_ATTEMPTS = 5;
const RENAME_RETRY_DELAY_MS = 75;

export interface FinalizeOptions {
  /**
   * Default true keeps the historical replace semantics for internal files.
   * Final render outputs pass false: an existing or newly appearing file at the
   * destination is never replaced, and the partial is kept for recovery.
   */
  allowOverwrite?: boolean;
  /** Render outputs only: hand off the identity of the file committed by this call. */
  captureVersion?: true | FileVersion;
}

/** Raised when a no-clobber publish finds an existing file. The partial is kept. */
export class OutputAlreadyExistsError extends Error {
  readonly code = "EEXIST";
  constructor(
    readonly outputPath: string,
    readonly partialPath: string,
  ) {
    super(
      `輸出檔案已存在（或在產出過程中被其他程式建立），為避免覆寫已停止，原檔未被改動。成品暫存檔已保留於：${partialPath}。請重新選擇輸出檔名後再試。`,
    );
    this.name = "OutputAlreadyExistsError";
  }
}

function codeOf(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code;
}

// On Windows, rename() replaces an existing destination in one step. Antivirus or
// indexers can briefly hold the file, so retry transient lock errors.
async function retryTransient(operation: () => Promise<void>): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await operation();
      return;
    } catch (error) {
      const code = codeOf(error);
      if (attempt >= MAX_RENAME_ATTEMPTS || !code || !RETRYABLE_CODES.has(code)) throw error;
      await new Promise((resolve) => setTimeout(resolve, RENAME_RETRY_DELAY_MS));
    }
  }
}

function renameReplacing(from: string, to: string, expected?: FileVersion | null): Promise<void> {
  return retryTransient(async () => {
    await assertExpectedVersion(from, expected);
    await rename(from, to);
  });
}

// link() fails with EEXIST when the destination exists, on the same volume, so the
// check and the publish are one filesystem operation (no stat-then-rename race).
function linkWithoutReplacing(from: string, to: string, expected?: FileVersion | null): Promise<void> {
  return retryTransient(async () => {
    await assertExpectedVersion(from, expected);
    await link(from, to);
  });
}

function noClobberFailure(error: unknown, partialPath: string, outputPath: string): Error {
  const code = codeOf(error);
  if (code === "EEXIST") return new OutputAlreadyExistsError(outputPath, partialPath);
  const failure = new Error(
    `無法在不覆寫既有檔案的條件下發佈成品（${code ?? (error instanceof Error ? error.message : "未知錯誤")}）；成品暫存檔已保留於：${partialPath}。`,
    { cause: error },
  );
  (failure as Error & { code?: string }).code = code;
  return failure;
}

async function readVersion(filePath: string): Promise<FileVersion | null> {
  try {
    const file = await stat(filePath);
    return file.isFile() ? fileVersion(file) : null;
  } catch {
    return null;
  }
}

async function assertExpectedVersion(filePath: string, expected: FileVersion | null | undefined): Promise<void> {
  if (expected === undefined) return;
  const actual = await readVersion(filePath);
  if (!expected || !actual || !sameFileVersion(expected, actual))
    throw new Error(`暫存成品在驗證後已變更或無法識別，已停止發佈：${filePath}`);
}

/** A rename/link may change ctime, but must preserve the file identity and data metadata. */
async function committedVersion(
  outputPath: string,
  expected: FileVersion | null | undefined,
): Promise<FileVersion | null | undefined> {
  if (!expected) return expected;
  const actual = await readVersion(outputPath);
  return actual &&
    expected.ino !== 0 &&
    actual.dev === expected.dev &&
    actual.ino === expected.ino &&
    actual.size === expected.size &&
    actual.mtimeMs === expected.mtimeMs &&
    actual.birthtimeMs === expected.birthtimeMs
    ? actual
    : null;
}

export async function finalizePartialOutput(
  partialPath: string,
  outputPath: string,
  options: FinalizeOptions = {},
): Promise<FileVersion | null | undefined> {
  const expected = options.captureVersion === true ? await readVersion(partialPath) : options.captureVersion;
  if (options.allowOverwrite === false) return publishWithoutReplacing(partialPath, outputPath, expected);
  return publishReplacing(partialPath, outputPath, expected);
}

async function publishWithoutReplacing(
  partialPath: string,
  outputPath: string,
  expected: FileVersion | null | undefined,
): Promise<FileVersion | null | undefined> {
  let committedFrom = expected;
  let linked = false;
  try {
    await linkWithoutReplacing(partialPath, outputPath, expected);
    linked = true;
  } catch (error) {
    const code = codeOf(error);
    if (code === "EEXIST") throw new OutputAlreadyExistsError(outputPath, partialPath);
    // EXDEV or FAT/exFAT: exclusive copy never renames over a destination owned by another process.
    if (code !== "EXDEV" && !(code && LINK_UNSUPPORTED_CODES.has(code)))
      throw noClobberFailure(error, partialPath, outputPath);
    try {
      await assertExpectedVersion(partialPath, expected);
      await copyFile(partialPath, outputPath, constants.COPYFILE_EXCL);
      // Exclusive copy may have published a file already; do not delete either
      // name after a concurrent source modification, because neither is ours
      // to safely remove. Report the incomplete verification instead.
      await assertExpectedVersion(partialPath, expected).catch((error: unknown) => {
        throw new Error(`複製成品時來源發生變更，輸出檔可能已存在但未通過驗證：${outputPath}。`, { cause: error });
      });
      // Exclusive copy protects existing files but does not provide an inode
      // handoff. The render stays playable; history must require confirmation.
      if (expected !== undefined) committedFrom = null;
    } catch (copyError) {
      throw noClobberFailure(copyError, partialPath, outputPath);
    }
  }
  // The source path can be repopulated by another process immediately after
  // publication; do not knowingly remove a different file at that path.
  await cleanupPublishedSource(partialPath, expected, linked);
  return committedVersion(outputPath, committedFrom);
}

async function cleanupPublishedSource(
  partialPath: string,
  expected: FileVersion | null | undefined,
  linked: boolean,
): Promise<void> {
  try {
    if (expected !== undefined) {
      if (linked) {
        if (!(await committedVersion(partialPath, expected))) return;
      } else {
        await assertExpectedVersion(partialPath, expected);
      }
    }
    await rm(partialPath, { force: true });
  } catch (error) {
    console.warn("已完成成品寫入，但無法安全清理來源暫存檔。", error);
  }
}

async function publishReplacing(
  partialPath: string,
  outputPath: string,
  expected: FileVersion | null | undefined,
): Promise<FileVersion | null | undefined> {
  let committedFrom = expected;
  const parsed = path.parse(outputPath);
  const crossVolumePartial = path.join(parsed.dir, `.${parsed.name}.${randomUUID()}.cross-volume.partial${parsed.ext}`);
  try {
    try {
      await renameReplacing(partialPath, outputPath, expected);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
      // Publish through a destination-volume partial so Final Output remains
      // atomic even when its audio mux temporary was scheduled elsewhere.
      await assertExpectedVersion(partialPath, expected);
      await copyFile(partialPath, crossVolumePartial);
      if (expected !== undefined) {
        await assertExpectedVersion(partialPath, expected);
        const staged = await readVersion(crossVolumePartial);
        if (!expected || !staged || staged.size !== expected.size)
          throw new Error(`跨磁碟複製的成品大小不符，已停止發佈：${partialPath}`);
        committedFrom = staged;
      }
      await renameReplacing(crossVolumePartial, outputPath, committedFrom);
      // Publishing already succeeded; a locked TEMP or a replacement source
      // must not report render failure or cause removal of an unrelated file.
      await cleanupPublishedSource(partialPath, expected, false);
    }
  } catch (error) {
    await rm(crossVolumePartial, { force: true }).catch(() => undefined);
    throw error;
  }
  return committedVersion(outputPath, committedFrom);
}

export interface AtomicWriteOptions {
  /** Explicit temp path (must be on the destination volume). Defaults to a unique sibling `.partial`. */
  partialPath?: string;
  signal?: AbortSignal;
}

/**
 * Shared atomic write for settings/credential/index files: write a unique sibling temp file with
 * `flush: true` (data reaches disk before the rename), then replace the destination with the
 * retry-on-lock rename. The temp file is removed on failure; the old destination is left intact.
 */
export async function writeFileAtomically(
  filePath: string,
  data: string | Uint8Array,
  options: AtomicWriteOptions = {},
): Promise<void> {
  const partial = options.partialPath ?? `${filePath}.${process.pid}.${randomUUID()}.partial`;
  try {
    await writeFile(partial, data, {
      ...(typeof data === "string" ? { encoding: "utf8" as const } : {}),
      flag: "wx",
      flush: true,
      signal: options.signal,
    });
    if (options.signal?.aborted) throw new DOMException("寫入已取消。", "AbortError");
    await finalizePartialOutput(partial, filePath);
  } catch (error) {
    await rm(partial, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * Preserves the original bytes of an unreadable/incompatible file as `<file>.corrupt-<timestamp>-<id>`
 * (COPYFILE_EXCL never overwrites). Throws when the copy fails so callers never replace unpreserved data.
 * A file that has vanished in the meantime (ENOENT) has nothing to preserve and returns undefined.
 */
export async function preserveCorruptFile(filePath: string): Promise<string | undefined> {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const copyPath = `${filePath}.corrupt-${stamp}-${randomUUID().slice(0, 8)}`;
  try {
    await copyFile(filePath, copyPath, constants.COPYFILE_EXCL);
  } catch (error) {
    if (codeOf(error) === "ENOENT") return undefined;
    throw error;
  }
  return copyPath;
}

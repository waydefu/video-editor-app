import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import type { Stats } from "node:fs";
import path from "node:path";
import type {
  ConcatRenderResult,
  PreviewOutputHistorySnapshot,
  PreviewOutputIdentityState,
  PreviewOutputImportResult,
  PreviewOutputPurpose,
  PreviewOutputRecord,
  PreviewResolution,
  RenderVideoCodec,
} from "../../shared/domain";
import { MediaProbe } from "./media-probe";
import { fileVersion, sameFileVersion, type FileVersion } from "./file-version";
import { OUTPUT_RESOLUTIONS, outputDimensions } from "../../shared/render-profile";

/**
 * V2 records contain a full SHA-256 and file identity. Listing and ordinary
 * opening use cheap metadata checks; publication recomputes the full hash
 * without allocating more than a small bounded buffer.
 */
interface StoredIdentity {
  algorithm: "sha256-v2";
  sizeBytes: number;
  mtimeMs: number;
  version: FileVersion;
  fingerprint: string;
}
export interface VerifiedUploadOutput extends PreviewOutputRecord {
  /** Main-process-only validation of the exact record/file just verified. */
  validateSource: () => Promise<void>;
}
interface StoredOutput extends Omit<PreviewOutputRecord, "exists" | "identityState"> {
  identity?: StoredIdentity;
}
interface StoredHistory {
  schemaVersion: 1;
  outputs: StoredOutput[];
}

const IDENTITY_READ_BYTES = 1024 * 1024;
const CHANGED_MESSAGE =
  "此預覽檔已與登錄時不同（大小、修改時間或內容有變），可能已被替換；為避免誤傳，已停止直接上傳。請在歷史清單按「確認此檔案」，確認目前的檔案即為此成品。";
const UNVERIFIED_MESSAGE =
  "此紀錄沒有檔案身分資料或使用舊版不完整的指紋，尚未確認可安全上傳。請在歷史清單按「確認此檔案」，確認目前的檔案即為此成品。";

async function fingerprintFile(filePath: string, expected: FileVersion, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();
  const handle = await open(filePath, "r");
  try {
    const before = await handle.stat();
    if (!before.isFile() || !sameFileVersion(before, expected)) throw new Error(CHANGED_MESSAGE);
    const hash = createHash("sha256");
    const buffer = Buffer.allocUnsafe(IDENTITY_READ_BYTES);
    let position = 0;
    while (position < expected.size) {
      signal?.throwIfAborted();
      const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, expected.size - position), position);
      if (bytesRead < 1) throw new Error("讀取預覽檔指紋時檔案長度改變");
      hash.update(buffer.subarray(0, bytesRead));
      position += bytesRead;
    }
    const [after, currentPath] = await Promise.all([handle.stat(), stat(filePath)]);
    signal?.throwIfAborted();
    if (!sameFileVersion(after, expected) || !currentPath.isFile() || !sameFileVersion(currentPath, expected))
      throw new Error(CHANGED_MESSAGE);
    return hash.digest("hex");
  } finally {
    await handle.close();
  }
}

async function captureIdentity(filePath: string, expected?: Stats): Promise<StoredIdentity | undefined> {
  try {
    const file = expected ?? (await stat(filePath));
    if (!file.isFile() || file.size < 1) return undefined;
    const version = fileVersion(file);
    return {
      algorithm: "sha256-v2",
      sizeBytes: file.size,
      mtimeMs: file.mtimeMs,
      version,
      fingerprint: await fingerprintFile(filePath, version),
    };
  } catch {
    // Without evidence the entry is shown as UNVERIFIED rather than trusted.
    return undefined;
  }
}

function statMatchesIdentity(identity: StoredIdentity, file: Stats): boolean {
  return sameFileVersion(identity.version, file);
}

function identityStateFromStat(item: StoredOutput, file: Stats): PreviewOutputIdentityState {
  if (!item.identity) return "UNVERIFIED";
  return statMatchesIdentity(item.identity, file) ? "VERIFIED" : "CHANGED";
}

function publicFields(item: StoredOutput): Omit<PreviewOutputRecord, "exists" | "identityState"> {
  const record: StoredOutput = structuredClone(item);
  delete record.identity;
  return record;
}

function canonicalPath(value: string): string {
  const resolved = path.resolve(value);
  return process.platform === "win32" ? resolved.toLocaleLowerCase("en-US") : resolved;
}

function validPurpose(value: unknown): value is PreviewOutputPurpose {
  return value === "CONCAT" || value === "INTRO" || value === "CLIP" || value === "SHORTS" || value === "UNKNOWN";
}

function validResolution(value: unknown): value is PreviewResolution {
  return (
    value === "360P" || value === "480P" || value === "720P" || value === "1080P" || value === "1440P" || value === "4K"
  );
}

function validVideoCodec(value: unknown): value is RenderVideoCodec {
  return (
    value === "H264_NVENC" ||
    value === "H265_NVENC" ||
    value === "H265_QSV" ||
    value === "H265" ||
    value === "H264_QSV" ||
    value === "H264"
  );
}

function sanitizeIdentity(value: unknown): StoredIdentity | undefined {
  if (!value || typeof value !== "object") return undefined;
  const item = value as Partial<StoredIdentity>;
  // Older head/tail-only fingerprints cannot prove the middle of a video.
  if (item.algorithm !== "sha256-v2" || !item.version || typeof item.version !== "object") return undefined;
  if (!Number.isFinite(item.sizeBytes) || Number(item.sizeBytes) < 1) return undefined;
  if (!Number.isFinite(item.mtimeMs)) return undefined;
  if (typeof item.fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(item.fingerprint)) return undefined;
  const version = item.version;
  if (
    !Object.values({
      size: version.size,
      mtimeMs: version.mtimeMs,
      ctimeMs: version.ctimeMs,
      birthtimeMs: version.birthtimeMs,
      dev: version.dev,
      ino: version.ino,
    }).every(Number.isFinite) ||
    version.size !== item.sizeBytes ||
    version.mtimeMs !== item.mtimeMs
  )
    return undefined;
  return {
    algorithm: "sha256-v2",
    sizeBytes: Number(item.sizeBytes),
    mtimeMs: Number(item.mtimeMs),
    version,
    fingerprint: item.fingerprint,
  };
}

function sanitizeRecord(value: unknown): StoredOutput | undefined {
  if (!value || typeof value !== "object") return undefined;
  const item = value as Partial<StoredOutput>;
  if (typeof item.jobId !== "string" || !/^[a-zA-Z0-9-]{8,80}$/.test(item.jobId)) return undefined;
  if (
    typeof item.outputPath !== "string" ||
    !path.isAbsolute(item.outputPath) ||
    path.extname(item.outputPath).toLowerCase() !== ".mp4"
  )
    return undefined;
  if (!validPurpose(item.purpose) || (item.origin !== "APP_RENDERED" && item.origin !== "IMPORTED_EXISTING"))
    return undefined;
  if (typeof item.createdAt !== "string" || Number.isNaN(new Date(item.createdAt).valueOf())) return undefined;
  if (!Number.isFinite(item.sizeBytes) || Number(item.sizeBytes) < 0) return undefined;
  return {
    jobId: item.jobId,
    outputPath: path.resolve(item.outputPath),
    fileName: path.basename(item.outputPath),
    purpose: item.purpose,
    origin: item.origin,
    createdAt: item.createdAt,
    sizeBytes: Math.round(Number(item.sizeBytes)),
    durationMs:
      Number.isFinite(item.durationMs) && Number(item.durationMs) >= 0
        ? Math.round(Number(item.durationMs))
        : undefined,
    resolution: validResolution(item.resolution) ? item.resolution : undefined,
    videoCodec: validVideoCodec(item.videoCodec) ? item.videoCodec : undefined,
    cancelled: item.cancelled === true,
    includedIntroSegmentCount:
      Number.isInteger(item.includedIntroSegmentCount) && Number(item.includedIntroSegmentCount) >= 0
        ? Number(item.includedIntroSegmentCount)
        : undefined,
    projectName:
      typeof item.projectName === "string" && item.projectName.trim()
        ? item.projectName.trim().slice(0, 160)
        : undefined,
    projectId:
      typeof item.projectId === "string" && /^[a-zA-Z0-9-]{8,80}$/.test(item.projectId) ? item.projectId : undefined,
    successful: typeof item.successful === "boolean" ? item.successful : undefined,
    aspectRatio:
      item.aspectRatio === "PORTRAIT_9_16" || item.aspectRatio === "LANDSCAPE_16_9" ? item.aspectRatio : undefined,
    attemptElapsedMs:
      Number.isFinite(item.attemptElapsedMs) && Number(item.attemptElapsedMs) >= 0
        ? Math.round(Number(item.attemptElapsedMs))
        : undefined,
    cumulativeElapsedMs:
      Number.isFinite(item.cumulativeElapsedMs) && Number(item.cumulativeElapsedMs) >= 0
        ? Math.round(Number(item.cumulativeElapsedMs))
        : undefined,
    identity: sanitizeIdentity(item.identity),
  };
}

function isHistory(value: unknown): value is StoredHistory {
  return Boolean(
    value &&
    typeof value === "object" &&
    (value as Partial<StoredHistory>).schemaVersion === 1 &&
    Array.isArray((value as Partial<StoredHistory>).outputs),
  );
}

export class OutputHistoryStore {
  readonly historyPath: string;
  private history: StoredHistory = { schemaVersion: 1, outputs: [] };
  private writeChain: Promise<void> = Promise.resolve();

  constructor(
    private readonly dataRoot: string,
    private readonly probe = new MediaProbe(),
  ) {
    this.historyPath = path.join(dataRoot, "settings", "preview-output-history.json");
  }

  async initialize(): Promise<void> {
    await mkdir(path.dirname(this.historyPath), { recursive: true });
    try {
      const parsed: unknown = JSON.parse(await readFile(this.historyPath, "utf8"));
      if (!isHistory(parsed)) throw new Error("預覽成品紀錄格式不相容");
      const seen = new Set<string>();
      this.history.outputs = parsed.outputs.map(sanitizeRecord).filter((item): item is StoredOutput => {
        if (!item) return false;
        const key = canonicalPath(item.outputPath);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT") {
        // Never overwrite an unreadable or corrupt index without first preserving
        // its original bytes. A failed backup must surface instead of losing history.
        const backupPath = `${this.historyPath}.invalid-${Date.now()}-${randomUUID()}`;
        await rename(this.historyPath, backupPath);
      }
      const empty: StoredHistory = { schemaVersion: 1, outputs: [] };
      await this.saveNow(empty);
      this.history = empty;
    }
  }

  async registerRender(
    result: ConcatRenderResult,
    projectName?: string,
    projectId?: string,
  ): Promise<PreviewOutputRecord> {
    const outputPath = path.resolve(result.outputPath);
    const current = await stat(outputPath).catch(() => undefined);
    // Undefined is a legacy/non-rendered result; null explicitly means the
    // publication could not prove which file reached the destination.
    const canCapture =
      current?.isFile() &&
      (result.outputFileVersion === undefined ||
        (result.outputFileVersion !== null && sameFileVersion(current, result.outputFileVersion)));
    const record: StoredOutput = {
      jobId: result.jobId,
      outputPath: path.resolve(result.outputPath),
      fileName: path.basename(result.outputPath),
      purpose: result.purpose,
      origin: "APP_RENDERED",
      createdAt: new Date().toISOString(),
      sizeBytes: result.sizeBytes,
      durationMs: result.expectedDurationMs,
      resolution: result.resolution,
      videoCodec: result.videoCodec,
      cancelled: result.cancelled,
      includedIntroSegmentCount: result.includedIntroSegmentCount,
      projectName,
      projectId: typeof projectId === "string" && /^[a-zA-Z0-9-]{8,80}$/.test(projectId) ? projectId : undefined,
      successful: result.cancelled !== true && result.sizeBytes > 0,
      aspectRatio: result.aspectRatio,
      attemptElapsedMs: result.attemptElapsedMs,
      cumulativeElapsedMs: result.cumulativeElapsedMs,
      identity: canCapture ? await captureIdentity(outputPath, current) : undefined,
    };
    // The render result and the file may have diverged before registration.
    if (record.identity && record.identity.sizeBytes !== result.sizeBytes) record.identity = undefined;
    await this.mutate((outputs) => {
      const key = canonicalPath(record.outputPath);
      return [
        record,
        ...outputs.filter((item) => item.jobId !== record.jobId && canonicalPath(item.outputPath) !== key),
      ];
    });
    return { ...publicFields(record), exists: true, identityState: record.identity ? "VERIFIED" : "UNVERIFIED" };
  }

  async importExisting(filePaths: string[]): Promise<PreviewOutputImportResult> {
    let addedCount = 0;
    let duplicateCount = 0;
    const errors: string[] = [];
    const additions: StoredOutput[] = [];
    const known = new Set(this.history.outputs.map((item) => canonicalPath(item.outputPath)));
    for (const source of filePaths) {
      const resolved = path.resolve(source);
      const key = canonicalPath(resolved);
      if (known.has(key)) {
        duplicateCount += 1;
        continue;
      }
      try {
        if (path.extname(resolved).toLowerCase() !== ".mp4") throw new Error("只支援 MP4 預覽檔");
        const file = await stat(resolved);
        if (!file.isFile() || file.size < 1) throw new Error("檔案不存在或為空");
        const media = await this.probe.probe(resolved);
        if (!media.videoCodec) throw new Error("檔案沒有可辨識的影片軌");
        const displayWidth = media.displayWidth ?? media.width;
        const displayHeight = media.displayHeight ?? media.height;
        const portrait = Boolean(displayWidth && displayHeight && displayHeight > displayWidth);
        const resolution = OUTPUT_RESOLUTIONS.find((candidate) => {
          const dimensions = outputDimensions(candidate, portrait);
          return displayWidth === dimensions.width && displayHeight === dimensions.height;
        });
        const videoCodec =
          media.videoCodec?.toLowerCase() === "hevc" || media.videoCodec?.toLowerCase() === "h265"
            ? "H265"
            : media.videoCodec?.toLowerCase() === "h264"
              ? "H264"
              : undefined;
        const identity = await captureIdentity(resolved, file);
        if (!identity) throw new Error("影片於分析或建立指紋時已變更，請重新匯入。");
        additions.push({
          jobId: randomUUID(),
          identity,
          outputPath: resolved,
          fileName: path.basename(resolved),
          purpose: "UNKNOWN",
          origin: "IMPORTED_EXISTING",
          createdAt: file.birthtime.toISOString(),
          sizeBytes: file.size,
          durationMs: media.durationMs,
          resolution,
          videoCodec,
          aspectRatio: portrait ? "PORTRAIT_9_16" : "LANDSCAPE_16_9",
          successful: true,
        });
        known.add(key);
        addedCount += 1;
      } catch (error) {
        errors.push(`${path.basename(resolved)}：${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (additions.length) {
      await this.mutate((outputs) => {
        // Media probing happens outside the write queue; recheck at commit time.
        const committed = new Set(outputs.map((item) => canonicalPath(item.outputPath)));
        const unique = additions.filter((item) => {
          const key = canonicalPath(item.outputPath);
          if (committed.has(key)) {
            addedCount -= 1;
            duplicateCount += 1;
            return false;
          }
          committed.add(key);
          return true;
        });
        return [...unique.reverse(), ...outputs];
      });
    }
    return { cancelled: false, addedCount, duplicateCount, errors, history: await this.snapshot() };
  }

  async snapshot(): Promise<PreviewOutputHistorySnapshot> {
    const outputs = await Promise.all(
      this.history.outputs.map(async (item): Promise<PreviewOutputRecord> => {
        const file = await stat(item.outputPath).catch(() => undefined);
        const exists = Boolean(file?.isFile() && file.size > 0);
        const identityState: PreviewOutputIdentityState =
          exists && file ? identityStateFromStat(item, file) : "MISSING";
        return {
          ...publicFields(item),
          exists,
          sizeBytes: file?.isFile() ? file.size : item.sizeBytes,
          identityState,
          successful: identityState === "CHANGED" ? false : item.successful,
        };
      }),
    );
    return { schemaVersion: 1, outputs };
  }

  /**
   * Opens the record for viewing or playing. A replaced file is reported as CHANGED instead of
   * inheriting the original project, duration and completion marker.
   */
  async get(jobId: string): Promise<PreviewOutputRecord> {
    if (typeof jobId !== "string") throw new Error("預覽成品 ID 無效。");
    const record = this.history.outputs.find((item) => item.jobId === jobId);
    if (!record) throw new Error("找不到這筆預覽成品紀錄。");
    const file = await stat(record.outputPath).catch(() => undefined);
    if (!file?.isFile() || file.size < 1) throw new Error("預覽成品已移動、刪除或離線；可保留紀錄供日後核對。");
    const identityState = identityStateFromStat(record, file);
    return {
      ...publicFields(record),
      exists: true,
      sizeBytes: file.size,
      identityState,
      successful: identityState === "CHANGED" ? false : record.successful,
    };
  }

  /** Lookup for upload: verify the entire file, and bind subsequent operations to it. */
  async getForUpload(jobId: string, signal?: AbortSignal): Promise<VerifiedUploadOutput> {
    signal?.throwIfAborted();
    const output = await this.get(jobId);
    const record = this.history.outputs.find((item) => item.jobId === jobId);
    const identity = record?.identity;
    if (!record || !identity || output.identityState !== "VERIFIED")
      throw new Error(output.identityState === "CHANGED" ? CHANGED_MESSAGE : UNVERIFIED_MESSAGE);
    const digest = await fingerprintFile(output.outputPath, identity.version, signal).catch(() => undefined);
    signal?.throwIfAborted();
    if (digest !== identity.fingerprint) throw new Error(CHANGED_MESSAGE);
    const validateSource = async () => {
      signal?.throwIfAborted();
      const currentFile = await stat(output.outputPath).catch(() => undefined);
      signal?.throwIfAborted();
      const currentRecord = this.history.outputs.find((item) => item.jobId === jobId);
      if (
        currentRecord?.outputPath !== output.outputPath ||
        !currentRecord.identity ||
        currentRecord.identity.fingerprint !== identity.fingerprint ||
        !sameFileVersion(currentRecord.identity.version, identity.version) ||
        !currentFile?.isFile() ||
        !statMatchesIdentity(identity, currentFile)
      )
        throw new Error(CHANGED_MESSAGE);
    };
    await validateSource();
    return { ...output, validateSource };
  }

  /**
   * Explicit user confirmation that the file now at the recorded path is this output.
   * Captures a fresh identity in place and keeps every other field of the record.
   * Refuses when the file is missing, empty or unreadable.
   */
  async confirmIdentity(jobId: string): Promise<PreviewOutputRecord> {
    if (typeof jobId !== "string") throw new Error("預覽成品 ID 無效。");
    const record = this.history.outputs.find((item) => item.jobId === jobId);
    if (!record) throw new Error("找不到這筆預覽成品紀錄。");
    const identity = await captureIdentity(record.outputPath);
    if (!identity) throw new Error("預覽成品已移動、刪除或離線，無法確認；請先放回原檔再試。");
    await this.mutate((outputs) => outputs.map((item) => (item.jobId === jobId ? { ...item, identity } : item)));
    return this.get(jobId);
  }

  async removeRecord(jobId: string): Promise<PreviewOutputHistorySnapshot> {
    if (!this.history.outputs.some((item) => item.jobId === jobId)) throw new Error("找不到要移除的預覽成品紀錄。");
    await this.mutate((outputs) => outputs.filter((item) => item.jobId !== jobId));
    return this.snapshot();
  }

  private async mutate(mutator: (outputs: StoredOutput[]) => StoredOutput[]): Promise<void> {
    const operation = this.writeChain.then(async () => {
      const next: StoredHistory = {
        schemaVersion: 1,
        outputs: mutator(structuredClone(this.history.outputs)),
      };
      // Commit the in-memory snapshot only after its disk replacement succeeds.
      // Otherwise a failed save appears successful until the next restart.
      await this.saveNow(next);
      this.history = next;
    });
    this.writeChain = operation.catch(() => undefined);
    await operation;
  }

  private async saveNow(snapshot: StoredHistory = this.history): Promise<void> {
    const partial = `${this.historyPath}.${randomUUID()}.partial`;
    try {
      await writeFile(partial, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
      await rename(partial, this.historyPath);
    } finally {
      // A failed write/rename must not leave stray partial indexes behind.
      await rm(partial, { force: true }).catch(() => undefined);
    }
  }
}

/** A completed MP4 is not a failed render merely because its separate index could not be persisted. */
export async function registerCompletedRender(
  history: Pick<OutputHistoryStore, "registerRender">,
  result: ConcatRenderResult,
  projectName?: string,
  projectId?: string,
): Promise<ConcatRenderResult> {
  try {
    const registered = await history.registerRender(result, projectName, projectId);
    if (result.outputFileVersion !== undefined && registered.identityState === "UNVERIFIED") {
      result.historyWarning =
        "影片已產出，但成品檔案身分未能確認或已變更。請在歷史清單確認此檔案後再上傳，不需要重新轉檔。";
    }
  } catch (error) {
    result.historyWarning = `影片已產出，但無法保存成品紀錄：${error instanceof Error ? error.message : String(error)}。請從輸出位置手動加入 MP4，不需要重新轉檔。`;
    console.warn(result.historyWarning);
  }
  return result;
}

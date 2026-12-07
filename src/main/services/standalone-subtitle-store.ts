import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, stat } from "node:fs/promises";
import { writeFileAtomically } from "./atomic-output";
import path from "node:path";
import type { StandaloneSubtitleWorkspace, SubtitleCue } from "../../shared/domain";
import { validateSubtitleCues } from "../../shared/editing-rules";
import { subtitleCueRevision } from "./subtitle-ai-check";
import { serializeSrt } from "./subtitle-export";

const allowedVideos = new Map<string, string>();
export function authorizeSubtitleVideo(videoPath: string): string {
  const id = createHash("sha256").update(path.resolve(videoPath)).digest("hex");
  allowedVideos.set(id, path.resolve(videoPath));
  return `source-media://subtitle/${id}`;
}
export function resolveSubtitleVideo(id: string): string | undefined {
  return allowedVideos.get(id);
}
/** Revoke source-media URLs from the previously active project. */
export function clearAuthorizedSubtitleVideos(): void {
  allowedVideos.clear();
}

/**
 * Crash-consistent commit protocol (schema v1).
 *
 * A save touches three files (draft SRT, workspace.json, latest pointer). Each is replaced
 * atomically, but a kill between two replacements used to leave a mixed set. Now every write is
 * a redo transaction: first the whole target set (old and new bytes plus SHA-256) is persisted as
 * `<workspace>/txn.journal.json` with the shared atomic helper. That single rename is the COMMIT
 * POINT. Before it nothing user-visible changed (old snapshot); after it the new snapshot is
 * guaranteed, because recovery rolls the journal forward. Recovery runs before any read or write.
 *
 * The journal never stores paths. Targets are a fixed kind list whose paths are re-derived from
 * the validated workspace ID and the workspace's own fields, so a tampered journal cannot
 * redirect a write. A malformed journal fails closed and stays on disk as evidence.
 */
const JOURNAL_NAME = "txn.journal.json";
const JOURNAL_SCHEMA = "scenerywalker.standalone-subtitle.txn";
const JOURNAL_VERSION = 1;
const TARGET_KINDS = ["draft", "workspace", "pointer"] as const;
type TargetKind = (typeof TARGET_KINDS)[number];
interface JournalTarget {
  kind: TargetKind;
  /** Previous bytes, or null when the file did not exist. */
  before: string | null;
  beforeSha: string | null;
  after: string;
  afterSha: string;
}
interface Journal {
  schema: typeof JOURNAL_SCHEMA;
  version: typeof JOURNAL_VERSION;
  workspaceId: string;
  ownerProjectId: string | null;
  targets: JournalTarget[];
}

/** A journal that is malformed, tampered with or from an unknown version; never applied, never deleted. */
export class SubtitleJournalError extends Error {
  constructor(
    readonly journalPath: string,
    detail: string,
  ) {
    super(`字幕工作區的交易日誌無效或遭竄改（${detail}），已拒絕套用並保留為證據：${journalPath}`);
    this.name = "SubtitleJournalError";
  }
}

/** File operations, injectable so tests can simulate interruption at any step. */
export interface StandaloneSubtitleFileOps {
  writeAtomic: (filePath: string, text: string) => Promise<void>;
  remove: (filePath: string) => Promise<void>;
}
const defaultFileOps: StandaloneSubtitleFileOps = {
  writeAtomic: (filePath, text) => writeFileAtomically(filePath, text),
  remove: (filePath) => rm(filePath, { force: true }),
};

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");
const isEnoent = (error: unknown): boolean => (error as NodeJS.ErrnoException | undefined)?.code === "ENOENT";
async function readTextOrNull(file: string): Promise<string | null> {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    if (isEnoent(error)) return null;
    throw error;
  }
}
const shaOrNull = (text: string | null): string | null => (text === null ? null : sha256(text));

// One queue per workspace root, shared by every store instance in this process.
const rootLocks = new Map<string, Promise<unknown>>();

export class StandaloneSubtitleStore {
  private recovered = false;
  private quarantined = new Map<string, SubtitleJournalError>();
  private readonly ops: StandaloneSubtitleFileOps;

  constructor(
    private readonly root: string,
    ops: Partial<StandaloneSubtitleFileOps> = {},
  ) {
    this.ops = { ...defaultFileOps, ...ops };
  }
  /** Serializes every read and write of this workspace root and recovers pending journals first. */
  private exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const key = path.resolve(this.root);
    const run = async (): Promise<T> => {
      await this.recoverPending();
      return operation();
    };
    const queued = (rootLocks.get(key) ?? Promise.resolve()).then(run, run);
    rootLocks.set(key, queued);
    return queued;
  }
  private workspacePath(id: string): string {
    if (!/^[a-f0-9]{64}$/.test(id)) throw new Error("獨立字幕工作區識別碼無效。");
    return path.join(this.root, id, "workspace.json");
  }
  private journalPath(id: string): string {
    return path.join(path.dirname(this.workspacePath(id)), JOURNAL_NAME);
  }
  private draftPath(id: string, videoPath: string): string {
    return path.join(this.root, id, `${path.parse(videoPath).name}.ai-draft.srt`);
  }
  async create(
    videoPath: string,
    videoFingerprint: string,
    videoDurationMs: number,
    cues: SubtitleCue[],
    source?: { projectId: string; timelineRevision: number },
    ownerProjectId?: string,
  ): Promise<StandaloneSubtitleWorkspace> {
    const id = createHash("sha256")
      .update(`${videoFingerprint}\0${source?.projectId ?? ownerProjectId ?? "legacy"}\0${randomUUID()}`)
      .digest("hex");
    const workspace: StandaloneSubtitleWorkspace = {
      id,
      videoPath,
      videoFingerprint,
      videoDurationMs,
      cues,
      draftPath: this.draftPath(id, videoPath),
      updatedAt: new Date().toISOString(),
      ownerProjectId: source?.projectId ?? ownerProjectId,
      sourceProjectId: source?.projectId,
      sourceTimelineRevision: source?.timelineRevision,
      sourceCueRevisions: source
        ? Object.fromEntries(cues.map((cue) => [cue.id, subtitleCueRevision(cue)]))
        : undefined,
    };
    return this.exclusive(() => this.write(workspace));
  }
  async get(id: string, authorizePreview = true): Promise<StandaloneSubtitleWorkspace> {
    return this.exclusive(() => this.read(id, authorizePreview));
  }
  private async read(id: string, authorizePreview: boolean): Promise<StandaloneSubtitleWorkspace> {
    const file = this.workspacePath(id);
    const quarantined = this.quarantined.get(id);
    if (quarantined) throw quarantined;
    const workspace = JSON.parse(await readFile(file, "utf8")) as StandaloneSubtitleWorkspace;
    if (workspace.id !== id || !Array.isArray(workspace.cues)) throw new Error("獨立字幕工作區格式無效。");
    // The persisted draft path is untrusted; never let a modified workspace
    // turn a subtitle save into an arbitrary filesystem overwrite.
    if (
      typeof workspace.videoPath !== "string" ||
      typeof workspace.draftPath !== "string" ||
      path.resolve(workspace.draftPath) !== path.resolve(this.draftPath(id, workspace.videoPath))
    )
      throw new Error("字幕草稿儲存路徑與工作區不一致，已拒絕寫入。");
    // Preview authorization is a runtime capability, not trusted persisted data.
    // Older workspace files may already contain a stale or forged preview URL.
    delete workspace.previewUrl;
    if (authorizePreview) workspace.previewUrl = authorizeSubtitleVideo(workspace.videoPath);
    return workspace;
  }
  private latestPointerPath(projectId?: string): string {
    if (!projectId) return path.join(this.root, "latest.json"); // Preserve legacy drafts without auto-assigning them.
    if (!projectId.trim()) throw new Error("字幕專案識別碼無效。");
    // Legacy manifests may use short or non-UUID IDs; hashing also prevents path traversal.
    const key = createHash("sha256").update(projectId).digest("hex");
    return path.join(this.root, "latest-by-project", `${key}.json`);
  }
  async latest(projectId?: string, authorizePreview = true): Promise<StandaloneSubtitleWorkspace | null> {
    return this.exclusive(() => this.readLatest(projectId, authorizePreview));
  }
  private async readLatest(
    projectId: string | undefined,
    authorizePreview: boolean,
  ): Promise<StandaloneSubtitleWorkspace | null> {
    try {
      const pointer = JSON.parse(await readFile(this.latestPointerPath(projectId), "utf8")) as { id?: string };
      if (!pointer.id) return null;
      const workspace = await this.read(pointer.id, false);
      if (projectId && (workspace.ownerProjectId ?? workspace.sourceProjectId) !== projectId) return null;
      if (authorizePreview) workspace.previewUrl = authorizeSubtitleVideo(workspace.videoPath);
      return workspace;
    } catch (error) {
      if (error instanceof SubtitleJournalError) throw error;
      if (projectId) {
        // Safely expose pre-migration *project-linked* drafts, never arbitrary global VIDEO_FIRST drafts.
        const legacy = await this.readLatest(undefined, false);
        if (legacy?.sourceProjectId !== projectId) return null;
        if (authorizePreview) legacy.previewUrl = authorizeSubtitleVideo(legacy.videoPath);
        return legacy;
      }
      return null;
    }
  }
  async save(
    id: string,
    cues: SubtitleCue[],
    sourceCueRevisions?: Record<string, string>,
  ): Promise<StandaloneSubtitleWorkspace> {
    return this.exclusive(async () => {
      const current = await this.read(id, false);
      return this.write({
        ...current,
        cues,
        sourceCueRevisions: sourceCueRevisions ?? current.sourceCueRevisions,
        updatedAt: new Date().toISOString(),
      });
    });
  }
  private async atomic(filePath: string, text: string): Promise<void> {
    await mkdir(path.dirname(filePath), { recursive: true });
    await this.ops.writeAtomic(filePath, text);
  }
  private targetPath(kind: TargetKind, workspace: StandaloneSubtitleWorkspace): string {
    if (kind === "draft") return this.draftPath(workspace.id, workspace.videoPath);
    if (kind === "workspace") return this.workspacePath(workspace.id);
    return this.latestPointerPath(workspace.ownerProjectId);
  }
  private async write(workspace: StandaloneSubtitleWorkspace): Promise<StandaloneSubtitleWorkspace> {
    const sorted = validateSubtitleCues(workspace.cues).sort((a, b) => a.startMs - b.startMs);
    for (let i = 0; i < sorted.length; i++) {
      const cue = sorted[i];
      if (
        !Number.isFinite(cue.startMs) ||
        !Number.isFinite(cue.endMs) ||
        cue.startMs < 0 ||
        cue.endMs <= cue.startMs ||
        cue.endMs > workspace.videoDurationMs ||
        !cue.text.trim() ||
        (i > 0 && cue.startMs < sorted[i - 1].endMs)
      )
        throw new Error("字幕時間必須依序、不重疊且位於所選影片內。");
    }
    workspace.cues = sorted;
    const afters: Record<TargetKind, string> = {
      draft: sorted.length ? serializeSrt(sorted) : "",
      workspace: JSON.stringify({ ...workspace, previewUrl: undefined }, null, 2),
      pointer: JSON.stringify({ id: workspace.id }),
    };
    const targets: JournalTarget[] = [];
    for (const kind of TARGET_KINDS) {
      const before = await readTextOrNull(this.targetPath(kind, workspace));
      targets.push({ kind, before, beforeSha: shaOrNull(before), after: afters[kind], afterSha: sha256(afters[kind]) });
    }
    const journal: Journal = {
      schema: JOURNAL_SCHEMA,
      version: JOURNAL_VERSION,
      workspaceId: workspace.id,
      ownerProjectId: workspace.ownerProjectId ?? null,
      targets,
    };
    const journalFile = this.journalPath(workspace.id);
    // COMMIT POINT: once this rename lands the new snapshot is durable and recovery will finish it.
    await this.atomic(journalFile, JSON.stringify(journal));
    try {
      for (const target of targets) await this.atomic(this.targetPath(target.kind, workspace), target.after);
    } catch (error) {
      await this.abort(journalFile, workspace, targets, error);
    }
    try {
      await this.ops.remove(journalFile);
    } catch (error) {
      // Data is fully applied and recovery would be a no-op, but never report success past a failed cleanup.
      this.recovered = false;
      throw new AggregateError([error], "字幕已寫入，但無法清除交易日誌；請重新開啟後確認字幕內容。");
    }
    workspace.previewUrl = authorizeSubtitleVideo(workspace.videoPath);
    return structuredClone(workspace);
  }
  /** Best-effort restore of the old snapshot after a non-crash failure; always throws. */
  private async abort(
    journalFile: string,
    workspace: StandaloneSubtitleWorkspace,
    targets: JournalTarget[],
    cause: unknown,
  ): Promise<never> {
    const results = await Promise.allSettled(
      [...targets].reverse().map(async (target) => {
        const file = this.targetPath(target.kind, workspace);
        // Only undo what this transaction wrote; a file someone else changed meanwhile is left alone.
        if (shaOrNull(await readTextOrNull(file)) !== target.afterSha || target.beforeSha === target.afterSha) return;
        if (target.before === null) await this.ops.remove(file);
        else await this.atomic(file, target.before);
      }),
    );
    const failures = results.filter((result) => result.status === "rejected").map((result) => result.reason);
    if (!failures.length) {
      try {
        await this.ops.remove(journalFile);
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length) {
      // The committed journal stays, so the next open completes this save instead of exposing a mix.
      this.recovered = false;
      throw new AggregateError([cause, ...failures], "字幕存檔失敗，部分草稿檔案無法還原。");
    }
    throw cause;
  }
  /** Roll every committed-but-unfinished journal forward. Runs before any read or write. */
  private async recoverPending(): Promise<void> {
    if (this.recovered) return;
    this.quarantined = new Map();
    let entries: string[];
    try {
      entries = await readdir(this.root);
    } catch (error) {
      if (isEnoent(error)) {
        this.recovered = true;
        return;
      }
      throw error;
    }
    for (const id of entries.filter((entry) => /^[a-f0-9]{64}$/.test(entry))) {
      const journalFile = this.journalPath(id);
      let text: string | null;
      try {
        text = await readTextOrNull(journalFile);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOTDIR") continue;
        throw error;
      }
      if (text === null) continue;
      let parsed: { journal: Journal; workspace: StandaloneSubtitleWorkspace };
      try {
        parsed = this.parseJournal(text, id, journalFile);
      } catch (error) {
        if (!(error instanceof SubtitleJournalError)) throw error;
        this.quarantined.set(id, error);
        continue;
      }
      await this.rollForward(parsed.journal, parsed.workspace, journalFile);
    }
    this.recovered = true;
  }
  private async rollForward(journal: Journal, workspace: StandaloneSubtitleWorkspace, journalFile: string) {
    let conflicts = 0;
    for (const target of journal.targets) {
      const file = this.targetPath(target.kind, workspace);
      const currentSha = shaOrNull(await readTextOrNull(file));
      if (currentSha === target.afterSha) continue;
      // Only a file still in its pre-transaction state may be completed; anything else was rewritten externally.
      if (currentSha === target.beforeSha) await this.atomic(file, target.after);
      else conflicts += 1;
    }
    if (!conflicts) {
      await this.ops.remove(journalFile);
      return;
    }
    // Keep the journal as evidence under a new name so it is not replayed over the external change.
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const evidence = `${journalFile}.conflict-${stamp}-${randomUUID().slice(0, 8)}`;
    await rename(journalFile, evidence);
    console.warn(`字幕交易日誌還原時發現檔案已被外部修改，未覆寫；日誌已保留：${evidence}`);
  }
  private parseJournal(
    text: string,
    id: string,
    journalFile: string,
  ): { journal: Journal; workspace: StandaloneSubtitleWorkspace } {
    const fail = (detail: string): never => {
      throw new SubtitleJournalError(journalFile, detail);
    };
    let raw: Partial<Journal> | null;
    try {
      raw = JSON.parse(text) as Partial<Journal> | null;
    } catch {
      return fail("JSON 無法解析");
    }
    if (!raw || typeof raw !== "object" || raw.schema !== JOURNAL_SCHEMA) return fail("結構不符");
    if (raw.version !== JOURNAL_VERSION) return fail(`不支援的版本 ${String(raw.version)}`);
    if (raw.workspaceId !== id) return fail("工作區識別碼與所在目錄不符");
    if (raw.ownerProjectId !== null && typeof raw.ownerProjectId !== "string") return fail("專案識別碼無效");
    const targets = raw.targets;
    if (!Array.isArray(targets) || targets.length !== TARGET_KINDS.length) return fail("目標清單無效");
    for (const [index, target] of (targets as Partial<JournalTarget>[]).entries()) {
      if (
        !target ||
        target.kind !== TARGET_KINDS[index] ||
        typeof target.after !== "string" ||
        sha256(target.after) !== target.afterSha ||
        (target.before !== null && typeof target.before !== "string") ||
        shaOrNull(target.before ?? null) !== target.beforeSha
      )
        return fail("目標內容與雜湊不符");
    }
    const journal = raw as Journal;
    let workspace: StandaloneSubtitleWorkspace;
    try {
      workspace = JSON.parse(journal.targets[1].after) as StandaloneSubtitleWorkspace;
      if (
        workspace.id !== id ||
        typeof workspace.videoPath !== "string" ||
        typeof workspace.draftPath !== "string" ||
        path.resolve(workspace.draftPath) !== path.resolve(this.draftPath(id, workspace.videoPath)) ||
        (workspace.ownerProjectId ?? null) !== journal.ownerProjectId ||
        (JSON.parse(journal.targets[2].after) as { id?: string }).id !== id
      )
        return fail("目標路徑無法由工作區識別碼推導");
      this.targetPath("pointer", workspace);
    } catch (error) {
      if (error instanceof SubtitleJournalError) throw error;
      return fail("工作區內容無效");
    }
    return { journal, workspace };
  }
  async validateSource(workspace: StandaloneSubtitleWorkspace): Promise<void> {
    const file = await stat(workspace.videoPath);
    const fingerprint = createHash("sha256")
      .update(`${workspace.videoPath}\0${file.size}\0${file.mtimeMs}`)
      .digest("hex");
    if (fingerprint !== workspace.videoFingerprint) throw new Error("分析影片已變更，請重新分析後再使用此工作區。");
  }
}

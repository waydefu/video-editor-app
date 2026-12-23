import { createHash } from "node:crypto";
import { readFile, readdir, rm, rmdir, stat } from "node:fs/promises";
import path from "node:path";
import type { TemporaryArtifactInventory, TemporaryArtifactInventoryItem } from "../../shared/domain";
import { volumeRoot } from "./render-disk-space";

const MAX_DISCOVERED_ROOTS = 24;
const MAX_SCANNED_ENTRIES = 20_000;
const MAX_SCAN_DEPTH = 8;
const APP_OWNED_SIBLING = /^(?:\.?scenerywalker|v0?(?:77|78|79|80|81|82|83)(?:[-_.]|$))/i;
const REBUILDABLE_CACHE =
  /(?:^|[\\/])(?:preview-cache|proxy-cache|thumbnail-cache|thumbnails|waveforms?|analysis-cache|scenerywalkercache)(?:[\\/]|$)/i;

function artifactId(filePath: string): string {
  return `inventory:${createHash("sha256").update(path.resolve(filePath).toLowerCase()).digest("hex").slice(0, 24)}`;
}

function versionFromPath(filePath: string): string | undefined {
  const match = filePath.match(/(?:^|[\\/_.-])v?0?((?:77|78|79|80|81|82|83))(?:[\\/_.-]|$)/i);
  return match ? `0.${Number(match[1])}.0` : undefined;
}

async function discoverRegisteredRoots(configuredRoots: readonly string[]): Promise<string[]> {
  const roots = new Map<string, string>();
  const add = (candidate: string) => {
    const resolved = path.resolve(candidate);
    roots.set(resolved.toLowerCase(), resolved);
  };
  for (const configured of configuredRoots) {
    if (!path.isAbsolute(configured)) continue;
    add(configured);
    const parent = path.dirname(path.resolve(configured));
    const siblings = await readdir(parent, { withFileTypes: true }).catch(() => []);
    for (const sibling of siblings) {
      if (roots.size >= MAX_DISCOVERED_ROOTS) break;
      if (sibling.isDirectory() && APP_OWNED_SIBLING.test(sibling.name)) add(path.join(parent, sibling.name));
    }
  }
  return [...roots.values()];
}

/** `.<output name>.<checkpoint id>.resume`, see `RenderCheckpointStore.create`; a migrated one also names the version. */
const WORK_ROOT = /^\..+\.([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})(?:\.v\d{3})?\.resume$/i;
/** `SceneryWalkerMasters/<project id>/<picture signature>.mkv`, see `RenderCheckpointStore.saveVideoBaseMaster`. */
const BASE_MASTER = /[\\/]SceneryWalkerMasters[\\/][a-f0-9-]{8,80}[\\/]([a-f0-9]{64})\.mkv$/i;
/** A file written this recently may belong to a render whose record is not on disk yet. */
const ORPHAN_MINIMUM_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * Everything the saved render records mention, as one lower-case text, or undefined when it cannot be read
 * completely. Without that proof nothing may be called unused.
 */
async function savedRenderReferences(renderStateRoot: string): Promise<string | undefined> {
  try {
    const names = (await readdir(renderStateRoot)).filter(
      // Markers of finished jobs name the job on purpose; they do not need its files.
      (name) => name.endsWith(".json") && !name.endsWith(".v080-recovery-completed.json"),
    );
    const texts = await Promise.all(names.map((name) => readFile(path.join(renderStateRoot, name), "utf8")));
    return texts.join("\n").toLowerCase();
  } catch {
    return undefined;
  }
}

/** The identity of the render job a file was written for, when its location says so. */
function owningJob(filePath: string): string | undefined {
  const folder = filePath
    .split(/[\\/]/)
    .slice(0, -1)
    .map((name) => WORK_ROOT.exec(name)?.[1])
    .find(Boolean);
  return (folder ?? BASE_MASTER.exec(filePath)?.[1])?.toLowerCase();
}

/**
 * Deletes the chosen files. `inventory` must be a scan made just now: only what it proves unused is removed, and
 * a file that changed since is kept.
 */
export async function deleteUnusedArtifacts(
  inventory: TemporaryArtifactInventory,
  artifactIds: readonly string[],
): Promise<{ completedArtifactIds: string[]; skippedArtifactIds: string[]; releasedBytes: number }> {
  const completedArtifactIds: string[] = [];
  const skippedArtifactIds: string[] = [];
  let releasedBytes = 0;
  for (const id of new Set(artifactIds)) {
    const item = inventory.items.find((candidate) => candidate.artifactId === id);
    const observed = item?.safeToDelete ? await stat(item.path).catch(() => undefined) : undefined;
    if (
      !item ||
      !observed?.isFile() ||
      observed.size !== item.sizeBytes ||
      observed.mtime.toISOString() !== item.modifiedAt
    ) {
      skippedArtifactIds.push(id);
      continue;
    }
    try {
      await rm(item.path);
    } catch {
      skippedArtifactIds.push(id);
      continue;
    }
    completedArtifactIds.push(id);
    releasedBytes += item.sizeBytes;
    // Only succeeds once the job folder is empty.
    await rmdir(path.dirname(item.path)).catch(() => undefined);
  }
  return { completedArtifactIds, skippedArtifactIds, releasedBytes };
}

/** Read-only, bounded scan of configured TEMP roots and explicitly named
 * SceneryWalker/version siblings. It never walks a drive or arbitrary parent. */
export async function scanRegisteredTemporaryArtifacts(
  configuredRoots: readonly string[],
  known: TemporaryArtifactInventory,
  protectedSourcePaths: readonly string[] = [],
  /** Where render records are kept. With it, files of jobs that no record mentions are offered for deletion. */
  renderStateRoot?: string,
): Promise<TemporaryArtifactInventory> {
  const references = renderStateRoot ? await savedRenderReferences(renderStateRoot) : undefined;
  const roots = await discoverRegisteredRoots(configuredRoots);
  const knownByPath = new Map(known.items.map((item) => [path.resolve(item.path).toLowerCase(), item]));
  const discovered = new Map<string, TemporaryArtifactInventoryItem>(
    known.items.map((item) => [path.resolve(item.path).toLowerCase(), item]),
  );
  const protectedSources = new Set(
    protectedSourcePaths.filter(path.isAbsolute).map((item) => path.resolve(item).toLowerCase()),
  );
  let scanned = 0;
  for (const root of roots) {
    const pending: Array<{ directory: string; depth: number }> = [{ directory: root, depth: 0 }];
    let rootFileCount = 0;
    while (pending.length && scanned < MAX_SCANNED_ENTRIES) {
      const current = pending.pop()!;
      const entries = await readdir(current.directory, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (++scanned > MAX_SCANNED_ENTRIES) break;
        const itemPath = path.join(current.directory, entry.name);
        if (entry.isDirectory()) {
          if (current.depth < MAX_SCAN_DEPTH && !entry.isSymbolicLink())
            pending.push({ directory: itemPath, depth: current.depth + 1 });
          continue;
        }
        if (!entry.isFile()) continue;
        rootFileCount += 1;
        const resolved = path.resolve(itemPath);
        const key = resolved.toLowerCase();
        if (knownByPath.has(key)) continue;
        const metadata = await stat(resolved).catch(() => undefined);
        if (!metadata?.isFile()) continue;
        const partial = /\.partial(?:\.[^.]+)?$/i.test(entry.name) || /\.partial\.(?:mkv|mp4)$/i.test(entry.name);
        const rebuildable = !partial && REBUILDABLE_CACHE.test(resolved);
        const isProjectSource = protectedSources.has(key);
        const job = owningJob(resolved);
        const unused = Boolean(
          job &&
          references !== undefined &&
          !references.includes(job) &&
          !isProjectSource &&
          Date.now() - metadata.mtimeMs > ORPHAN_MINIMUM_AGE_MS,
        );
        discovered.set(key, {
          artifactId: artifactId(resolved),
          appVersion: versionFromPath(resolved),
          artifactType: partial ? "PARTIAL" : rebuildable && !isProjectSource ? "PREVIEW_CACHE" : "UNKNOWN",
          path: resolved,
          drive: volumeRoot(resolved),
          sizeBytes: metadata.size,
          createdAt: metadata.birthtime.toISOString(),
          modifiedAt: metadata.mtime.toISOString(),
          status: unused
            ? "DISPOSABLE"
            : partial
              ? "UNKNOWN"
              : rebuildable && !isProjectSource
                ? "REBUILDABLE_CACHE"
                : "UNKNOWN",
          referencedByCurrentCheckpoint: isProjectSource,
          safeToDelete: unused,
          safeToMove: false,
          reason: isProjectSource
            ? "此檔案是目前專案來源素材，即使位於 cache 命名路徑也禁止清理。"
            : unused
              ? "屬於已結束或已捨棄的轉檔工作；沒有任何專案的續轉紀錄用到它，且超過一天未變動。"
              : partial
                ? "未經 ffprobe 證明不可恢復的 partial，保守標記 UNKNOWN 並禁止清理。"
                : rebuildable
                  ? "位於 SceneryWalker 明確命名的可重建 cache，僅列為候選；尚未證明沒有 checkpoint／目前工作依賴，因此禁止直接刪除。"
                  : "無法由 checkpoint、內容指紋或明確 cache 類型證明用途，保守保留。",
        });
      }
    }
    if (
      !rootFileCount &&
      !known.items.some((item) => path.resolve(item.path).startsWith(path.resolve(root) + path.sep))
    ) {
      const resolved = path.resolve(root);
      discovered.set(`empty:${resolved.toLowerCase()}`, {
        artifactId: artifactId(`${resolved}${path.sep}.empty-root`),
        artifactType: "UNKNOWN",
        path: resolved,
        drive: volumeRoot(resolved),
        sizeBytes: 0,
        status: "UNKNOWN",
        referencedByCurrentCheckpoint: false,
        safeToDelete: false,
        safeToMove: false,
        reason: "已掃描的 SceneryWalker TEMP 目錄目前為空；未自動刪除目錄。",
      });
    }
  }
  const items = [...discovered.values()].sort((left, right) => right.sizeBytes - left.sizeBytes);
  return {
    capturedAt: new Date().toISOString(),
    roots,
    items,
    totalBytes: items.reduce((sum, item) => sum + item.sizeBytes, 0),
    immediatelyReclaimableBytes: items
      .filter((item) => item.safeToDelete)
      .reduce((sum, item) => sum + item.sizeBytes, 0),
    movableBytes: items.filter((item) => item.safeToMove).reduce((sum, item) => sum + item.sizeBytes, 0),
  };
}

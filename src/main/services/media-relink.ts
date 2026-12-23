import { opendir, stat } from "node:fs/promises";
import path from "node:path";
import type { MissingMedia, RelinkResult } from "../../shared/domain";
import { buildInsertionAudioPlan, usesPhotoSound } from "../../shared/insertion-audio-plan";
import { isLocalAbsolutePath } from "../../shared/local-path";
import { fileVersion } from "./file-version";
import { normalizedPathIdentity, previewCacheKey } from "./identity";
import { localRealpath } from "./local-realpath";
import { PHOTO_SOUND_FILE_NAME, type PhotoSound } from "./photo-sound";
import type { MediaLink, ProjectContext, ProjectStore } from "./project-store";
import { kindForPath } from "./source-service";

/** Copying between drives may round the modified time (FAT and exFAT keep it in two-second steps). */
const MODIFIED_TOLERANCE_MS = 2_000;
const FOLDER_SEARCH_LIMIT_MS = 60_000;

const PHOTO_SOUND_ID = "photo-sound";

interface ReferencedMedia extends MissingMedia {
  type: "SOURCE" | "BGM";
  sizeBytes: number;
  modifiedMs?: number;
}

/** Everything the project reads from disk. YouTube references without a local file yet are not "missing". */
function referencedMedia(store: ProjectStore): ReferencedMedia[] {
  const project = store.getProject();
  return [
    ...project.sources.map((asset) => ({
      id: asset.id,
      type: "SOURCE" as const,
      fileName: asset.fileName,
      filePath: asset.sourcePath || asset.blockedSourcePath || "",
      sizeBytes: asset.sizeBytes,
      modifiedMs: Date.parse(asset.fileModifiedAt),
    })),
    ...project.bgmTracks
      .filter((track) => track.sourcePath || track.sourceKind !== "YOUTUBE_REFERENCE")
      .map((track) => ({
        id: track.id,
        type: "BGM" as const,
        fileName: track.fileName,
        filePath: track.sourcePath || track.blockedSourcePath || "",
        sizeBytes: track.sizeBytes,
      })),
  ];
}

async function fileAt(filePath: string) {
  // Never stat a UNC path from a loaded project: Windows would authenticate to that host.
  if (!isLocalAbsolutePath(filePath)) return undefined;
  return stat(filePath).then(
    (item) => (item.isFile() ? item : undefined),
    () => undefined,
  );
}

/** Two files moved together keep their relative position: `E:\\trip\\a` → `F:\\new\\trip\\a` also maps `E:\\trip\\b`. */
function mapMovedPath(oldFile: string, newFile: string, otherOldFile: string): string | undefined {
  let oldRoot = path.dirname(oldFile);
  let newRoot = path.dirname(newFile);
  while (
    path.dirname(oldRoot) !== oldRoot &&
    path.dirname(newRoot) !== newRoot &&
    path.basename(oldRoot).toLowerCase() === path.basename(newRoot).toLowerCase()
  ) {
    oldRoot = path.dirname(oldRoot);
    newRoot = path.dirname(newRoot);
  }
  const relative = path.relative(oldRoot, otherOldFile);
  return !relative || relative.startsWith("..") || path.isAbsolute(relative) ? undefined : path.join(newRoot, relative);
}

export class MediaRelink {
  constructor(
    private readonly store: ProjectStore,
    private readonly searchLimitMs = FOLDER_SEARCH_LIMIT_MS,
    private readonly photoSound?: PhotoSound,
  ) {}

  async missing(): Promise<MissingMedia[]> {
    const lost = await this.missingMedia();
    // Several clips of one file are one thing to look for.
    const once = lost.filter(
      (item, index) =>
        !item.filePath ||
        lost.findIndex((other) => other.type === item.type && other.filePath === item.filePath) === index,
    );
    return [
      ...once.map(({ id, type, fileName, filePath }) => ({ id, type, fileName, filePath })),
      ...((await this.photoSoundMissing())
        ? [{ id: PHOTO_SOUND_ID, type: "SFX" as const, fileName: PHOTO_SOUND_FILE_NAME, filePath: "" }]
        : []),
    ];
  }

  /** Only matters while a photo in the film uses the sound; the output has none without it. */
  private async photoSoundMissing(): Promise<boolean> {
    if (!this.photoSound || (await this.photoSound.find())) return false;
    return usesPhotoSound(buildInsertionAudioPlan(this.store.getProject(), { purpose: "CONCAT", prependIntro: true }));
  }

  /** Id of a lost song that this file is (same name and size). */
  async lostMusic(filePath: string): Promise<string | undefined> {
    const current = await fileAt(filePath);
    const name = path.basename(filePath).toLowerCase();
    return (await this.missingMedia()).find(
      (item) => item.type === "BGM" && item.fileName.toLowerCase() === name && item.sizeBytes === current?.size,
    )?.id;
  }

  private async missingMedia(): Promise<ReferencedMedia[]> {
    const media = referencedMedia(this.store);
    const present = await Promise.all(media.map((item) => fileAt(item.filePath)));
    return media.filter((_, index) => !present[index]);
  }

  /**
   * The user picked the new place of one file; other lost files that moved with it are found as well.
   * The picked file may have different content (a re-export). Files found automatically must match name and size.
   */
  async relinkFile(id: string, pickedPath: string, context: ProjectContext): Promise<RelinkResult> {
    if (id === PHOTO_SOUND_ID && this.photoSound) {
      await this.photoSound.adopt(pickedPath);
      return {
        project: this.store.getProject(),
        relinkedCount: 1,
        missing: await this.missing(),
        stoppedEarly: false,
      };
    }
    const lost = await this.missingMedia();
    const target = lost.find((item) => item.id === id);
    if (!target) throw new Error("這個檔案已經找到了，不需要重新連結。");
    const picked = await this.linkFor(target, pickedPath, true);
    const moved = await Promise.all(
      lost.map(async (item) => {
        if (item === target) return undefined;
        // Another clip of the very same file follows the choice, whatever its content.
        if (item.type === "SOURCE" && target.type === "SOURCE" && item.filePath && item.filePath === target.filePath)
          return this.linkFor(item, pickedPath, true);
        const mapped = target.filePath && item.filePath && mapMovedPath(target.filePath, pickedPath, item.filePath);
        const candidates = [mapped, path.join(path.dirname(pickedPath), item.fileName)];
        for (const candidate of candidates) {
          if (!candidate) continue;
          const link = await this.linkFor(item, candidate, false).catch(() => undefined);
          if (link) return link;
        }
        return undefined;
      }),
    );
    return this.commit([picked, ...moved.filter((link) => link !== undefined)], context, false);
  }

  /** Looks through a folder and its subfolders for lost files with the same name and size. */
  async relinkFolder(folder: string, context: ProjectContext): Promise<RelinkResult> {
    if (!isLocalAbsolutePath(folder)) throw new Error("請選擇這台電腦上的資料夾，不支援網路路徑。");
    const lost = await this.missingMedia();
    const wanted = new Map<string, ReferencedMedia[]>();
    for (const item of lost) {
      const name = item.fileName.toLowerCase();
      wanted.set(name, [...(wanted.get(name) ?? []), item]);
    }
    const found = new Map<string, MediaLink>();
    let needsPhotoSound = await this.photoSoundMissing();
    let photoSoundFound = 0;
    const deadline = Date.now() + this.searchLimitMs;
    const pending = [folder];
    let stoppedEarly = false;
    while (pending.length && (found.size < lost.length || needsPhotoSound)) {
      const directory = pending.shift()!;
      try {
        for await (const entry of await opendir(directory)) {
          if (Date.now() > deadline) {
            stoppedEarly = true;
            break;
          }
          const entryPath = path.join(directory, entry.name);
          if (entry.isDirectory()) pending.push(entryPath);
          else if (entry.isFile()) {
            // The download site puts the uploader's name in front.
            if (needsPhotoSound && entry.name.toLowerCase().endsWith(PHOTO_SOUND_FILE_NAME))
              await this.photoSound!.adoptOriginal(entryPath).then(
                (found) => {
                  if (!found) return;
                  needsPhotoSound = false;
                  photoSoundFound = 1;
                },
                () => undefined,
              );
            for (const item of wanted.get(entry.name.toLowerCase()) ?? []) {
              const link = await this.linkFor(item, entryPath, false).catch(() => undefined);
              // Copies with the same name and size: prefer the one whose modified time also matches.
              if (link && (!found.has(item.id) || (link.sameContent && !found.get(item.id)!.sameContent)))
                found.set(item.id, link);
            }
          }
        }
      } catch {
        // A folder without permission does not end the search.
      }
      if (stoppedEarly) break;
    }
    const result = await this.commit([...found.values()], context, stoppedEarly);
    return { ...result, relinkedCount: result.relinkedCount + photoSoundFound };
  }

  private async linkFor(item: ReferencedMedia, candidate: string, picked: boolean): Promise<MediaLink> {
    if (!isLocalAbsolutePath(candidate)) throw new Error("請選擇這台電腦上的檔案，不支援網路路徑。");
    const current = await fileAt(candidate);
    if (!current) throw new Error("找不到選取的檔案。");
    const filePath = await localRealpath(candidate);
    const sameSize = current.size === item.sizeBytes;
    if (item.type === "BGM") {
      if (!sameSize)
        throw new Error(`這不是原本的「${item.fileName}」（檔案大小不同）。要換曲請到配樂頁移除後重新加入。`);
    } else {
      const asset = this.store.getAsset(item.id);
      if (!asset || kindForPath(filePath) !== asset.kind)
        throw new Error(`「${item.fileName}」要連結到${asset?.kind === "IMAGE" ? "照片" : "影片"}檔案。`);
      if (!picked && !sameSize) throw new Error("檔案大小不同。");
    }
    const modifiedAt = current.mtime.toISOString();
    const sourceFileVersion = fileVersion(current);
    return {
      id: item.id,
      type: item.type,
      previousPath: item.filePath,
      filePath,
      sizeBytes: current.size,
      fileModifiedAt: modifiedAt,
      sourceFileVersion,
      previewCacheKey: previewCacheKey({
        assetId: this.store.getAsset(item.id)?.sourceIdentity ?? item.id,
        sourcePath: filePath,
        sizeBytes: current.size,
        modifiedAt,
        sourceFileVersion,
      }),
      sameContent:
        sameSize &&
        (item.modifiedMs === undefined || Math.abs(current.mtimeMs - item.modifiedMs) <= MODIFIED_TOLERANCE_MS),
    };
  }

  private async commit(links: MediaLink[], context: ProjectContext, stoppedEarly: boolean): Promise<RelinkResult> {
    // One file can only stand for one lost file, but several clips may share it.
    const used = new Map(
      this.store
        .getProject()
        .sources.filter((asset) => asset.sourcePath && !links.some((link) => link.id === asset.id))
        .map((asset) => [normalizedPathIdentity(asset.sourcePath), asset.sourcePath] as const),
    );
    const accepted = links.filter((link) => {
      if (link.type === "BGM") return true;
      const identity = normalizedPathIdentity(link.filePath);
      const holder = used.get(identity);
      if (holder !== undefined && holder !== link.previousPath) return false;
      used.set(identity, link.previousPath);
      return true;
    });
    if (links.length && !accepted.length) throw new Error("這個檔案已經是專案裡的另一個素材，請選擇別的檔案。");
    const project = accepted.length ? await this.store.relinkMedia(accepted, context) : this.store.getProject();
    return { project, relinkedCount: accepted.length, missing: await this.missing(), stoppedEarly };
  }
}

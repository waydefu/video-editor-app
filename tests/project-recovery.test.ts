import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ProjectManifest, SourceAsset } from "../src/shared/domain";
import { expiredBackups, ProjectStore } from "../src/main/services/project-store";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

function asset(sourcePath: string): SourceAsset {
  return {
    id: "a".repeat(64),
    sourcePath,
    sourceIdentity: "a".repeat(64),
    fileName: path.basename(sourcePath),
    extension: ".mp4",
    kind: "VIDEO",
    sizeBytes: 4,
    fileCreatedAt: "2026-01-01T00:00:00.000Z",
    fileModifiedAt: "2026-01-01T00:00:00.000Z",
    addedAt: "2026-01-01T00:00:00.000Z",
    addedOrder: 0,
    sourcePolicy: "READ_ONLY",
    previewPolicy: "DERIVED_CACHE_ONLY_NOT_MASTER",
    previewCacheKey: "c".repeat(64),
    metadataState: "READY",
  };
}

/** A project saved on a "drive" folder that a test can unplug by renaming it. */
async function savedOnDrive() {
  const root = await mkdtemp(path.join(os.tmpdir(), "sw-recovery-"));
  roots.push(root);
  const drive = path.join(root, "drive");
  await mkdir(drive);
  const clip = path.join(root, "clip.mp4");
  await writeFile(clip, "data");
  const data = path.join(root, "data");
  const store = new ProjectStore(data);
  await store.initialize();
  await store.addAssets([asset(clip)]);
  const file = path.join(drive, "trip.swproj");
  await store.saveProjectAs(file, "trip");
  const restart = async () => {
    const next = new ProjectStore(data);
    await next.initialize();
    return next;
  };
  return {
    store,
    file,
    data,
    restart,
    unplug: () => rename(drive, `${drive}-unplugged`),
    plugIn: () => rename(`${drive}-unplugged`, drive),
    readFileProject: async () => JSON.parse(await readFile(file, "utf8")) as ProjectManifest,
  };
}

async function backups(store: ProjectStore): Promise<string[]> {
  return (await readdir(store.backupDirectory())).sort();
}

describe("project file on a drive that is not connected at startup", () => {
  it("says so, keeps working on the internal copy and writes the edits back once the drive returns", async () => {
    const project = await savedOnDrive();
    await project.unplug();
    const offline = await project.restart();
    expect(offline.getProjectFileState()).toMatchObject({
      filePath: project.file,
      recoveryNotice: expect.stringContaining("找不到專案檔"),
    });
    expect(offline.getProjectFileState().notWrittenBack).toBeUndefined();
    await offline.setSourceAudioVolume(77);
    expect(offline.getProjectFileState().notWrittenBack).toBe(true);
    await expect(offline.saveProject()).rejects.toThrow(/接上硬碟/);

    // A second offline start must not move the shared revision.
    const offlineAgain = await project.restart();
    expect(offlineAgain.getProject().sourceAudioVolumePercent).toBe(77);

    await project.plugIn();
    const online = await project.restart();
    expect(online.getProject().sourceAudioVolumePercent).toBe(77);
    expect(online.getProjectFileState().recoveryNotice).toContain("已接回");
    expect((await project.readFileProject()).sourceAudioVolumePercent).toBe(77);
    expect((await backups(online)).some((name) => name.includes("寫回前"))).toBe(true);

    expect((await project.restart()).getProjectFileState()).toEqual({ filePath: project.file });
  });

  it("writes back without a restart when the user presses save after reconnecting", async () => {
    const project = await savedOnDrive();
    await project.unplug();
    const offline = await project.restart();
    await offline.setSourceAudioVolume(61);
    await project.plugIn();
    await offline.saveProject();
    expect(offline.getProjectFileState().notWrittenBack).toBeUndefined();
    expect((await project.readFileProject()).sourceAudioVolumePercent).toBe(61);
    await offline.setSourceAudioVolume(62);
    expect((await project.readFileProject()).sourceAudioVolumePercent).toBe(62);
  });

  it("opens the file but keeps the local edits as a backup when both sides changed", async () => {
    const project = await savedOnDrive();
    await project.unplug();
    const offline = await project.restart();
    await offline.setSourceAudioVolume(77);
    await project.plugIn();
    const elsewhere = { ...(await project.readFileProject()), sourceAudioVolumePercent: 33 };
    await writeFile(project.file, JSON.stringify({ ...elsewhere, updatedAt: "2030-01-01T00:00:00.000Z" }));
    await expect(offline.saveProject()).rejects.toThrow(/別的地方被改過/);

    const online = await project.restart();
    expect(online.getProject().sourceAudioVolumePercent).toBe(33);
    expect(online.getProjectFileState().recoveryNotice).toContain("未合併");
    const kept = (await backups(online)).find((name) => name.includes("未合併"))!;
    const backup = JSON.parse(await readFile(path.join(online.backupDirectory(), kept), "utf8"));
    expect(backup.sourceAudioVolumePercent).toBe(77);
  });

  it("keeps a newer internal copy left behind by an older app version", async () => {
    const project = await savedOnDrive();
    const mirror = JSON.parse(await readFile(project.store.manifestPath, "utf8"));
    await writeFile(
      project.store.manifestPath,
      JSON.stringify({ ...mirror, sourceAudioVolumePercent: 77, updatedAt: "2030-01-01T00:00:00.000Z" }),
    );
    const reopened = await project.restart();
    expect(reopened.getProject().sourceAudioVolumePercent).toBe(100);
    expect(reopened.getProjectFileState().recoveryNotice).toContain("未合併");
  });

  it("starts even if the last autosave was interrupted and the drive is now missing", async () => {
    const project = await savedOnDrive();
    const previous = await readFile(project.file, "utf8");
    const next = `${JSON.stringify({ ...JSON.parse(previous), sourceAudioVolumePercent: 55 }, null, 2)}\n`;
    await writeFile(
      project.store.switchJournalPath,
      JSON.stringify([
        { filePath: project.file, previous, next },
        { filePath: project.store.manifestPath, previous, next },
      ]),
    );
    await writeFile(project.file, next);
    await project.unplug();
    const offline = await project.restart();
    expect(offline.getProject().sources).toHaveLength(1);
    expect(offline.getProjectFileState().recoveryNotice).toContain("找不到專案檔");
    await offline.setSourceAudioVolume(44);
    expect(offline.getProject().sourceAudioVolumePercent).toBe(44);
  });
});

describe("automatic project backups", () => {
  it("copies the state before an edit and opens it without touching the project file", async () => {
    const project = await savedOnDrive();
    await project.store.setSourceAudioVolume(20);
    await project.store.setSourceAudioVolume(10);
    // One per ten minutes: the second edit does not add another copy.
    const [name, ...others] = await backups(project.store);
    expect(others).toEqual([]);
    const backupPath = path.join(project.store.backupDirectory(), name);

    await expect(project.store.openProject(backupPath)).rejects.toThrow(/自動備份/);
    const { project: opened } = await project.store.openBackup(backupPath);
    expect(opened.sourceAudioVolumePercent).toBe(100);
    expect(project.store.getProjectFileState().filePath).toBeUndefined();
    await project.store.setSourceAudioVolume(5);
    expect((await project.readFileProject()).sourceAudioVolumePercent).toBe(10);
  });

  it("keeps the newest twenty and the last copy of each of the latest fourteen days", () => {
    const names = Array.from({ length: 30 }, (_, day) =>
      ["09-00-00", "18-00-00"].map((time) => `2026-11-${String(day + 1).padStart(2, "0")}_${time}.swproj`),
    ).flat();
    const kept = names.filter((name) => !expiredBackups(names).includes(name));
    expect(kept).toHaveLength(24);
    expect(kept[0]).toBe("2026-11-17_18-00-00.swproj");
    expect(kept.at(-1)).toBe("2026-11-30_18-00-00.swproj");
  });
});

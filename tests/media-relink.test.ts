import { mkdir, mkdtemp, realpath, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MediaProbe } from "../src/main/services/media-probe";
import { MediaRelink } from "../src/main/services/media-relink";
import { ProjectStore } from "../src/main/services/project-store";
import { SourceService } from "../src/main/services/source-service";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/** Two trimmed clips in `old/day1` and `old/day2`, with one reviewed subtitle. */
async function trip() {
  // The app stores resolved paths; Windows CI hands out a short (8.3) TEMP path.
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "sw-relink-")));
  roots.push(root);
  const files = [path.join(root, "old", "day1", "a.mp4"), path.join(root, "old", "day2", "b.mp4")];
  for (const file of files) {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, `bytes of ${path.basename(file)}`);
  }
  const store = new ProjectStore(path.join(root, "data"));
  await store.initialize();
  const probe = new MediaProbe();
  const measured = vi.spyOn(probe, "probe").mockResolvedValue({
    width: 640,
    height: 360,
    displayWidth: 640,
    displayHeight: 360,
    rotationDegrees: 0,
    durationMs: 10_000,
  });
  const sources = new SourceService(store, probe);
  await sources.importSelected(files);
  const byName = (name: string) => store.getProject().sources.find((asset) => asset.fileName === name)!;
  for (const name of ["a.mp4", "b.mp4"]) {
    await sources.ensureMetadata(byName(name).id);
    await store.setPreviewRange(byName(name).id, 1_000, 9_000);
  }
  await store.setSubtitleCues([
    { id: "cue", startMs: 0, endMs: 1_000, timelineScope: "MAIN", text: "A", reviewStatus: "CONFIRMED" },
  ]);
  const relink = new MediaRelink(store);
  return { root, files, store, sources, measured, relink, byName };
}

describe("relinking media that moved", () => {
  it("finds everything that moved together from one picked file and keeps the edits", async () => {
    const { root, store, sources, measured, relink, byName } = await trip();
    expect(await relink.missing()).toEqual([]);
    await rename(path.join(root, "old"), path.join(root, "new"));
    expect((await relink.missing()).map((item) => item.fileName).sort()).toEqual(["a.mp4", "b.mp4"]);

    const { id } = byName("a.mp4");
    const moved = path.join(root, "new", "day1", "a.mp4");
    const result = await relink.relinkFile(id, moved, store.getProjectContext());
    expect(result).toMatchObject({ relinkedCount: 2, missing: [] });
    expect(byName("b.mp4").sourcePath).toBe(path.join(root, "new", "day2", "b.mp4"));
    expect(byName("a.mp4")).toMatchObject({ id, previewRange: { inMs: 1_000, outMs: 9_000 }, metadataState: "READY" });
    expect(store.getProject().subtitleCues[0].reviewStatus).toBe("CONFIRMED");
    await sources.ensureMetadata(id);
    expect(measured).toHaveBeenCalledTimes(2);

    // Undo goes back to an earlier edit, not to the place the file no longer is.
    expect((await store.undo()).sources.every((asset) => asset.sourcePath.includes(`${path.sep}new${path.sep}`))).toBe(
      true,
    );
    // Importing the new location again is recognised as the same clip.
    expect(await sources.importSelected([moved])).toMatchObject({ addedCount: 0, duplicateCount: 1 });
  });

  it("searches a folder by name and size, and leaves a different file with the same name alone", async () => {
    const { root, store, relink, byName } = await trip();
    await rename(path.join(root, "old"), path.join(root, "x"));
    const target = path.join(root, "archive", "deep");
    await mkdir(target, { recursive: true });
    await rename(path.join(root, "x", "day1", "a.mp4"), path.join(target, "a.mp4"));
    await writeFile(path.join(target, "b.mp4"), "something else entirely");
    const result = await relink.relinkFolder(path.join(root, "archive"), store.getProjectContext());
    expect(result).toMatchObject({ relinkedCount: 1, stoppedEarly: false });
    expect(result.missing.map((item) => item.fileName)).toEqual(["b.mp4"]);
    expect(byName("a.mp4").sourcePath).toBe(path.join(target, "a.mp4"));
  });

  it("accepts a re-exported file the user picked: measured again, trim kept, subtitles need review", async () => {
    const { root, files, store, sources, measured, relink, byName } = await trip();
    const { id } = byName("a.mp4");
    await rm(files[0]);
    const replacement = path.join(root, "a-v2.mp4");
    await writeFile(replacement, "a new export");
    await relink.relinkFile(id, replacement, store.getProjectContext());
    expect(store.getAsset(id)).toMatchObject({ fileName: "a-v2.mp4", metadataState: "PENDING" });
    expect(store.getProject().subtitleCues[0].reviewStatus).not.toBe("CONFIRMED");
    await sources.ensureMetadata(id);
    expect(measured).toHaveBeenCalledTimes(3);
    expect(store.getAsset(id)!.previewRange).toEqual({ inMs: 1_000, outMs: 9_000 });
  });

  it("refuses a file of another kind or one that is already in the project", async () => {
    const { root, files, store, relink, byName } = await trip();
    const { id } = byName("a.mp4");
    await rm(files[0]);
    const photo = path.join(root, "photo.jpg");
    await writeFile(photo, "jpg");
    const context = store.getProjectContext();
    await expect(relink.relinkFile(id, photo, context)).rejects.toThrow(/影片檔案/);
    await expect(relink.relinkFile(id, files[1], context)).rejects.toThrow(/另一個素材/);
    await expect(relink.relinkFile(byName("b.mp4").id, files[1], context)).rejects.toThrow(/已經找到/);
  });

  it("finds moved music too, but not another song", async () => {
    const { root, store, relink } = await trip();
    const song = path.join(root, "song.mp3");
    await writeFile(song, "music");
    const track = {
      id: "song",
      sourcePath: song,
      fileName: "song.mp3",
      sizeBytes: (await stat(song)).size,
      durationMs: 5_000,
      sourceInMs: 0,
      sourceOutMs: 5_000,
      timelineInMs: 0,
      timelineOutMs: 5_000,
      fadeInMs: 0,
      fadeOutMs: 0,
      volumePercent: 50,
      sourcePolicy: "READ_ONLY" as const,
      addedAt: "2026-01-01T00:00:00.000Z",
    };
    await store.addBgmTracks([track]);
    const moved = path.join(root, "music", "song.mp3");
    await mkdir(path.dirname(moved));
    await rename(song, moved);
    await utimes(moved, new Date(0), new Date(0));
    const other = path.join(root, "other.mp3");
    await writeFile(other, "another song");
    await expect(relink.relinkFile("song", other, store.getProjectContext())).rejects.toThrow(/不是原本的/);
    await relink.relinkFolder(root, store.getProjectContext());
    expect(store.getProject().bgmTracks[0]).toMatchObject({ sourcePath: moved, volumePercent: 50 });
  });
});

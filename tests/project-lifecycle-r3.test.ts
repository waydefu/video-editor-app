import { link, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { afterEach, expect, it, vi } from "vitest";
import { ProjectStore, projectSubtitleSnapshotToken } from "../src/main/services/project-store";
import { SourceService } from "../src/main/services/source-service";
import { BgmService } from "../src/main/services/bgm-service";
import type { MediaProbe } from "../src/main/services/media-probe";
import { UserPreferencesStore } from "../src/main/services/user-preferences";
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
async function setup() {
  const root = await mkdtemp(path.join(os.tmpdir(), "sw-r3-project-"));
  roots.push(root);
  const store = new ProjectStore(path.join(root, "data"));
  await store.initialize();
  const service = new SourceService(store, {} as MediaProbe);
  return { root, store, service };
}
function holdQueue(store: ProjectStore) {
  const internal = store as unknown as { writeChain: Promise<void> };
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  internal.writeChain = gate;
  return { release, queued: () => internal.writeChain };
}
function holdProbe() {
  let complete!: (value: unknown) => void;
  let entered!: () => void;
  const ready = new Promise<void>((resolve) => (entered = resolve));
  const probe = {
    probe: () => {
      entered();
      return new Promise((resolve) => (complete = resolve));
    },
  } as unknown as MediaProbe;
  return { probe, ready, complete: (value: unknown) => complete(value) };
}
it("cancels source import waiting behind an already-running project write", async () => {
  const { root, store, service } = await setup();
  const file = path.join(root, "photo.jpg");
  await writeFile(file, "fixture");
  const held = holdQueue(store);
  const before = held.queued();
  const controller = new AbortController();
  const pending = service.importSelected([file], controller.signal);
  await vi.waitFor(() => expect(held.queued()).not.toBe(before));
  controller.abort();
  held.release();
  const result = await pending;
  expect(result).toMatchObject({ cancelled: true, addedCount: 0 });
  expect(store.getProject().sources).toHaveLength(0);
});
it("reports only the assets actually committed by overlapping imports", async () => {
  const { root, store, service } = await setup();
  const file = path.join(root, "same.jpg");
  await writeFile(file, "fixture");
  const held = holdQueue(store);
  const before = held.queued();
  const one = service.importSelected([file]);
  await vi.waitFor(() => expect(held.queued()).not.toBe(before));
  const queuedOne = held.queued();
  const two = service.importSelected([file]);
  await vi.waitFor(() => expect(held.queued()).not.toBe(queuedOne));
  held.release();
  const results = await Promise.all([one, two]);
  expect(results.map((x) => x.addedCount).sort()).toEqual([0, 1]);
  expect(results.map((x) => x.duplicateCount).sort()).toEqual([0, 1]);
  expect(results.flatMap((x) => x.addedAssetIds)).toHaveLength(1);
});
it("does not commit a final BGM probe result after cancellation", async () => {
  const { root, store } = await setup();
  const file = path.join(root, "one.mp3");
  await writeFile(file, "fixture");
  const hold = holdProbe();
  const controller = new AbortController();
  const pending = new BgmService(store, hold.probe).importSelected([file], controller.signal);
  await hold.ready;
  controller.abort();
  hold.complete({ durationMs: 1000, audioCodec: "mp3" });
  const result = await pending;
  expect(result).toMatchObject({ cancelled: true, addedCount: 0 });
  expect(store.getProject().bgmTracks).toHaveLength(0);
});
it("appends independently probed BGM batches to the current commit-time timeline tail", async () => {
  const { root, store } = await setup();
  const first = path.join(root, "one.mp3"),
    second = path.join(root, "two.mp3");
  await writeFile(first, "fixture");
  await writeFile(second, "fixture");
  const one = holdProbe(),
    two = holdProbe();
  const pendingOne = new BgmService(store, one.probe).importSelected([first]);
  const pendingTwo = new BgmService(store, two.probe).importSelected([second]);
  await Promise.all([one.ready, two.ready]);
  one.complete({ durationMs: 1000, audioCodec: "mp3" });
  await pendingOne;
  two.complete({ durationMs: 1000, audioCodec: "mp3" });
  await pendingTwo;
  expect(store.getProject().bgmTracks.map((x) => [x.timelineInMs, x.timelineOutMs])).toEqual([
    [0, 1000],
    [1000, 2000],
  ]);
});
it("rejects competing duplicate YouTube reference imports and reports actual inserted tracks", async () => {
  const { store } = await setup();
  const service = new BgmService(store, {} as MediaProbe);
  const results = await Promise.all([
    service.addYoutubeReferences(["https://youtu.be/abcdefghijk"]),
    service.addYoutubeReferences(["https://www.youtube.com/watch?v=abcdefghijk"]),
  ]);
  expect(results.map((result) => result.addedCount).sort()).toEqual([0, 1]);
  expect(store.getProject().bgmTracks).toHaveLength(1);
});
it("rejects stale technical metadata when the underlying file changes during the probe", async () => {
  const { root, store, service } = await setup();
  const file = path.join(root, "one.mp4");
  await writeFile(file, "original");
  const imported = await service.importSelected([file]);
  const id = imported.addedAssetIds[0];
  const hold = holdProbe();
  const pending = new SourceService(store, hold.probe).ensureMetadata(id);
  await hold.ready;
  await writeFile(file, "new-longer-content");
  hold.complete({
    durationMs: 1000,
    width: 100,
    height: 100,
    displayWidth: 100,
    displayHeight: 100,
    rotationDegrees: 0,
  });
  await expect(pending).rejects.toThrow();
  expect(store.getAsset(id)?.metadataState).not.toBe("READY");
});
it("does not return ready metadata from a replacement project when given a stale context", async () => {
  const { root, store, service } = await setup();
  const file = path.join(root, "one.jpg");
  await writeFile(file, "fixture");
  await service.importSelected([file]);
  const stale = store.getProjectContext();
  await store.newProject();
  const imported = await service.importSelected([file]);
  const id = imported.addedAssetIds[0];
  await store.updateAsset({
    ...store.getAsset(id)!,
    metadataState: "READY",
    mediaInfo: { displayWidth: 100, displayHeight: 100, rotationDegrees: 0 },
  });
  await expect(service.ensureMetadata(id, undefined, stale)).rejects.toMatchObject({
    name: "StaleProjectContextError",
  });
});
it("keeps committed project and undo/redo consistent even when one change subscriber throws", async () => {
  const { store } = await setup();
  const unsubscribe = store.subscribe(() => {
    throw new Error("observer fault");
  });
  const listener = vi.fn();
  store.subscribe(listener);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    await expect(store.setSourceAudioVolume(55)).resolves.toMatchObject({ sourceAudioVolumePercent: 55 });
    expect(listener).toHaveBeenCalledTimes(1);
    await expect(store.undo()).resolves.toMatchObject({ sourceAudioVolumePercent: 100 });
    expect(store.getHistoryState()).toMatchObject({ canUndo: false, canRedo: true });
    await expect(store.redo()).resolves.toMatchObject({ sourceAudioVolumePercent: 55 });
  } finally {
    unsubscribe();
    warn.mockRestore();
  }
});
it("does not publish unsuccessful preference writes in memory and preserves the last durable value", async () => {
  const { root } = await setup();
  const store = new UserPreferencesStore(path.join(root, "settings-data"));
  await store.initialize();
  await store.update({ viewMode: "GRID" });
  await rename(store.settingsPath, `${store.settingsPath}.backup`);
  await mkdir(store.settingsPath);
  try {
    await expect(store.update({ viewMode: "LIST" })).rejects.toThrow();
    expect(store.snapshot().viewMode).toBe("GRID");
  } finally {
    await rm(store.settingsPath, { recursive: true, force: true });
    await rename(`${store.settingsPath}.backup`, store.settingsPath);
  }
  expect(JSON.parse(await readFile(store.settingsPath, "utf8")).viewMode).toBe("GRID");
});
it("preserves corrupt preference bytes before recovering defaults", async () => {
  const { root } = await setup();
  const store = new UserPreferencesStore(path.join(root, "settings-data"));
  await store.initialize();
  await writeFile(store.settingsPath, "{unfinished settings");
  await store.initialize();
  const files = await readdir(path.dirname(store.settingsPath));
  const backup = files.find((name) => name.startsWith(path.basename(store.settingsPath) + ".corrupt-"));
  expect(backup).toBeDefined();
  expect(await readFile(path.join(path.dirname(store.settingsPath), backup!), "utf8")).toBe("{unfinished settings");
});

it("preserves a recovery journal and blocks further named-project edits when autosave rollback is interrupted", async () => {
  const { root, store } = await setup();
  const saved = path.join(root, "saved.swproj");
  await store.saveProjectAs(saved, "Saved");
  const previous = await readFile(saved, "utf8");
  const internal = store as unknown as { writeTextFile: (filePath: string, bytes: string) => Promise<void> };
  const original = internal.writeTextFile.bind(store);
  const fault = vi.spyOn(internal, "writeTextFile").mockImplementation(async (filePath, bytes) => {
    if (filePath === store.manifestPath && JSON.parse(bytes).sourceAudioVolumePercent === 55)
      throw new Error("manifest write interrupted");
    if (filePath === saved && bytes === previous) throw new Error("rollback interrupted");
    return original(filePath, bytes);
  });
  try {
    await expect(store.setSourceAudioVolume(55)).rejects.toThrow("manifest write interrupted");
    expect(store.getProject().sourceAudioVolumePercent).toBe(100);
    expect(JSON.parse(await readFile(saved, "utf8")).sourceAudioVolumePercent).toBe(55);
    await expect(store.setSourceAudioVolume(44)).rejects.toThrow(/尚未復原/);
    await expect(readFile(store.switchJournalPath, "utf8")).resolves.toContain(saved.replaceAll("\\", "\\\\"));
  } finally {
    fault.mockRestore();
  }
  const reopened = new ProjectStore(path.join(root, "data"));
  await reopened.initialize();
  expect(reopened.getProject().sourceAudioVolumePercent).toBe(100);
  expect(await readFile(saved, "utf8")).toBe(previous);
  await expect(readFile(store.switchJournalPath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
});

it("does not apply an ordinary save queued behind a project replacement", async () => {
  const { root, store } = await setup();
  const saved = path.join(root, "saved.swproj");
  await store.saveProjectAs(saved, "Saved");
  const first = store.newProject();
  const stale = store.saveProject();
  await first;
  await expect(stale).rejects.toMatchObject({ name: "StaleProjectContextError" });
  expect(store.getProjectFileState().filePath).toBeUndefined();
});

it("does not downgrade ready metadata when an older probe of the same version fails", async () => {
  const { root, store, service } = await setup();
  const file = path.join(root, "one.mp4");
  await writeFile(file, "fixture");
  const id = (await service.importSelected([file])).addedAssetIds[0];
  let rejectProbe!: (e: Error) => void;
  let entered!: () => void;
  const ready = new Promise<void>((resolve) => (entered = resolve));
  const slow = {
    probe: () => {
      entered();
      return new Promise((_resolve, reject) => (rejectProbe = reject));
    },
  } as unknown as MediaProbe;
  const first = new SourceService(store, slow).ensureMetadata(id);
  await ready;
  const second = new SourceService(store, {
    probe: async () => ({ width: 100, height: 100, displayWidth: 100, displayHeight: 100, rotationDegrees: 0 }),
  } as unknown as MediaProbe);
  await second.ensureMetadata(id);
  rejectProbe(new Error("probe timed out"));
  expect((await first).metadataState).toBe("READY");
  expect(store.getAsset(id)?.metadataState).toBe("READY");
});

it("refuses to open the managed default manifest as an independently saved project", async () => {
  const { store } = await setup();
  const previous = store.getProject();
  await expect(store.openProject(store.manifestPath)).rejects.toThrow(/原始素材|內部/);
  expect(store.getProjectFileState().filePath).toBeUndefined();
  expect(store.getProject().id).toBe(previous.id);
});

it("does not overwrite a read-only source when called directly through Save As", async () => {
  const { root, store, service } = await setup();
  const file = path.join(root, "source.mp4");
  await writeFile(file, "source bytes");
  await service.importSelected([file]);
  await expect(store.saveProjectAs(file, "Oops")).rejects.toThrow();
  expect(await readFile(file, "utf8")).toBe("source bytes");
});

it("rejects a .swproj named hard-link alias to a source before Save As", async () => {
  const { root, store, service } = await setup();
  const file = path.join(root, "source.mp4");
  await writeFile(file, "source bytes");
  await service.importSelected([file]);
  const alias = path.join(root, "alias.swproj");
  await link(file, alias);
  await expect(store.saveProjectAs(alias, "Oops")).rejects.toThrow(/原始素材/);
  expect(await readFile(file, "utf8")).toBe("source bytes");
  expect(await readFile(alias, "utf8")).toBe("source bytes");
});

it("invalidates only the affected scope's persisted confirmed subtitles when its visual timeline changes", async () => {
  const { root, store, service } = await setup();
  const file = path.join(root, "video.mp4");
  await writeFile(file, "video");
  const imported = await service.importSelected([file]);
  const asset = imported.project.sources[0];
  await store.updateAsset({ ...asset, metadataState: "READY", mediaInfo: { durationMs: 10_000 } });
  await store.setIntroSegments([
    { id: "intro", assetId: asset.id, fileName: asset.fileName, inMs: 0, outMs: 3000, score: 90, reasons: [] },
  ]);
  await store.setSubtitleCues([
    { id: "main", timelineScope: "MAIN", startMs: 0, endMs: 2000, text: "main", reviewStatus: "CONFIRMED" },
    { id: "intro", timelineScope: "INTRO", startMs: 0, endMs: 1000, text: "intro", reviewStatus: "CONFIRMED" },
  ]);
  await store.setZoomSegments(asset.id, [
    { id: "zoom", startMs: 0, endMs: 3000, zoomPercent: 125, centerXPercent: 25, centerYPercent: 75 },
  ]);
  expect(store.getProject().subtitleCues.find((c) => c.id === "main")?.reviewStatus).toBe("DRAFT");
  expect(store.getProject().subtitleCues.find((c) => c.id === "intro")?.reviewStatus).toBe("CONFIRMED");
  await store.setSubtitleCues((current) =>
    current.subtitleCues.map((c) => (c.id === "intro" ? { ...c, text: "intro edited" } : c)),
  );
  expect(store.getProject().subtitleCues.find((c) => c.id === "main")?.reviewStatus).toBe("DRAFT");
  const reopened = new ProjectStore(path.join(root, "data"));
  expect((await reopened.initialize()).subtitleCues.find((c) => c.id === "main")?.reviewStatus).toBe("DRAFT");
});

it("demotes legacy scope-stale confirmations when opening a saved project", async () => {
  const { root, store, service } = await setup();
  const file = path.join(root, "photo.jpg");
  await writeFile(file, "photo");
  await service.importSelected([file]);
  const project = await store.setSubtitleCues([
    { id: "cue", timelineScope: "MAIN", startMs: 0, endMs: 1000, text: "old", reviewStatus: "CONFIRMED" },
  ]);
  await writeFile(store.manifestPath, JSON.stringify({ ...project, mainSubtitleReviewRevision: -1 }));
  const reopened = new ProjectStore(path.join(root, "data"));
  expect((await reopened.initialize()).subtitleCues.find((c) => c.id === "cue")?.reviewStatus).toBe("DRAFT");
});

it("rejects a stale subtitle list snapshot inside the write queue", async () => {
  const { root, store, service } = await setup();
  const file = path.join(root, "photo.jpg");
  await writeFile(file, "photo");
  await service.importSelected([file]);
  await store.setSubtitleCues([{ id: "cue", startMs: 0, endMs: 1000, text: "first" }]);
  const before = store.getProject();
  const token = projectSubtitleSnapshotToken(before);
  const newer = store.setSubtitleCues([{ ...before.subtitleCues[0], text: "newer" }]);
  const stale = store.setSubtitleCues([{ ...before.subtitleCues[0], text: "stale" }], token);
  await newer;
  await expect(stale).rejects.toThrow(/字幕或時間線已有新版/);
  expect(store.getProject().subtitleCues[0].text).toBe("newer");
});

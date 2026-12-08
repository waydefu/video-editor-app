import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ProjectManifest, SourceAsset } from "../src/shared/domain";
import { ProjectStore } from "../src/main/services/project-store";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function setup() {
  const root = await mkdtemp(path.join(os.tmpdir(), "sw-history-share-"));
  roots.push(root);
  const store = new ProjectStore(root);
  await store.initialize();
  return { root, store };
}

function source(root: string, name: string): SourceAsset {
  const sourcePath = path.join(root, `${name}.mp4`);
  return {
    id: name,
    sourceIdentity: name,
    sourcePath,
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
    previewCacheKey: name,
    metadataState: "READY",
    mediaInfo: { durationMs: 12000, width: 100, height: 100 },
  };
}

interface Internals {
  current: ProjectManifest;
  undoStack: ProjectManifest[];
  redoStack: ProjectManifest[];
}
const internals = (store: ProjectStore) => store as unknown as Internals;

function deepFreeze<T>(value: T, seen = new Set<unknown>()): T {
  if (typeof value !== "object" || value === null || seen.has(value)) return value;
  seen.add(value);
  Object.freeze(value);
  for (const child of Object.values(value)) deepFreeze(child, seen);
  return value;
}
/** Freezes every stored state; any later in-place mutation of a shared subtree then throws (ESM is strict). */
function freezeStored(store: ProjectStore): void {
  const state = internals(store);
  const seen = new Set<unknown>();
  deepFreeze(state.current, seen);
  for (const snapshot of [...state.undoStack, ...state.redoStack]) deepFreeze(snapshot, seen);
}

const json = (value: unknown) => JSON.stringify(value);

describe("ProjectStore structural-sharing history (ADR-0071 stage 1)", () => {
  it("undo and redo reproduce earlier states byte for byte after many edits", async () => {
    const { root, store } = await setup();
    const states: string[] = [json(store.getProject())];
    const record = (project: ProjectManifest) => states.push(json(project));
    record(await store.addAssets([source(root, "a"), source(root, "b"), source(root, "c")]));
    record(await store.setSourceAudioVolume(70));
    record(await store.setSortMode("ADDED_ORDER"));
    record(await store.removeMainAsset("a"));
    record(await store.setSourceAudioVolume(55));
    record(await store.setTimelineTransitionSeconds(0.5));
    record(await store.moveTimelineAsset("c", 0));
    // Undo walks back through every recorded state; updatedAt is refreshed by design, so it is not compared.
    const strip = (text: string) => {
      const project = JSON.parse(text) as ProjectManifest;
      return json({ ...project, updatedAt: "" });
    };
    for (let index = states.length - 2; index >= 0; index -= 1) {
      expect(strip(json(await store.undo()))).toBe(strip(states[index]));
    }
    expect(store.getHistoryState().canUndo).toBe(false);
    for (let index = 1; index < states.length; index += 1) {
      expect(strip(json(await store.redo()))).toBe(strip(states[index]));
    }
    expect(store.getHistoryState().canRedo).toBe(false);
    // The persisted manifest matches the in-memory state.
    const onDisk = JSON.parse(await readFile(store.manifestPath, "utf8")) as ProjectManifest;
    expect(json(onDisk)).toBe(json(store.getProject()));
  });

  it("later edits never change stored snapshots (frozen history)", async () => {
    const { root, store } = await setup();
    await store.addAssets([source(root, "a"), source(root, "b")]);
    freezeStored(store);
    const edits: Array<() => Promise<unknown>> = [
      () => store.setSourceAudioVolume(60),
      () => store.setSortMode("ADDED_ORDER"),
      () => store.removeMainAsset("b"),
      () => store.setProjectColorSettings({ introPresetId: "WARM_GOLDEN", applyToMain: true }),
      () => store.setSourceAudioVolume(65),
    ];
    for (const edit of edits) {
      const before = [...internals(store).undoStack, internals(store).current].map(json);
      await edit();
      freezeStored(store);
      const after = [...internals(store).undoStack].map(json);
      expect(after.slice(0, before.length - 1)).toEqual(before.slice(0, before.length - 1));
      // the snapshot just pushed is exactly the previous current state
      expect(after[after.length - 1]).toBe(before[before.length - 1]);
    }
    await store.undo();
    freezeStored(store);
    await store.setSourceAudioVolume(10);
    await store.redo().catch(() => undefined);
    await store.undo();
    await store.undo();
    await store.redo();
  });

  it("shares unchanged subtrees between current and history", async () => {
    const { root, store } = await setup();
    await store.addAssets([source(root, "a"), source(root, "b")]);
    await store.setSourceAudioVolume(70);
    const state = internals(store);
    const previous = state.undoStack[state.undoStack.length - 1];
    expect(state.current.sources).toBe(previous.sources);
    expect(state.current.sources[0]).toBe(previous.sources[0]);
    expect(state.current.sourceAudioVolumePercent).toBe(70);
    expect(previous.sourceAudioVolumePercent).not.toBe(70);
  });

  it("getProject returns an independent copy that cannot corrupt stored state", async () => {
    const { root, store } = await setup();
    await store.addAssets([source(root, "a")]);
    await store.setSourceAudioVolume(70);
    const stored = json([...internals(store).undoStack, internals(store).current]);
    const copy = store.getProject();
    copy.sources[0].sizeBytes = 777;
    copy.sourceAudioVolumePercent = 1;
    expect(json([...internals(store).undoStack, internals(store).current])).toBe(stored);
    const returned = await store.setSourceAudioVolume(80);
    returned.sources[0].fileName = "tampered";
    for (const snapshot of internals(store).undoStack.slice(1)) expect(snapshot.sources[0].fileName).toBe("a.mp4");
    expect(store.getProject().sources[0].fileName).toBe("a.mp4");
    expect(store.getProject().sources[0].sizeBytes).toBe(4);
  });

  it("a no-op mutation records no history and does not persist", async () => {
    const { root, store } = await setup();
    await store.addAssets([source(root, "a")]);
    await store.setSourceAudioVolume(70);
    const undoCount = store.getHistoryState().undoCount;
    const manifest = await readFile(store.manifestPath, "utf8");
    const current = internals(store).current;
    const result = await store.setSourceAudioVolume(70);
    expect(store.getHistoryState().undoCount).toBe(undoCount);
    expect(internals(store).current).toBe(current);
    expect(json(result)).toBe(json(current));
    expect(await readFile(store.manifestPath, "utf8")).toBe(manifest);
  });

  it("rebaseHistory (patchSourceTechnical) updates snapshots without leaking into current or each other", async () => {
    const { root, store } = await setup();
    const video = { ...source(root, "v"), metadataState: "PENDING" as const, mediaInfo: undefined };
    await store.addAssets([video, source(root, "w")]);
    await store.setSourceAudioVolume(70);
    await store.setSourceAudioVolume(60);
    await store.undo();
    freezeStored(store);
    const state = internals(store);
    const before = {
      current: json(state.current),
      undo: state.undoStack.map(json),
      redo: state.redoStack.map(json),
    };
    const objectsBefore = {
      undoSources: state.undoStack.map((s) => s.sources),
      currentWSource: state.current.sources[1],
    };
    const patched = await store.patchSourceTechnical(
      store.getProjectContext(),
      "v",
      { sourcePath: video.sourcePath },
      { metadataState: "READY", mediaInfo: { durationMs: 5000, width: 10, height: 10 } },
    );
    expect(patched).toMatchObject({ metadataState: "READY" });
    freezeStored(store);
    const now = internals(store);
    // The old frozen snapshots were not touched, yet every stored state now carries the new metadata.
    expect(now.undoStack[0].sources).toHaveLength(0); // the pre-import state has no source to patch
    for (const snapshot of [...now.undoStack.slice(1), ...now.redoStack, now.current]) {
      expect(snapshot.sources.find((s) => s.id === "v")).toMatchObject({
        metadataState: "READY",
        mediaInfo: { durationMs: 5000 },
      });
    }
    // Snapshots keep their own user-edit values (volume) and are not aliased to current.
    expect(now.current.sourceAudioVolumePercent).toBe(70);
    expect(now.redoStack[0].sourceAudioVolumePercent).toBe(60);
    // Untouched assets stay shared with the pre-rebase objects, i.e. sharing is preserved.
    expect(now.current.sources[1]).toBe(objectsBefore.currentWSource);
    expect(now.undoStack[1].sources[1]).toBe(objectsBefore.undoSources[1][1]);
    // The patched source aside, user-visible content of every stored state is unchanged.
    const withoutV = (project: ProjectManifest) =>
      json({
        sources: project.sources.filter((s) => s.id !== "v"),
        volume: project.sourceAudioVolumePercent,
        order: project.timelineOrder,
        sortMode: project.sortMode,
      });
    expect(withoutV(now.current)).toBe(withoutV(JSON.parse(before.current)));
    now.undoStack.forEach((snapshot, index) => {
      expect(snapshot.sources.find((s) => s.id === "v")).not.toBe(now.current.sources.find((s) => s.id === "v"));
      expect(withoutV(snapshot)).toBe(withoutV(JSON.parse(before.undo[index])));
    });
    now.redoStack.forEach((snapshot, index) =>
      expect(withoutV(snapshot)).toBe(withoutV(JSON.parse(before.redo[index]))),
    );
    // Undo/redo after the rebase keeps working and keeps the new metadata.
    expect((await store.undo()).sources[0]).toMatchObject({ metadataState: "READY" });
    expect((await store.redo()).sourceAudioVolumePercent).toBe(70);
  });

  it("caps history at the limit and drops the oldest snapshot", async () => {
    const { store } = await setup();
    for (let step = 0; step < 55; step += 1) await store.setSourceAudioVolume(step % 2 === 0 ? 90 : 100);
    expect(store.getHistoryState().undoCount).toBe(50);
  });
});

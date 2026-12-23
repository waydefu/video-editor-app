import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { MediaProbe } from "../src/main/services/media-probe";
import { MetadataIngest } from "../src/main/services/metadata-ingest";
import { ProjectStore } from "../src/main/services/project-store";
import { SourceService } from "../src/main/services/source-service";
import { buildTimelinePlan, missingDurationMessage } from "../src/shared/timeline-plan";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

it("reads every imported video without a card on screen, and names the ones that cannot be read", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "sw-ingest-"));
  roots.push(root);
  const store = new ProjectStore(path.join(root, "data"));
  await store.initialize();
  const probe = new MediaProbe();
  const measured = vi.spyOn(probe, "probe").mockImplementation(async (file) => {
    if (file.endsWith("broken.mp4")) throw new Error("壞檔");
    return { width: 640, height: 360, displayWidth: 640, displayHeight: 360, rotationDegrees: 0, durationMs: 4_000 };
  });
  const sources = new SourceService(store, probe);
  const ingest = new MetadataIngest(store, sources);
  ingest.start();

  const files = ["one.mp4", "two.mp4", "broken.mp4"].map((name) => path.join(root, name));
  await Promise.all(files.map((file) => writeFile(file, file)));
  await sources.importSelected(files);
  expect(missingDurationMessage(store.getProject())).toBeDefined();
  await vi.waitFor(() =>
    expect(
      store
        .getProject()
        .sources.map((asset) => asset.metadataState)
        .sort(),
    ).toEqual(["FAILED", "READY", "READY"]),
  );

  expect(buildTimelinePlan(store.getProject()).clips).toHaveLength(2);
  expect(missingDurationMessage(store.getProject())).toMatch(/讀不到.*broken\.mp4/);
  // A failed file is not probed again on every later edit.
  await store.setSourceAudioVolume(50);
  expect(measured).toHaveBeenCalledTimes(3);
  ingest.stop();
});

it("reads clips after all when their disk comes back", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "sw-ingest-"));
  roots.push(root);
  const store = new ProjectStore(path.join(root, "data"));
  await store.initialize();
  const probe = new MediaProbe();
  vi.spyOn(probe, "probe").mockResolvedValue({ width: 640, height: 360, durationMs: 4_000 });
  const sources = new SourceService(store, probe);
  const file = path.join(root, "disk", "one.mp4");
  await mkdir(path.dirname(file));
  await writeFile(file, "one");
  await sources.importSelected([file]);
  await rename(path.dirname(file), path.join(root, "unplugged"));

  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const read = vi.spyOn(sources, "ensureMetadata");
  const ingest = new MetadataIngest(store, sources);
  ingest.start();
  await expect(read.mock.results[0].value).rejects.toThrow();
  await new Promise((resolve) => setImmediate(resolve));
  await rename(path.join(root, "unplugged"), path.dirname(file));
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  await vi.waitFor(() => expect(store.getProject().sources[0].metadataState).toBe("READY"));
  ingest.stop();
});

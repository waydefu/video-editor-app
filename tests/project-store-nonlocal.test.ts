import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { SourceAsset } from "../src/shared/domain";
import { NON_LOCAL_SOURCE_ERROR, ProjectStore } from "../src/main/services/project-store";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

function asset(sourcePath: string, idChar: string): SourceAsset {
  return {
    id: idChar.repeat(64),
    sourcePath,
    sourceIdentity: "b".repeat(64),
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

describe("project files with non-local paths", () => {
  it("quarantines UNC sources and BGM paths on load instead of keeping a path that would be stat'ed", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "sw-nonlocal-"));
    roots.push(root);
    const local = path.join(root, "local.mp4");
    await writeFile(local, "data");
    const store = new ProjectStore(path.join(root, "data"));
    await store.initialize();
    await store.addAssets([asset(local, "a"), asset("placeholder.mp4", "b")]);
    const file = path.join(root, "evil.swproj");
    await store.saveProjectAs(file, "evil");

    const unc = "\\\\attacker.example\\share\\x.mp4";
    const uncSong = "\\\\attacker.example\\share\\song.mp3";
    const raw = JSON.parse(await readFile(file, "utf8"));
    raw.sources[1].sourcePath = unc;
    raw.bgmTracks = [
      {
        id: "bgm-1",
        sourcePath: uncSong,
        fileName: "song.mp3",
        sizeBytes: 1,
        durationMs: 1000,
        sourceInMs: 0,
        sourceOutMs: 1000,
        timelineInMs: 0,
        timelineOutMs: 1000,
        fadeInMs: 0,
        fadeOutMs: 0,
        volumePercent: 50,
        sourcePolicy: "READ_ONLY",
        addedAt: "2026-01-01T00:00:00.000Z",
      },
    ];
    await writeFile(file, JSON.stringify(raw), "utf8");

    const opened = await store.openProject(file);
    const [good, bad] = opened.project.sources;
    expect(good!.sourcePath).toBe(local);
    expect(bad!.sourcePath).toBe("");
    expect(bad!.blockedSourcePath).toBe(unc);
    expect(bad!.metadataState).toBe("FAILED");
    expect(bad!.metadataError).toBe(NON_LOCAL_SOURCE_ERROR);
    expect(opened.project.bgmTracks[0]!.sourcePath).toBe("");
    expect(opened.project.bgmTracks[0]!.resolutionStatus).toBe("NEEDS_LOCAL_FILE");
    // Kept only so relinking can name the file; nothing reads this path.
    expect(opened.project.bgmTracks[0]!.blockedSourcePath).toBe(uncSong);
  });
});

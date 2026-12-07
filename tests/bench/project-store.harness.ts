import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, it, vi } from "vitest";
import type { SourceAsset, SubtitleCue } from "../../src/shared/domain";
import { fmt, summarize, timeAsync } from "./timing";

// Count bytes the ProjectStore reads/writes through node:fs/promises.
const io = vi.hoisted(() => ({ writeBytes: 0, writeCalls: 0, readBytes: 0 }));
vi.mock("node:fs/promises", async () => {
  const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  return {
    ...actual,
    writeFile: (async (...args: Parameters<typeof actual.writeFile>) => {
      const data = args[1];
      io.writeBytes +=
        typeof data === "string" ? Buffer.byteLength(data) : ((data as { byteLength?: number }).byteLength ?? 0);
      io.writeCalls += 1;
      return actual.writeFile(...args);
    }) as typeof actual.writeFile,
    readFile: (async (...args: Parameters<typeof actual.readFile>) => {
      const result = await actual.readFile(...args);
      io.readBytes += typeof result === "string" ? Buffer.byteLength(result) : result.byteLength;
      return result;
    }) as typeof actual.readFile,
  };
});

const { ProjectStore } = await import("../../src/main/services/project-store");

const roots: string[] = [];
afterAll(async () => {
  await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
});

function assetId(index: number): string {
  return createHash("sha256").update(`asset-${index}`).digest("hex");
}

function makeAsset(index: number, dir: string): SourceAsset {
  const fileName = `clip-${String(index).padStart(6, "0")}.mp4`;
  return {
    id: assetId(index),
    sourcePath: path.join(dir, fileName),
    sourceIdentity: createHash("sha256").update(`identity-${index}`).digest("hex"),
    fileName,
    extension: ".mp4",
    kind: "VIDEO",
    sizeBytes: 250_000_000 + index,
    fileCreatedAt: "2026-01-01T00:00:00.000Z",
    fileModifiedAt: "2026-01-01T00:00:00.000Z",
    addedAt: "2026-01-01T00:00:00.000Z",
    addedOrder: index,
    sourcePolicy: "READ_ONLY",
    previewPolicy: "DERIVED_CACHE_ONLY_NOT_MASTER",
    previewCacheKey: createHash("sha256").update(`preview-${index}`).digest("hex"),
    metadataState: "READY",
    mediaInfo: {
      width: 3840,
      height: 2160,
      durationMs: 60_000 + index,
      frameRate: "30000/1001",
      videoCodec: "hevc",
      pixelFormat: "yuv420p10le",
      colorRange: "tv",
      audioCodec: "aac",
      audioChannels: 2,
      audioChannelLayout: "stereo",
      audioSampleRate: 48_000,
      audioBitrate: 192_000,
      captureTime: "2026-01-01T00:00:00.000Z",
      rotationDegrees: 0,
      displayWidth: 3840,
      displayHeight: 2160,
      isPortrait: false,
    },
  };
}

function makeCue(index: number): SubtitleCue {
  return {
    id: `cue-${index}`,
    startMs: index * 2_000,
    endMs: index * 2_000 + 1_800,
    text: `第 ${index} 句字幕：今天沿著海岸線散步，風景非常漂亮。`,
    timelineScope: "MAIN",
    origin: "AI_SPEECH",
    reviewStatus: "DRAFT",
  };
}

interface Scenario {
  sources: number;
  cues: number;
}

interface Row {
  scenario: Scenario;
  manifestBytes: number;
  reopenMs: number;
  heapBaselineMb: number;
  heapAfter50Mb: number;
  edit: ReturnType<typeof summarize>;
  unnamedWriteBytes: number;
  namedWriteBytes: number;
  namedWriteCalls: number;
  namedReadBytes: number;
  namedEdit: ReturnType<typeof summarize>;
  openProjectMs: number;
}

const toMb = (bytes: number) => bytes / 1024 / 1024;
const gc = () => {
  (globalThis as { gc?: () => void }).gc?.();
  (globalThis as { gc?: () => void }).gc?.();
};

async function runScenario(scenario: Scenario): Promise<Row> {
  const root = await mkdtemp(path.join(os.tmpdir(), "pstore-bench-"));
  roots.push(root);
  const sourceDir = path.join(root, "media");
  await mkdir(sourceDir, { recursive: true });
  // Real (empty) files so path-protection checks hit the filesystem like a real project would.
  for (let start = 0; start < scenario.sources; start += 500) {
    await Promise.all(
      Array.from({ length: Math.min(500, scenario.sources - start) }, (_, offset) =>
        writeFile(path.join(sourceDir, `clip-${String(start + offset).padStart(6, "0")}.mp4`), ""),
      ),
    );
  }

  // 1. Build the fixture with a throwaway store, then inject cues directly into the manifest.
  const prep = new ProjectStore(path.join(root, "app-data"));
  await prep.initialize();
  await prep.addAssets(Array.from({ length: scenario.sources }, (_, index) => makeAsset(index, sourceDir)));
  if (scenario.cues > 0) {
    const manifestPath = prep.manifestPath;
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    manifest.subtitleCues = Array.from({ length: scenario.cues }, (_, index) => makeCue(index));
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  }
  const manifestBytes = (await stat(prep.manifestPath)).size;

  // 2. Reopen (unnamed project: initialize() reads + validates + migrates the manifest).
  const store = new ProjectStore(path.join(root, "app-data"));
  const reopenMs = await timeAsync(() => store.initialize());

  // 3. Unnamed project: 50 edits fill the undo stack with full snapshots.
  gc();
  const heapBaseline = process.memoryUsage().heapUsed;
  const samples: number[] = [];
  io.writeBytes = 0;
  io.writeCalls = 0;
  for (let edit = 0; edit < 50; edit += 1) {
    samples.push(await timeAsync(() => store.setSourceAudioVolume(edit % 2 === 0 ? 90 : 100)));
  }
  const unnamedWriteBytes = io.writeBytes / 50;
  gc();
  const heapAfter50 = process.memoryUsage().heapUsed;
  if (!store.getHistoryState().canUndo) throw new Error("expected undo history");

  // 4. Named project: save as, then measure per-edit IO (project file + manifest mirror + journal).
  const projectPath = path.join(root, "bench.swproj");
  await store.saveProjectAs(projectPath, "bench");
  const namedSamples: number[] = [];
  io.writeBytes = 0;
  io.writeCalls = 0;
  io.readBytes = 0;
  const namedEdits = 20;
  for (let edit = 0; edit < namedEdits; edit += 1) {
    namedSamples.push(await timeAsync(() => store.setSourceAudioVolume(edit % 2 === 0 ? 80 : 70)));
  }
  const namedWriteBytes = io.writeBytes / namedEdits;
  const namedWriteCalls = io.writeCalls / namedEdits;
  const namedReadBytes = io.readBytes / namedEdits;

  // 5. Open the named project in a fresh store.
  const reopened = new ProjectStore(path.join(root, "app-data-2"));
  await reopened.initialize();
  const openProjectMs = await timeAsync(() => reopened.openProject(projectPath));

  const row: Row = {
    scenario,
    manifestBytes,
    reopenMs,
    heapBaselineMb: toMb(heapBaseline),
    heapAfter50Mb: toMb(heapAfter50),
    edit: summarize(samples),
    unnamedWriteBytes,
    namedWriteBytes,
    namedWriteCalls,
    namedReadBytes,
    namedEdit: summarize(namedSamples),
    openProjectMs,
  };
  await rm(root, { recursive: true, force: true });
  return row;
}

describe("ProjectStore measurements", () => {
  it("measures fixtures", async () => {
    const scenarios: Scenario[] = [
      { sources: 100, cues: 0 },
      { sources: 1_000, cues: 0 },
      { sources: 10_000, cues: 0 },
      { sources: 100, cues: 1_000 },
      { sources: 100, cues: 10_000 },
    ];
    const rows: Row[] = [];
    for (const scenario of scenarios) rows.push(await runScenario(scenario));
    const lines = [
      "| sources | cues | manifest MB | initialize ms | heap before MB | heap after 50 undo MB | delta MB | edit p50 ms | edit p95 ms | unnamed write KB/edit |",
      "|---|---|---|---|---|---|---|---|---|---|",
      ...rows.map(
        (r) =>
          `| ${r.scenario.sources} | ${r.scenario.cues} | ${fmt(toMb(r.manifestBytes), 2)} | ${fmt(r.reopenMs, 1)} | ${fmt(r.heapBaselineMb, 1)} | ${fmt(r.heapAfter50Mb, 1)} | ${fmt(r.heapAfter50Mb - r.heapBaselineMb, 1)} | ${fmt(r.edit.p50, 1)} | ${fmt(r.edit.p95, 1)} | ${fmt(r.unnamedWriteBytes / 1024, 0)} |`,
      ),
      "",
      "| sources | cues | named edit p50 ms | named edit p95 ms | named write MB/edit | write calls/edit | read MB/edit | openProject ms |",
      "|---|---|---|---|---|---|---|---|",
      ...rows.map(
        (r) =>
          `| ${r.scenario.sources} | ${r.scenario.cues} | ${fmt(r.namedEdit.p50, 1)} | ${fmt(r.namedEdit.p95, 1)} | ${fmt(toMb(r.namedWriteBytes), 2)} | ${fmt(r.namedWriteCalls, 0)} | ${fmt(toMb(r.namedReadBytes), 2)} | ${fmt(r.openProjectMs, 1)} |`,
      ),
    ];
    console.log(`\n${lines.join("\n")}\n`);
  });
});

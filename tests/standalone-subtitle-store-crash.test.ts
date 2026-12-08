import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeFileAtomically } from "../src/main/services/atomic-output";
import {
  StandaloneSubtitleStore,
  SubtitleJournalError,
  clearAuthorizedSubtitleVideos,
  type StandaloneSubtitleFileOps,
} from "../src/main/services/standalone-subtitle-store";
import type { SubtitleCue } from "../src/shared/domain";

const PROJECT = "project-a";
const cue = (text: string): SubtitleCue[] => [{ id: "c", startMs: 0, endMs: 500, text }];
const sha = (text: string): string => createHash("sha256").update(text).digest("hex");

let root: string;
let workspaces: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "subtitle-crash-"));
  workspaces = path.join(root, "workspaces");
});
afterEach(async () => {
  clearAuthorizedSubtitleVideos();
  await rm(root, { recursive: true, force: true });
});

class CrashError extends Error {}
type Op = "write" | "remove";
interface Injection {
  ops: Partial<StandaloneSubtitleFileOps>;
  calls: () => number;
}
/**
 * Counts file operations (write = 1, remove = 1). `crashAt` makes that operation and every later one
 * fail, freezing the disk exactly as a killed process would (rollback cannot run either).
 * `failAt` fails only that single operation with the given errno (non-crash failure).
 */
function inject(options: { crashAt?: number; failAt?: number; code?: string; failKind?: Op }): Injection {
  let count = 0;
  const gate = (kind: Op): void => {
    count += 1;
    if (options.crashAt !== undefined && count >= options.crashAt) throw new CrashError("simulated kill");
    if (options.failAt === count && (!options.failKind || options.failKind === kind)) {
      throw Object.assign(new Error(options.code ?? "EIO"), { code: options.code ?? "EIO" });
    }
  };
  return {
    calls: () => count,
    ops: {
      writeAtomic: async (file, text) => {
        gate("write");
        await writeFileAtomically(file, text);
      },
      remove: async (file) => {
        gate("remove");
        await rm(file, { force: true });
      },
    },
  };
}
const fresh = (): StandaloneSubtitleStore => new StandaloneSubtitleStore(workspaces);

async function readOrNull(file: string): Promise<string | null> {
  try {
    return await readFile(file, "utf8");
  } catch {
    return null;
  }
}
/** Reads the project's snapshot through a brand-new store and checks draft, manifest and pointer agree. */
async function snapshot(): Promise<{ text: string; id: string } | null> {
  const latest = await fresh().latest(PROJECT, false);
  if (!latest) return null;
  expect(latest.cues).toHaveLength(1);
  const text = latest.cues[0].text;
  expect(await readFile(latest.draftPath, "utf8")).toContain(text);
  return { text, id: latest.id };
}
async function snapshotFiles(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const walk = async (current: string): Promise<void> => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else out[path.relative(dir, full)] = await readFile(full, "utf8");
    }
  };
  await walk(dir);
  return out;
}

// create: 1 journal, 2 draft, 3 workspace, 4 pointer, 5 journal removal.
const STEPS = [1, 2, 3, 4, 5];

describe("crash-consistent standalone subtitle store", () => {
  it.each(STEPS)("create interrupted before file operation %i yields a complete snapshot", async (step) => {
    const source = path.join(root, "video.mp4");
    await writeFile(source, "original-video");
    const store = new StandaloneSubtitleStore(workspaces, inject({ crashAt: step }).ops);
    await expect(store.create(source, "fp", 10000, cue("new"), undefined, PROJECT)).rejects.toThrow();
    const seen = await snapshot();
    if (step === 1) expect(seen).toBeNull();
    else expect(seen?.text).toBe("new");
    expect(await readFile(source, "utf8")).toBe("original-video");
  });

  it.each(STEPS)("save interrupted before file operation %i yields old or new, never a mix", async (step) => {
    const first = await fresh().create(path.join(root, "v.mp4"), "fp", 10000, cue("old"), undefined, PROJECT);
    const store = new StandaloneSubtitleStore(workspaces, inject({ crashAt: step }).ops);
    await expect(store.save(first.id, cue("new"))).rejects.toThrow();
    const seen = await snapshot();
    expect(seen?.id).toBe(first.id);
    expect(seen?.text).toBe(step === 1 ? "old" : "new");
    // After recovery the journal is gone and the workspace is writable again.
    expect(await readOrNull(path.join(workspaces, first.id, "txn.journal.json"))).toBeNull();
    await fresh().save(first.id, cue("later"));
    expect((await snapshot())?.text).toBe("later");
  });

  it("ignores stray partial files left by a killed atomic write", async () => {
    const first = await fresh().create(path.join(root, "v.mp4"), "fp", 10000, cue("old"), undefined, PROJECT);
    await writeFile(path.join(workspaces, first.id, "txn.journal.json.1.partial"), "{ half");
    await writeFile(path.join(workspaces, first.id, "workspace.json.1.partial"), "{ half");
    expect((await snapshot())?.text).toBe("old");
  });

  it.each([
    ["ENOSPC", 3],
    ["EACCES", 3],
    ["EPERM", 4],
  ])("%s on write step %i reports failure and restores the old snapshot", async (code, step) => {
    const first = await fresh().create(path.join(root, "v.mp4"), "fp", 10000, cue("old"), undefined, PROJECT);
    const store = new StandaloneSubtitleStore(workspaces, inject({ failAt: step, code }).ops);
    await expect(store.save(first.id, cue("new"))).rejects.toMatchObject({ code });
    expect((await snapshot())?.text).toBe("old");
    expect(await readOrNull(path.join(workspaces, first.id, "txn.journal.json"))).toBeNull();
  });

  it("ENOSPC on the journal itself leaves the old snapshot untouched", async () => {
    const first = await fresh().create(path.join(root, "v.mp4"), "fp", 10000, cue("old"), undefined, PROJECT);
    const store = new StandaloneSubtitleStore(workspaces, inject({ failAt: 1, code: "ENOSPC" }).ops);
    await expect(store.save(first.id, cue("new"))).rejects.toMatchObject({ code: "ENOSPC" });
    expect((await snapshot())?.text).toBe("old");
  });

  it("a failed write whose rollback also fails reports it and recovers to the new snapshot", async () => {
    const first = await fresh().create(path.join(root, "v.mp4"), "fp", 10000, cue("old"), undefined, PROJECT);
    let writes = 0;
    const store = new StandaloneSubtitleStore(workspaces, {
      writeAtomic: async (file, text) => {
        writes += 1;
        if (writes >= 3) throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
        await writeFileAtomically(file, text);
      },
    });
    await expect(store.save(first.id, cue("new"))).rejects.toThrow(/無法還原/);
    expect((await snapshot())?.text).toBe("new");
  });

  it("does not report success when journal cleanup fails, and data stays consistent", async () => {
    const first = await fresh().create(path.join(root, "v.mp4"), "fp", 10000, cue("old"), undefined, PROJECT);
    const store = new StandaloneSubtitleStore(
      workspaces,
      inject({ failAt: 5, code: "EACCES", failKind: "remove" }).ops,
    );
    await expect(store.save(first.id, cue("new"))).rejects.toThrow(/交易日誌/);
    expect((await snapshot())?.text).toBe("new");
    expect(await readOrNull(path.join(workspaces, first.id, "txn.journal.json"))).toBeNull();
  });

  it("does not overwrite a draft rewritten externally after the commit", async () => {
    const first = await fresh().create(path.join(root, "v.mp4"), "fp", 10000, cue("old"), undefined, PROJECT);
    // Crash before the pointer step (4): draft and workspace.json are new, journal committed.
    const store = new StandaloneSubtitleStore(workspaces, inject({ crashAt: 4 }).ops);
    await expect(store.save(first.id, cue("new"))).rejects.toThrow();
    const external = "1\n00:00:00,000 --> 00:00:00,500\nedited by hand\n";
    await writeFile(first.draftPath, external);
    expect((await fresh().latest(PROJECT, false))?.cues[0].text).toBe("new");
    expect(await readFile(first.draftPath, "utf8")).toBe(external);
    const names = await readdir(path.join(workspaces, first.id));
    expect(names).not.toContain("txn.journal.json");
    expect(names.some((name) => name.startsWith("txn.journal.json.conflict-"))).toBe(true);
  });

  it("does not overwrite workspace.json rewritten externally before recovery", async () => {
    const first = await fresh().create(path.join(root, "v.mp4"), "fp", 10000, cue("old"), undefined, PROJECT);
    const store = new StandaloneSubtitleStore(workspaces, inject({ crashAt: 3 }).ops);
    await expect(store.save(first.id, cue("new"))).rejects.toThrow();
    const manifest = path.join(workspaces, first.id, "workspace.json");
    const edited = JSON.stringify({ ...JSON.parse(await readFile(manifest, "utf8")), cues: cue("external") });
    await writeFile(manifest, edited);
    await fresh().get(first.id);
    expect(await readFile(manifest, "utf8")).toBe(edited);
  });

  describe("malformed journals fail closed", () => {
    async function crashedSave() {
      const first = await fresh().create(path.join(root, "v.mp4"), "fp", 10000, cue("old"), undefined, PROJECT);
      const store = new StandaloneSubtitleStore(workspaces, inject({ crashAt: 3 }).ops);
      await expect(store.save(first.id, cue("new"))).rejects.toThrow();
      const journalFile = path.join(workspaces, first.id, "txn.journal.json");
      return { first, journalFile, journal: JSON.parse(await readFile(journalFile, "utf8")) };
    }
    const reseal = (journal: { targets: { after: string; afterSha: string }[] }): void => {
      for (const target of journal.targets) target.afterSha = sha(target.after);
    };
    const tampers: [string, (journal: any, outside: string) => string][] = [
      ["unparsable JSON", () => "{ not json"],
      ["unknown version", (journal) => JSON.stringify({ ...journal, version: 2 })],
      ["different workspace id", (journal) => JSON.stringify({ ...journal, workspaceId: "b".repeat(64) })],
      [
        "hash mismatch",
        (journal) => {
          journal.targets[0].after = "tampered";
          return JSON.stringify(journal);
        },
      ],
      [
        "draft path redirected outside the owner directory",
        (journal, outside) => {
          const workspace = JSON.parse(journal.targets[1].after);
          workspace.draftPath = outside;
          journal.targets[1].after = JSON.stringify(workspace);
          reseal(journal);
          return JSON.stringify(journal);
        },
      ],
      ["extra target", (journal) => JSON.stringify({ ...journal, targets: [...journal.targets, journal.targets[0]] })],
    ];
    it.each(tampers)("%s", async (_name, tamper) => {
      const { first, journalFile, journal } = await crashedSave();
      const outside = path.join(root, "private.txt");
      await writeFile(outside, "private");
      const tampered = tamper(journal, outside);
      await writeFile(journalFile, tampered);
      const filesBefore = await snapshotFiles(path.join(workspaces, first.id));

      await expect(fresh().get(first.id)).rejects.toBeInstanceOf(SubtitleJournalError);
      await expect(fresh().save(first.id, cue("x"))).rejects.toThrow(/交易日誌/);
      await expect(fresh().latest(PROJECT)).rejects.toThrow(/交易日誌/);
      expect(await readFile(journalFile, "utf8")).toBe(tampered);
      expect(await snapshotFiles(path.join(workspaces, first.id))).toEqual(filesBefore);
      expect(await readFile(outside, "utf8")).toBe("private");
      // Unrelated workspaces keep working.
      const other = await fresh().create(path.join(root, "o.mp4"), "fp2", 10000, cue("other"), undefined, "project-z");
      expect((await fresh().get(other.id)).cues[0].text).toBe("other");
    });
  });

  it("leaves other projects, the source video and the formal SRT untouched", async () => {
    const source = path.join(root, "video.mp4");
    const srt = path.join(root, "video.srt");
    await writeFile(source, "original-video");
    await writeFile(srt, "formal-srt");
    const other = await fresh().create(source, "fp", 10000, cue("other"), undefined, "project-b");
    const first = await fresh().create(source, "fp", 10000, cue("old"), undefined, PROJECT);
    const otherBefore = await snapshotFiles(path.join(workspaces, other.id));
    const pointerDir = path.join(workspaces, "latest-by-project");
    const otherPointer = path.join(pointerDir, `${sha("project-b")}.json`);
    const pointerBefore = await readFile(otherPointer, "utf8");

    const store = new StandaloneSubtitleStore(workspaces, inject({ crashAt: 3 }).ops);
    await expect(store.save(first.id, cue("new"))).rejects.toThrow();
    expect((await snapshot())?.text).toBe("new");

    expect(await snapshotFiles(path.join(workspaces, other.id))).toEqual(otherBefore);
    expect(await readFile(otherPointer, "utf8")).toBe(pointerBefore);
    expect(await readFile(source, "utf8")).toBe("original-video");
    expect(await readFile(srt, "utf8")).toBe("formal-srt");
  });

  it("still reads legacy workspaces and the legacy latest pointer, and never persists preview tokens", async () => {
    const id = "c".repeat(64);
    const dir = path.join(workspaces, id);
    await mkdir(dir, { recursive: true });
    const video = path.join(root, "legacy.mp4");
    const legacy = {
      id,
      videoPath: video,
      videoFingerprint: "fp",
      videoDurationMs: 1000,
      cues: cue("legacy"),
      draftPath: path.join(dir, "legacy.ai-draft.srt"),
      updatedAt: "2026-01-01T00:00:00.000Z",
      sourceProjectId: PROJECT,
      previewUrl: "source-media://subtitle/forged",
    };
    await writeFile(path.join(dir, "workspace.json"), JSON.stringify(legacy));
    await writeFile(path.join(workspaces, "latest.json"), JSON.stringify({ id }));
    expect((await fresh().latest(PROJECT, false))?.id).toBe(id);
    expect((await fresh().latest(PROJECT, false))?.previewUrl).toBeUndefined();
    await fresh().save(id, cue("migrated"));
    expect(JSON.parse(await readFile(path.join(dir, "workspace.json"), "utf8")).previewUrl).toBeUndefined();
    expect(await readFile(path.join(dir, "txn.journal.json"), "utf8").catch(() => null)).toBeNull();
  });

  it("serializes concurrent saves and reads on one workspace", async () => {
    const store = fresh();
    const first = await store.create(path.join(root, "v.mp4"), "fp", 10000, cue("t0"), undefined, PROJECT);
    const observed: string[] = [];
    const jobs: Promise<unknown>[] = [];
    for (let i = 1; i <= 6; i++) {
      jobs.push(store.save(first.id, cue(`t${i}`)));
      jobs.push(
        fresh()
          .get(first.id, false)
          .then(async (workspace) => {
            observed.push(workspace.cues[0].text);
            expect(await readFile(workspace.draftPath, "utf8")).toContain(workspace.cues[0].text);
          }),
      );
    }
    await Promise.all(jobs);
    expect((await snapshot())?.text).toBe("t6");
    expect(observed.every((text) => /^t\d$/.test(text))).toBe(true);
  });

  // A real SIGKILL of a child process; the child is bundled with rolldown (Vite's bundler) because the sources are TypeScript.
  it("recovers after a child process is killed at every file operation", { timeout: 60_000 }, async () => {
    const { rolldown } = await import("rolldown");
    const bundle = path.join(root, "child.cjs");
    const build = await rolldown({
      input: path.join(__dirname, "helpers", "subtitle-store-crash-child.ts"),
      platform: "node",
      logLevel: "silent",
    });
    await build.write({ file: bundle, format: "cjs" });
    // create = 5 operations, save = 5 more; kill before operation 1..10, 11 = completes normally.
    for (let killAt = 1; killAt <= 11; killAt++) {
      await rm(workspaces, { recursive: true, force: true });
      const result = spawnSync(process.execPath, [bundle, workspaces, String(killAt)], { timeout: 30_000 });
      if (killAt > 10) expect(result.status).toBe(0);
      // Windows has no signals: process.kill(pid, "SIGKILL") calls TerminateProcess, so the parent sees
      // a non-zero exit code and no signal. Empty stderr tells it apart from a crash with an error.
      else if (process.platform === "win32") {
        expect(result.status).not.toBe(0);
        expect(result.stderr.toString()).toBe("");
      } else expect(result.signal).toBe("SIGKILL");
      const latest = await new StandaloneSubtitleStore(workspaces).latest("project-child", false);
      if (killAt === 1) {
        expect(latest).toBeNull();
        continue;
      }
      expect(latest).not.toBeNull();
      const text = latest!.cues[0].text;
      expect(text).toBe(killAt <= 6 ? "v1" : "v2");
      expect(await readFile(latest!.draftPath, "utf8")).toContain(text);
      expect(await readdir(path.join(workspaces, latest!.id))).not.toContain("txn.journal.json");
    }
  });
});

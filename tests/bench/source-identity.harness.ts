import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, it } from "vitest";
import { assertOutputPathNotProtected, type ProtectedPathEntry } from "../../src/main/services/protected-output-path";
import { fmt, summarize, timeAsync } from "./timing";

/**
 * #67 (M5-03): cost of the source identity check that runs before every named project write
 * (project-store.ts persistProject -> assertOutputPathNotProtected -> realpath + stat per source).
 * Linux/container numbers only; NTFS, UNC and antivirus latency need a Windows machine.
 *
 * Run: npx vitest run --config vitest.bench.config.mts tests/bench/source-identity.harness.ts --disableConsoleIntercept
 */
const roots: string[] = [];
afterAll(async () => {
  await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
});

async function fixture(count: number, existing: boolean): Promise<{ output: string; entries: ProtectedPathEntry[] }> {
  const root = await mkdtemp(path.join(os.tmpdir(), "identity-bench-"));
  roots.push(root);
  const dir = path.join(root, "media");
  await mkdir(dir, { recursive: true });
  const entries: ProtectedPathEntry[] = [];
  for (let start = 0; start < count; start += 500) {
    await Promise.all(
      Array.from({ length: Math.min(500, count - start) }, async (_, offset) => {
        const file = path.join(dir, `clip-${String(start + offset).padStart(6, "0")}.mp4`);
        if (existing) await writeFile(file, "");
      }),
    );
  }
  for (let index = 0; index < count; index += 1)
    entries.push({ label: `素材 ${index}`, path: path.join(dir, `clip-${String(index).padStart(6, "0")}.mp4`) });
  return { output: path.join(root, "project.swproj"), entries };
}

describe("source identity check (#67)", () => {
  it("measures assertOutputPathNotProtected", async () => {
    const lines = ["| sources | files | p50 ms | p95 ms | min ms |", "|---|---|---|---|---|"];
    for (const count of [1_000, 10_000]) {
      for (const existing of [true, false]) {
        const { output, entries } = await fixture(count, existing);
        await assertOutputPathNotProtected(output, entries); // warm the page cache
        const samples: number[] = [];
        for (let run = 0; run < 7; run += 1)
          samples.push(await timeAsync(() => assertOutputPathNotProtected(output, entries)));
        const stats = summarize(samples);
        lines.push(
          `| ${count} | ${existing ? "exist" : "missing"} | ${fmt(stats.p50, 1)} | ${fmt(stats.p95, 1)} | ${fmt(stats.min, 1)} |`,
        );
      }
    }
    console.log(`\n${lines.join("\n")}\n`);
  });
});

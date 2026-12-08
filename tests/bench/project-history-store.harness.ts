import os from "node:os";
import path from "node:path";
import { describe, it } from "vitest";
import { ProjectStore } from "../../src/main/services/project-store";
import { makeAsset } from "./fixtures";
import { fmt, summarize, timeAsync } from "./timing";

/**
 * ADR-0071 stage 1 measurement on the REAL ProjectStore (unnamed project: one manifest mirror write per edit).
 * Same fixture and heap method as project-store.harness.ts (#65), so numbers compare directly with that report.
 * Run this harness before/after the change by checking out the old project-store.ts.
 *
 * Run: npx vitest run --config vitest.bench.config.mts tests/bench/project-history-store.harness.ts --disableConsoleIntercept
 */
const gc = () => {
  (globalThis as { gc?: () => void }).gc?.();
  (globalThis as { gc?: () => void }).gc?.();
};
const mb = (bytes: number) => bytes / 1024 / 1024;

interface Row {
  sources: number;
  edit: string;
  heapDeltaMb: number;
  p50: number;
  p95: number;
  rebaseP50?: number;
}

async function run(sources: number, edit: "scalar" | "source"): Promise<Row> {
  const root = path.join(os.tmpdir(), `history-store-bench-${process.pid}-${sources}-${edit}`);
  const store = new ProjectStore(root);
  await store.initialize();
  await store.addAssets(Array.from({ length: sources }, (_, index) => makeAsset(index, "/media")));
  const firstId = makeAsset(0, "/media").id;
  gc();
  const baseline = process.memoryUsage().heapUsed;
  const samples: number[] = [];
  for (let step = 0; step < 50; step += 1) {
    samples.push(
      await timeAsync(() =>
        edit === "scalar"
          ? store.setSourceAudioVolume(step % 2 === 0 ? 90 : 100)
          : store.setMainAudioGates(firstId, { original: step % 2 === 0, voice: true, bgm: true, sfx: true }),
      ),
    );
  }
  gc();
  const heapDeltaMb = mb(process.memoryUsage().heapUsed - baseline);
  if (store.getHistoryState().undoCount < 50) throw new Error("expected a full undo stack");
  // Non-undoable probe patch with a full undo stack (rebaseHistory over 50 snapshots).
  const asset = store.getAsset(firstId)!;
  const rebase: number[] = [];
  for (let step = 0; step < 5; step += 1) {
    rebase.push(
      await timeAsync(() =>
        store.patchSourceTechnical(
          store.getProjectContext(),
          firstId,
          { sourcePath: asset.sourcePath },
          { sizeBytes: asset.sizeBytes + step + 1 },
        ),
      ),
    );
  }
  const summary = summarize(samples);
  return {
    sources,
    edit,
    heapDeltaMb,
    p50: summary.p50,
    p95: summary.p95,
    rebaseP50: summarize(rebase).p50,
  };
}

describe("real ProjectStore history (ADR-0071 stage 1)", () => {
  it("measures 50-layer undo memory, per-edit time and rebase cost", async () => {
    const rows: Row[] = [];
    for (const sources of [1_000, 10_000])
      for (const edit of ["scalar", "source"] as const) rows.push(await run(sources, edit));
    const lines = [
      "| sources | edit | 50-undo heap +MB | edit p50 ms | edit p95 ms | patchSourceTechnical p50 ms (50 undo) |",
      "|---|---|---|---|---|---|",
      ...rows.map(
        (r) =>
          `| ${r.sources} | ${r.edit} | ${fmt(r.heapDeltaMb, 1)} | ${fmt(r.p50, 1)} | ${fmt(r.p95, 1)} | ${fmt(r.rebaseP50 ?? 0, 1)} |`,
      ),
    ];
    console.log(`\n${lines.join("\n")}\n`);
  });
});

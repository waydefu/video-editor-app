import os from "node:os";
import path from "node:path";
import { describe, it } from "vitest";
import type { ProjectManifest, SourceAsset } from "../../src/shared/domain";
import { ProjectStore } from "../../src/main/services/project-store";
import { makeAsset } from "./fixtures";
import { fmt, summarize, timeSync } from "./timing";

/**
 * ADR-0071 PoC (Issue #66). Compares undo-history strategies on a real ProjectManifest shape
 * WITHOUT touching product code: each strategy is simulated here and nothing is written to disk.
 *
 *   A  current      : every edit deep-clones the whole manifest into the undo stack (project-store.ts mutate()).
 *   B  sharing      : each edit creates a new manifest that reuses every unchanged object (structural sharing).
 *   C  inverse patch: the undo stack keeps only {path, previous value} per edit.
 *
 * Write volume is the JSON size each strategy would put on disk for one edit (A and B rewrite the whole
 * manifest, as ProjectStore does today; delta writes only the changed record).
 *
 * Run: npx vitest run --config vitest.bench.config.mts tests/bench/project-history.harness.ts --disableConsoleIntercept
 */
const HISTORY = 50;
const gc = () => {
  (globalThis as { gc?: () => void }).gc?.();
  (globalThis as { gc?: () => void }).gc?.();
};
const heapMb = () => process.memoryUsage().heapUsed / 1024 / 1024;

function build(sources: number): ProjectManifest {
  // A never-initialized store returns its default (empty) manifest; no file is touched.
  const project = new ProjectStore(path.join(os.tmpdir(), "history-bench-unused")).getProject();
  project.sources = Array.from({ length: sources }, (_, index) => makeAsset(index, "/media"));
  return project;
}

type EditKind = "scalar" | "source";

/** Immutable edit: returns a new manifest sharing everything it did not change. */
function editShared(project: ProjectManifest, kind: EditKind, step: number): ProjectManifest {
  if (kind === "scalar") return { ...project, sourceAudioVolumePercent: step % 2 === 0 ? 90 : 100 };
  const target = step % project.sources.length;
  const sources = project.sources.slice();
  sources[target] = { ...sources[target], sizeBytes: sources[target].sizeBytes + 1 } as SourceAsset;
  return { ...project, sources };
}

/** Mutating edit used by the current approach (the mutator runs on a deep clone). */
function editInPlace(project: ProjectManifest, kind: EditKind, step: number): void {
  if (kind === "scalar") project.sourceAudioVolumePercent = step % 2 === 0 ? 90 : 100;
  else project.sources[step % project.sources.length].sizeBytes += 1;
}

interface Row {
  sources: number;
  kind: EditKind;
  manifestMb: number;
  heapA: number;
  heapB: number;
  heapC: number;
  fullWriteKb: number;
  deltaWriteKb: number;
  editA: number;
  editB: number;
}

function strategyA(sources: number, kind: EditKind): { heap: number; p50: number } {
  // A: current approach (clone for previous, clone for next, JSON compare, push previous).
  let current = build(sources);
  gc();
  const baseA = heapMb();
  const undoA: ProjectManifest[] = [];
  const timesA: number[] = [];
  for (let step = 0; step < HISTORY; step += 1) {
    timesA.push(
      timeSync(() => {
        const previous = structuredClone(current);
        const next = structuredClone(current);
        editInPlace(next, kind, step);
        JSON.stringify({ ...previous, updatedAt: "" }) === JSON.stringify({ ...next, updatedAt: "" });
        undoA.push(previous);
        current = next;
      }),
    );
  }
  gc();
  const heapA = heapMb() - baseA;
  if (undoA.length + current.sources.length < 0) throw new Error("unreachable"); // keep alive past the gc
  return { heap: heapA, p50: summarize(timesA).p50 };
}

function strategyB(sources: number, kind: EditKind): { heap: number; p50: number; shared: ProjectManifest } {
  // B: structural sharing; "changed?" is a reference comparison of the top-level fields.
  let shared = build(sources);
  gc();
  const baseB = heapMb();
  const undoB: ProjectManifest[] = [];
  const timesB: number[] = [];
  for (let step = 0; step < HISTORY; step += 1) {
    timesB.push(
      timeSync(() => {
        const next = editShared(shared, kind, step);
        const changed = (Object.keys(next) as (keyof ProjectManifest)[]).some((key) => next[key] !== shared[key]);
        if (changed) undoB.push(shared);
        shared = next;
      }),
    );
  }
  gc();
  const heapB = heapMb() - baseB;
  if (undoB.length + shared.sources.length < 0) throw new Error("unreachable");
  return { heap: heapB, p50: summarize(timesB).p50, shared };
}

function strategyC(sources: number, kind: EditKind): number {
  // C: inverse patches (path + previous value).
  const patched = build(sources);
  gc();
  const baseC = heapMb();
  const undoC: { path: (string | number)[]; previous: unknown }[] = [];
  for (let step = 0; step < HISTORY; step += 1) {
    if (kind === "scalar") {
      undoC.push({ path: ["sourceAudioVolumePercent"], previous: patched.sourceAudioVolumePercent });
      patched.sourceAudioVolumePercent = step % 2 === 0 ? 90 : 100;
    } else {
      const index = step % patched.sources.length;
      undoC.push({ path: ["sources", index], previous: structuredClone(patched.sources[index]) });
      patched.sources[index].sizeBytes += 1;
    }
  }
  gc();
  const heapC = heapMb() - baseC;
  if (undoC.length + patched.sources.length < 0) throw new Error("unreachable");
  return heapC;
}

function measure(sources: number, kind: EditKind): Row {
  const manifestMb = Buffer.byteLength(JSON.stringify(build(sources), null, 2)) / 1024 / 1024;
  const a = strategyA(sources, kind);
  const b = strategyB(sources, kind);
  const heapC = strategyC(sources, kind);
  const { shared } = b;
  const fullWriteKb = Buffer.byteLength(JSON.stringify(shared, null, 2)) / 1024;
  const deltaPayload =
    kind === "scalar"
      ? { op: "set", path: ["sourceAudioVolumePercent"], value: 90 }
      : { op: "set", path: ["sources", 0], value: shared.sources[0] };
  const deltaWriteKb = Buffer.byteLength(`${JSON.stringify(deltaPayload)}\n`) / 1024;
  return {
    sources,
    kind,
    manifestMb,
    heapA: a.heap,
    heapB: b.heap,
    heapC,
    fullWriteKb,
    deltaWriteKb,
    editA: a.p50,
    editB: b.p50,
  };
}

describe("project history strategies (ADR-0071)", () => {
  it("measures undo memory, write volume and edit overhead", () => {
    const rows: Row[] = [];
    for (const sources of [1_000, 10_000])
      for (const kind of ["scalar", "source"] as const) rows.push(measure(sources, kind));
    const lines = [
      "| sources | edit | manifest MB | A heap +MB (50 undo) | B heap +MB | C heap +MB | full write KB (A,B) | delta write KB | A clone+compare ms | B ref-compare ms |",
      "|---|---|---|---|---|---|---|---|---|---|",
      ...rows.map(
        (r) =>
          `| ${r.sources} | ${r.kind} | ${fmt(r.manifestMb, 2)} | ${fmt(r.heapA, 1)} | ${fmt(r.heapB, 2)} | ${fmt(r.heapC, 2)} | ${fmt(r.fullWriteKb, 0)} | ${fmt(r.deltaWriteKb, 2)} | ${fmt(r.editA, 1)} | ${fmt(r.editB, 3)} |`,
      ),
    ];
    console.log(`\n${lines.join("\n")}\n`);
  });
});

import { describe, it } from "vitest";
import { overlappingCueIds } from "../../src/renderer/components/subtitle-studio/helpers";
import type { SubtitleCue } from "../../src/shared/domain";
import { fmt, measureSync, mulberry32 } from "./timing";

function cue(id: number, startMs: number, endMs: number): SubtitleCue {
  return { id: `c${id}`, startMs, endMs, text: "x", timelineScope: "MAIN", reviewStatus: "CONFIRMED" };
}

/** Realistic: ~2.5 s cues laid out back to back with ~5% jittered overlaps. */
function realistic(count: number): SubtitleCue[] {
  const rand = mulberry32(42);
  const cues: SubtitleCue[] = [];
  let cursor = 0;
  for (let i = 0; i < count; i += 1) {
    const duration = 1500 + Math.floor(rand() * 2000);
    cues.push(cue(i, cursor, cursor + duration));
    cursor += duration + (rand() < 0.05 ? -300 : 100);
  }
  return cues;
}

/** Worst case: every cue overlaps every other (all contain a common instant). */
function worstCase(count: number): SubtitleCue[] {
  return Array.from({ length: count }, (_, i) => cue(i, i, count * 2 + i));
}

describe("overlappingCueIds timing", () => {
  it("prints timings", () => {
    const rows: string[] = [
      "| cues | case | overlapping ids | runs | p50 ms | p95 ms | max ms |",
      "|---|---|---|---|---|---|---|",
    ];
    for (const count of [1_000, 10_000]) {
      for (const [label, cues, runs] of [
        ["realistic (sparse)", realistic(count), 200],
        ["worst (all overlap)", worstCase(count), count >= 10_000 ? 20 : 100],
      ] as const) {
        const size = overlappingCueIds(cues).size;
        const stats = measureSync(() => void overlappingCueIds(cues), runs);
        rows.push(
          `| ${count} | ${label} | ${size} | ${stats.runs} | ${fmt(stats.p50)} | ${fmt(stats.p95)} | ${fmt(stats.max)} |`,
        );
      }
    }
    console.log(`\n${rows.join("\n")}\n`);
  });
});

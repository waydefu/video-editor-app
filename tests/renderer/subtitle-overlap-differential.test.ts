import { describe, expect, it } from "vitest";
import { cueScope, overlappingCueIds } from "../../src/renderer/components/subtitle-studio/helpers";
import type { SubtitleCue } from "../../src/shared/domain";
import { mulberry32 } from "../bench/timing";

/** Frozen copy of the pre-#68 implementation (sort + early-exit inner loop). */
function referenceOverlappingCueIds(cues: SubtitleCue[]): Set<string> {
  const result = new Set<string>();
  for (const timelineScope of ["INTRO", "MAIN"] as const) {
    const scoped = cues
      .filter((cue) => cueScope(cue) === timelineScope && cue.reviewStatus !== "REJECTED")
      .sort((left, right) => left.startMs - right.startMs || left.endMs - right.endMs);
    for (let index = 0; index < scoped.length; index += 1) {
      for (
        let following = index + 1;
        following < scoped.length && scoped[following].startMs < scoped[index].endMs;
        following += 1
      ) {
        if (
          Math.max(scoped[index].startMs, scoped[following].startMs) <
          Math.min(scoped[index].endMs, scoped[following].endMs)
        ) {
          result.add(scoped[index].id);
          result.add(scoped[following].id);
        }
      }
    }
  }
  return result;
}

/** Obvious O(n^2) definition, independent of sorting. */
function bruteForceOverlappingCueIds(cues: SubtitleCue[]): Set<string> {
  const result = new Set<string>();
  const eligible = cues.filter((cue) => cue.reviewStatus !== "REJECTED");
  for (const left of eligible) {
    for (const right of eligible) {
      if (left === right || cueScope(left) !== cueScope(right)) continue;
      if (Math.max(left.startMs, right.startMs) < Math.min(left.endMs, right.endMs)) result.add(left.id);
    }
  }
  return result;
}

function cue(id: string, startMs: number, endMs: number, extra: Partial<SubtitleCue> = {}): SubtitleCue {
  return { id, startMs, endMs, text: id, ...extra };
}

function expectAllEqual(cues: SubtitleCue[]) {
  const actual = [...overlappingCueIds(cues)].sort();
  expect(actual).toEqual([...referenceOverlappingCueIds(cues)].sort());
  expect(actual).toEqual([...bruteForceOverlappingCueIds(cues)].sort());
}

describe("overlappingCueIds differential", () => {
  it("handles edge cases identically to the reference", () => {
    const cases: Record<string, SubtitleCue[]> = {
      empty: [],
      single: [cue("a", 0, 1_000)],
      adjacent: [cue("a", 0, 1_000), cue("b", 1_000, 2_000)],
      overlapByOneMs: [cue("a", 0, 1_001), cue("b", 1_000, 2_000)],
      nested: [cue("a", 0, 10_000), cue("b", 2_000, 3_000), cue("c", 4_000, 5_000), cue("d", 20_000, 21_000)],
      identicalTimes: [cue("a", 500, 900), cue("b", 500, 900), cue("c", 500, 900)],
      sameStartDifferentEnd: [cue("a", 0, 100), cue("b", 0, 5_000), cue("c", 4_999, 6_000)],
      zeroLength: [cue("z", 500, 500), cue("a", 0, 1_000), cue("z2", 0, 0), cue("z3", 1_000, 1_000)],
      zeroLengthAlone: [cue("z", 5, 5), cue("y", 5, 5)],
      inverted: [cue("bad", 900, 100), cue("a", 0, 1_000), cue("b", 500, 2_000)],
      scopes: [
        cue("m", 0, 1_000),
        cue("i", 500, 1_500, { timelineScope: "INTRO" }),
        cue("m2", 900, 2_000, { timelineScope: "MAIN" }),
        cue("i2", 0, 600, { timelineScope: "INTRO" }),
      ],
      rejectedExcluded: [cue("a", 0, 1_000), cue("r", 0, 5_000, { reviewStatus: "REJECTED" }), cue("b", 2_000, 3_000)],
      rejectedNotBlocking: [
        cue("a", 0, 10_000),
        cue("r", 100, 200, { reviewStatus: "REJECTED" }),
        cue("b", 9_000, 9_500),
      ],
      unsorted: [cue("c", 3_000, 4_000), cue("a", 0, 2_000), cue("b", 1_500, 3_000)],
      chain: [cue("a", 0, 1_000), cue("b", 900, 1_900), cue("c", 1_800, 2_800), cue("d", 2_800, 3_000)],
    };
    for (const cues of Object.values(cases)) expectAllEqual(cues);
    expect([...overlappingCueIds(cases.adjacent)]).toEqual([]);
    expect([...overlappingCueIds(cases.zeroLength)]).toEqual([]);
    expect([...overlappingCueIds(cases.rejectedExcluded)]).toEqual([]);
    expect([...overlappingCueIds(cases.identicalTimes)].sort()).toEqual(["a", "b", "c"]);
  });

  it("matches the reference and brute force on random cue sets", () => {
    const rand = mulberry32(20260807);
    for (let round = 0; round < 400; round += 1) {
      const count = Math.floor(rand() * 40);
      // Small time grid on purpose: forces ties, adjacency, zero-length and identical cues.
      const grid = [5, 20, 200][round % 3];
      const cues: SubtitleCue[] = [];
      for (let i = 0; i < count; i += 1) {
        const start = Math.floor(rand() * grid);
        const length = rand() < 0.15 ? 0 : Math.floor(rand() * (grid / 2));
        const extra: Partial<SubtitleCue> = {};
        if (rand() < 0.3) extra.timelineScope = "INTRO";
        else if (rand() < 0.3) extra.timelineScope = "MAIN";
        if (rand() < 0.15) extra.reviewStatus = "REJECTED";
        else if (rand() < 0.2) extra.reviewStatus = "DRAFT";
        cues.push(cue(`c${i}`, start, start + length, extra));
      }
      expectAllEqual(cues);
    }
  });

  it("matches on larger random sets and does not mutate its input order", () => {
    const rand = mulberry32(7);
    const cues: SubtitleCue[] = [];
    for (let i = 0; i < 2_000; i += 1) {
      const start = Math.floor(rand() * 60_000);
      cues.push(cue(`c${i}`, start, start + Math.floor(rand() * 4_000)));
    }
    const before = cues.map((item) => item.id);
    expectAllEqual(cues);
    expect(cues.map((item) => item.id)).toEqual(before);
  });
});

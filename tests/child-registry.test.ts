import { spawn } from "node:child_process";
import { describe, expect, it } from "vitest";
import { killAllRegisteredChildren, registerChild, registeredChildCount } from "../src/main/services/child-registry";
import { SHORT_JOB_TIMEOUT_MS, scaledJobTimeoutMs } from "../src/main/services/job-timeout";
import { StageProgressTracker } from "../src/main/services/stage-progress";

describe("child process registry", () => {
  it("kills every registered live child and forgets exited ones", async () => {
    const live = registerChild(spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore" }));
    const quick = registerChild(spawn(process.execPath, ["-e", ""], { stdio: "ignore" }));
    await new Promise((resolve) => quick.once("exit", resolve));
    expect(registeredChildCount()).toBe(1);
    const liveExit = new Promise<string | null>((resolve) => live.once("exit", (_code, signal) => resolve(signal)));
    expect(killAllRegisteredChildren()).toBe(1);
    expect(await liveExit).toBe("SIGKILL");
    expect(registeredChildCount()).toBe(0);
  });
});

describe("job timeouts", () => {
  it("uses max(120 s, 3x duration)", () => {
    expect(scaledJobTimeoutMs(undefined)).toBe(SHORT_JOB_TIMEOUT_MS);
    expect(scaledJobTimeoutMs(10_000)).toBe(120_000);
    expect(scaledJobTimeoutMs(600_000)).toBe(1_800_000);
  });
});

describe("StageProgressTracker", () => {
  it("sums concurrent jobs and never reports a lower value", () => {
    const tracker = new StageProgressTracker(70);
    expect(tracker.report("a", 50, 0, 2)).toBeCloseTo(17.5);
    expect(tracker.report("b", 50, 0, 2)).toBeCloseTo(35);
    // Job a reporting last with an early percent must not move the bar backwards or double count.
    expect(tracker.report("a", 60, 0, 2)).toBeCloseTo(38.5);
    expect(tracker.report("a", 10, 0, 2)).toBeGreaterThanOrEqual(38.5);
    tracker.finish("a");
    expect(tracker.report("b", 70, 1, 2)).toBeGreaterThanOrEqual(38.5);
    expect(tracker.report("b", 100, 1, 2)).toBeCloseTo(70);
  });
});

import { describe, expect, it } from "vitest";
import { JobRegistry, isTerminalJobState, type JobState } from "../src/main/services/job-lifecycle";

describe("JobLifecycle state machine", () => {
  it("walks the normal path QUEUED -> PREFLIGHT -> RUNNING -> COMPLETED", () => {
    const registry = new JobRegistry();
    const job = registry.begin("CONCAT_RENDER");
    expect(job.state).toBe("QUEUED");
    expect(job.transition("PREFLIGHT")).toBe(true);
    expect(job.transition("RUNNING")).toBe(true);
    expect(registry.finish(job, "COMPLETED")).toBe(true);
    expect(job.state).toBe("COMPLETED");
    expect(registry.busy).toBe(false);
  });

  it("rejects illegal transitions without throwing or changing state", () => {
    const job = new JobRegistry().begin("x");
    expect(job.transition("RUNNING")).toBe(false);
    expect(job.transition("COMPLETED")).toBe(false);
    expect(job.state).toBe("QUEUED");
    job.transition("PREFLIGHT");
    expect(job.transition("QUEUED")).toBe(false);
    expect(job.transition("PREFLIGHT")).toBe(false);
  });

  it("never leaves a terminal state", () => {
    const registry = new JobRegistry();
    for (const terminal of ["COMPLETED", "CANCELLED", "FAILED"] as const) {
      const job = registry.begin("x");
      job.transition("PREFLIGHT");
      job.transition("RUNNING");
      registry.finish(job, terminal);
      for (const next of [
        "QUEUED",
        "PREFLIGHT",
        "RUNNING",
        "CANCELLING",
        "COMPLETED",
        "CANCELLED",
        "FAILED",
      ] as JobState[])
        expect(job.transition(next)).toBe(false);
      expect(job.state).toBe(terminal);
      expect(isTerminalJobState(job.state)).toBe(true);
    }
  });

  it("cancel aborts exactly once, in every live state", () => {
    for (const steps of [[], ["PREFLIGHT"], ["PREFLIGHT", "RUNNING"]] as JobState[][]) {
      const job = new JobRegistry().begin("x");
      for (const step of steps) job.transition(step);
      expect(job.cancel("USER_CANCEL")).toBe(true);
      expect(job.state).toBe("CANCELLING");
      expect(job.signal.aborted).toBe(true);
      expect(job.signal.reason).toBe("USER_CANCEL");
      expect(job.cancel("OTHER")).toBe(false);
      expect(job.signal.reason).toBe("USER_CANCEL");
    }
  });

  it("cancel after a terminal state is a no-op and does not abort", () => {
    const registry = new JobRegistry();
    const job = registry.begin("x");
    job.transition("PREFLIGHT");
    job.transition("RUNNING");
    registry.finish(job, "COMPLETED");
    expect(job.cancel()).toBe(false);
    expect(job.signal.aborted).toBe(false);
    expect(job.state).toBe("COMPLETED");
  });

  it("a cancelled job can finish as CANCELLED, and a render that finished anyway may complete from CANCELLING", () => {
    const registry = new JobRegistry();
    const a = registry.begin("x");
    a.transition("PREFLIGHT");
    a.cancel();
    expect(registry.finish(a, "CANCELLED")).toBe(true);
    const b = registry.begin("x");
    b.transition("PREFLIGHT");
    b.transition("RUNNING");
    b.cancel();
    expect(registry.finish(b, "COMPLETED")).toBe(true);
    expect(b.state).toBe("COMPLETED");
  });

  it("finish always frees the slot, falling back to FAILED for an illegal outcome", () => {
    const registry = new JobRegistry();
    const job = registry.begin("x");
    expect(registry.finish(job, "COMPLETED")).toBe(true);
    expect(job.state).toBe("FAILED");
    expect(registry.busy).toBe(false);
    expect(registry.finish(job, "COMPLETED")).toBe(false);
  });
});

describe("JobRegistry generations", () => {
  it("increases the generation per job and allows only one live job", () => {
    const registry = new JobRegistry();
    const first = registry.begin("x");
    expect(() => registry.begin("x")).toThrow("已有轉檔或資源作業正在進行");
    registry.finish(first, "FAILED");
    const second = registry.begin("x");
    expect(second.generation).toBeGreaterThan(first.generation);
  });

  it("only the active job counts as current, so late events from an older generation are dropped", () => {
    const registry = new JobRegistry();
    const old = registry.begin("x");
    expect(old.isCurrent).toBe(true);
    registry.finish(old, "COMPLETED");
    expect(old.isCurrent).toBe(false);
    const next = registry.begin("x");
    expect(next.isCurrent).toBe(true);
    expect(old.isCurrent).toBe(false);
  });

  it("cancelActive is idempotent, ignores an idle registry and rejects a stale generation", () => {
    const registry = new JobRegistry();
    expect(registry.cancelActive()).toBe(false);
    const old = registry.begin("x");
    registry.finish(old, "CANCELLED");
    const next = registry.begin("x");
    expect(registry.cancelActive("USER_CANCEL", old.generation)).toBe(false);
    expect(next.signal.aborted).toBe(false);
    expect(registry.cancelActive("USER_CANCEL", next.generation)).toBe(true);
    expect(registry.cancelActive("USER_CANCEL")).toBe(false);
    expect(registry.busy).toBe(true);
    registry.finish(next, "CANCELLED");
    expect(registry.busy).toBe(false);
    expect(registry.cancelActive()).toBe(false);
  });
});

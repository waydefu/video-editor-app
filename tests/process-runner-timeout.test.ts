import { describe, expect, it } from "vitest";
import { runProcess } from "../src/main/services/process-runner";

describe("runProcess deadline", () => {
  it("kills a stalled process at timeoutMs and reports a failure, not a user cancellation", async () => {
    const started = Date.now();
    await expect(
      runProcess(process.execPath, ["-e", "setTimeout(() => {}, 20000)"], undefined, { timeoutMs: 300 }),
    ).rejects.toMatchObject({ name: "ProcessFailure", message: expect.stringContaining("逾時") });
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("still reports AbortError when the caller aborts before the deadline", async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 100);
    await expect(
      runProcess(process.execPath, ["-e", "setTimeout(() => {}, 20000)"], controller.signal, { timeoutMs: 15_000 }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});

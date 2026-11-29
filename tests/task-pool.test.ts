import { describe, expect, it } from "vitest";
import { TaskPool } from "../src/main/services/task-pool";

describe("TaskPool", () => {
  it("cancels queued work before it starts", async () => {
    const pool = new TaskPool(1);
    let release!: () => void;
    const blocker = pool.run(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const controller = new AbortController();
    const cancelled = pool.run(async () => "should-not-run", controller.signal);
    controller.abort();
    release();
    await blocker;
    await expect(cancelled).rejects.toMatchObject({ name: "AbortError" });
  });

  it("rejects cancelled queued work while every slot stays busy", async () => {
    const pool = new TaskPool(1);
    let release!: () => void;
    const blocker = pool.run(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const controller = new AbortController();
    let started = false;
    const cancelled = pool.run(async () => {
      started = true;
    }, controller.signal);
    const observed = cancelled.catch((error: unknown) => error);
    controller.abort();
    try {
      await expect(
        Promise.race([observed, new Promise((resolve) => setImmediate(() => resolve("still-pending")))]),
      ).resolves.toMatchObject({ name: "AbortError" });
    } finally {
      release();
      await blocker;
      await observed;
    }
    expect(started).toBe(false);
  });

  it("releases a slot when a task throws before returning a promise", async () => {
    const pool = new TaskPool(1);
    await expect(
      pool.run(() => {
        throw new Error("sync failure");
      }),
    ).rejects.toThrow("sync failure");
    await expect(
      Promise.race([pool.run(async () => "next"), new Promise((resolve) => setImmediate(() => resolve("stuck")))]),
    ).resolves.toBe("next");
  });

  it.each([0, NaN, Infinity, 1.5])("rejects invalid concurrency %s", (concurrency) => {
    expect(() => new TaskPool(concurrency)).toThrow();
  });
});

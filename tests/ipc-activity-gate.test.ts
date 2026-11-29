import { describe, expect, it } from "vitest";
import { IpcActivityGate } from "../src/main/services/ipc-activity-gate";

describe("IPC update admission", () => {
  it("blocks switching while an asynchronous operation is pending", async () => {
    const gate = new IpcActivityGate();
    let finish!: () => void;
    const pending = gate.run(() => new Promise<void>((resolve) => (finish = resolve)));
    expect(() => gate.seal()).toThrow();
    finish();
    await pending;
    const release = gate.seal();
    await expect(gate.run(() => 1)).rejects.toThrow();
    release();
    await expect(gate.run(() => 1)).resolves.toBe(1);
  });
});

it("excludes only the actual completing invocation, not unrelated pending IPC work", async () => {
  const gate = new IpcActivityGate();
  let finish!: () => void;
  const pending = gate.run(() => new Promise<void>((resolve) => (finish = resolve)));
  expect(gate.isBusy()).toBe(true);
  expect(gate.isBusy(true)).toBe(true);
  await gate.run(async () => {
    expect(gate.isBusy(true)).toBe(true);
    finish();
    await pending;
    expect(gate.isBusy()).toBe(true);
    expect(gate.isBusy(true)).toBe(false);
  });
  expect(gate.isBusy()).toBe(false);
});

it("a repeated release of a former seal cannot unseal a newer seal", async () => {
  const gate = new IpcActivityGate();
  const first = gate.seal();
  first();
  const second = gate.seal();
  first();
  expect(gate.isSealed).toBe(true);
  await expect(gate.run(() => true)).rejects.toThrow();
  second();
  expect(gate.isSealed).toBe(false);
});

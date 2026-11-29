import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { RenderCheckpointStore } from "../src/main/services/render-checkpoint";
import type { ConcatRenderRequest } from "../src/shared/domain";

const fault = vi.hoisted(() => ({ enabled: false }));
vi.mock("node:fs/promises", async () => {
  const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  return {
    ...actual,
    copyFile: async (from: string, to: string, flags?: number) => {
      if (fault.enabled && to.endsWith(".v082.render-state.json")) {
        // Simulate copyFile truncating the current record before the volume fails.
        await actual.writeFile(to, "{");
        throw Object.assign(new Error("simulated disk full"), { code: "ENOSPC" });
      }
      return actual.copyFile(from, to, flags);
    },
    rename: async (from: string, to: string) => {
      if (fault.enabled && to.endsWith(".v082.render-state.json"))
        throw Object.assign(new Error("simulated disk full"), { code: "ENOSPC" });
      return actual.rename(from, to);
    },
  };
});

let root = "";
afterEach(async () => {
  fault.enabled = false;
  if (root) await rm(root, { recursive: true, force: true });
});

it("keeps previously durable checkpoint JSON intact when publishing a replacement fails", async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "checkpoint-save-fault-"));
  const stateRoot = path.join(root, "state");
  const store = new RenderCheckpointStore(stateRoot);
  const record = await store.create(
    "12345678-1234-1234-1234-123456789abc",
    "2026-11-29T00:00:00.000Z",
    "signature",
    "NORMAL",
    path.join(root, "out.mp4"),
    {
      outputToken: "token",
      orderedAssetIds: ["asset-1"],
      transitionSeconds: 0.3,
      resolution: "360P",
    } as ConcatRenderRequest,
  );
  const statePath = path.join(stateRoot, `${record.projectId}.v082.render-state.json`);
  const before = await readFile(statePath, "utf8");
  record.lastError = "new attempt";
  fault.enabled = true;
  await expect(store.save(record)).rejects.toMatchObject({ code: "ENOSPC" });
  fault.enabled = false;
  expect(await readFile(statePath, "utf8")).toBe(before);
  expect((await new RenderCheckpointStore(stateRoot).load(record.projectId))?.lastError).toBeUndefined();
});

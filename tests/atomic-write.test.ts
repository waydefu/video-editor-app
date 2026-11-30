import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const writeControl = vi.hoisted(() => ({ calls: [] as Array<{ target: string; options: unknown }> }));

vi.mock("node:fs/promises", async () => {
  const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  return {
    ...actual,
    writeFile: (target: Parameters<typeof actual.writeFile>[0], data: never, options?: never) => {
      writeControl.calls.push({ target: String(target), options });
      return actual.writeFile(target, data, options);
    },
  };
});

import { preserveCorruptFile, writeFileAtomically } from "../src/main/services/atomic-output";
import { UserPreferencesStore } from "../src/main/services/user-preferences";

const roots: string[] = [];
async function tempRoot(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "atomic-write-"));
  roots.push(root);
  return root;
}
afterEach(async () => {
  writeControl.calls.length = 0;
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("shared atomic settings write", () => {
  it("flushes the temp file to disk, replaces the destination and leaves no partial behind", async () => {
    const root = await tempRoot();
    const target = path.join(root, "settings.json");
    await writeFile(target, "old");
    writeControl.calls.length = 0;
    await writeFileAtomically(target, "new");
    expect(await readFile(target, "utf8")).toBe("new");
    expect(writeControl.calls).toHaveLength(1);
    expect(writeControl.calls[0].target).not.toBe(target);
    expect(writeControl.calls[0].options).toMatchObject({ flag: "wx", flush: true });
    expect(await readdir(root)).toEqual(["settings.json"]);
  });

  it("keeps the previous file and removes the temp file when the write is aborted", async () => {
    const root = await tempRoot();
    const target = path.join(root, "settings.json");
    await writeFile(target, "old");
    const controller = new AbortController();
    controller.abort();
    await expect(writeFileAtomically(target, "new", { signal: controller.signal })).rejects.toThrow();
    expect(await readFile(target, "utf8")).toBe("old");
    expect(await readdir(root)).toEqual(["settings.json"]);
  });

  it("is used by the user preference store", async () => {
    const root = await tempRoot();
    const store = new UserPreferencesStore(root);
    await store.initialize();
    expect(writeControl.calls.some((call) => (call.options as { flush?: boolean })?.flush === true)).toBe(true);
  });

  it("preserves corrupt bytes without overwriting an earlier copy", async () => {
    const root = await tempRoot();
    const target = path.join(root, "settings.json");
    await writeFile(target, "broken-1");
    const first = await preserveCorruptFile(target);
    await writeFile(target, "broken-2");
    const second = await preserveCorruptFile(target);
    expect(first).not.toBe(second);
    expect(await readFile(first!, "utf8")).toBe("broken-1");
    expect(await readFile(second!, "utf8")).toBe("broken-2");
    await rm(target);
    await expect(preserveCorruptFile(target)).resolves.toBeUndefined();
  });
});

import { chmod, link, mkdir, mkdtemp, rm, symlink, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { assertOutputPathNotProtected, type ProtectedPathEntry } from "../src/main/services/protected-output-path";

// #67 (M5-03): behaviour of the source identity check with bounded concurrency.
// UNC, NTFS junctions/reparse points and slow-I/O behaviour cannot be exercised on Linux (see todo below).
const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) {
    await chmod(path.join(root, "locked"), 0o755).catch(() => undefined);
    await rm(root, { recursive: true, force: true });
  }
});

async function setup(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "source-identity-"));
  roots.push(root);
  return root;
}

async function manySources(root: string, count: number): Promise<ProtectedPathEntry[]> {
  const dir = path.join(root, "many");
  await mkdir(dir, { recursive: true });
  const entries: ProtectedPathEntry[] = [];
  for (let index = 0; index < count; index += 1) {
    const file = path.join(dir, `clip-${index}.mp4`);
    await writeFile(file, `media ${index}`);
    entries.push({ label: `素材${index}`, path: file });
  }
  return entries;
}

describe("source identity check", () => {
  it("reports the first conflicting entry in original order, across concurrency batches", async () => {
    const root = await setup();
    const entries = await manySources(root, 60);
    const output = path.join(root, "alias.mp4");
    // Entries 20 and 41 both resolve to the output file; the earlier one must win.
    await writeFile(output, "target");
    entries[41] = { label: "素材41", path: output };
    entries[20] = { label: "素材20", path: output };
    await expect(assertOutputPathNotProtected(output, entries)).rejects.toThrow(/素材20/);
    await expect(assertOutputPathNotProtected(output, entries)).rejects.not.toThrow(/素材41/);
  });

  it("blocks a conflict in the last position of a long list and passes a clean long list", async () => {
    const root = await setup();
    const entries = await manySources(root, 37);
    const output = path.join(root, "out.mp4");
    await expect(assertOutputPathNotProtected(output, entries)).resolves.toBeUndefined();
    await expect(assertOutputPathNotProtected(entries[36].path, entries)).rejects.toThrow(/素材36.*同一檔案/);
  });

  it("skips entries with an empty path", async () => {
    const root = await setup();
    await expect(
      assertOutputPathNotProtected(path.join(root, "out.mp4"), [{ label: "配樂", path: "" }]),
    ).resolves.toBeUndefined();
  });

  it("does not confuse the same file name in different folders", async () => {
    const root = await setup();
    await mkdir(path.join(root, "a"));
    await mkdir(path.join(root, "b"));
    const sourceA = path.join(root, "a", "clip.mp4");
    const sourceB = path.join(root, "b", "clip.mp4");
    await writeFile(sourceA, "a");
    await writeFile(sourceB, "b");
    await expect(assertOutputPathNotProtected(sourceB, [{ label: "A", path: sourceA }])).resolves.toBeUndefined();
    await expect(assertOutputPathNotProtected(sourceA, [{ label: "A", path: sourceA }])).rejects.toThrow(/同一檔案/);
  });

  it("blocks a hard link and a symlink to a source, also inside a long list", async (ctx) => {
    const root = await setup();
    const entries = await manySources(root, 30);
    const hard = path.join(root, "hard.mp4");
    const soft = path.join(root, "soft.mp4");
    await link(entries[25].path, hard);
    await expect(assertOutputPathNotProtected(hard, entries)).rejects.toThrow(/素材25/);
    try {
      await symlink(entries[3].path, soft, "file");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EPERM") ctx.skip();
      throw error;
    }
    await expect(assertOutputPathNotProtected(soft, entries)).rejects.toThrow(/素材3/);
  });

  it("re-reads the file system on every call: a source replaced externally is detected, nothing is cached", async () => {
    const root = await setup();
    const source = path.join(root, "clip.mp4");
    const output = path.join(root, "project.swproj");
    await writeFile(source, "original");
    await writeFile(output, "project");
    const entries = [{ label: "素材", path: source }];
    await expect(assertOutputPathNotProtected(output, entries)).resolves.toBeUndefined();
    // Size/mtime change alone does not make it the same file.
    await writeFile(source, "original but longer");
    await utimes(source, new Date(0), new Date(0));
    await expect(assertOutputPathNotProtected(output, entries)).resolves.toBeUndefined();
    // The source is swapped for a hard link to the output file (new inode): must now block.
    await rm(source);
    await link(output, source);
    await expect(assertOutputPathNotProtected(output, entries)).rejects.toThrow(/同一檔案/);
    // Swapped back for an unrelated file: must pass again.
    await rm(source);
    await writeFile(source, "fresh");
    await expect(assertOutputPathNotProtected(output, entries)).resolves.toBeUndefined();
  });

  it("protects a missing source by canonical path and does not throw for it", async () => {
    const root = await setup();
    const missing = path.join(root, "gone", "clip.mp4");
    const entries = [{ label: "素材", path: missing }];
    await expect(assertOutputPathNotProtected(path.join(root, "out.swproj"), entries)).resolves.toBeUndefined();
    await expect(assertOutputPathNotProtected(missing, entries)).rejects.toThrow(/同一檔案/);
  });

  // Running as root bypasses chmod, so the denied-access case cannot be produced there.
  it.runIf(process.platform !== "win32" && process.getuid?.() !== 0)(
    "permission denied on a source folder: path-based check for project files, blocked overwrite when fail-closed",
    async () => {
      const root = await setup();
      const locked = path.join(root, "locked");
      await mkdir(locked);
      const source = path.join(locked, "clip.mp4");
      await writeFile(source, "media");
      await chmod(locked, 0o000);
      const entries = [{ label: "素材", path: source }];
      await expect(assertOutputPathNotProtected(path.join(root, "out.swproj"), entries)).resolves.toBeUndefined();
      await expect(assertOutputPathNotProtected(source, entries)).rejects.toThrow(/同一檔案/);
      const existing = path.join(root, "existing.mp4");
      await writeFile(existing, "old render");
      await expect(assertOutputPathNotProtected(existing, entries, { failClosed: true })).rejects.toThrow(/無法確認/);
    },
  );

  // A symlink loop fails realpath with ELOOP even as root, so it stands in for an unreadable source.
  it.runIf(process.platform !== "win32")(
    "fail-closed blocks overwriting an existing output when a source cannot be resolved",
    async () => {
      const root = await setup();
      const loop = path.join(root, "loop.mp4");
      await symlink(loop, loop);
      const entries = [{ label: "素材", path: loop }];
      const existing = path.join(root, "existing.mp4");
      await writeFile(existing, "old render");
      await expect(assertOutputPathNotProtected(existing, entries, { failClosed: true })).rejects.toThrow(
        /無法確認.*ELOOP/,
      );
      // A new file name cannot alias an existing file, so it still passes.
      await expect(
        assertOutputPathNotProtected(path.join(root, "new.mp4"), entries, { failClosed: true }),
      ).resolves.toBeUndefined();
      // Project files keep the path-based check: blocking would lock the user out of the project.
      await expect(assertOutputPathNotProtected(existing, entries)).resolves.toBeUndefined();
    },
  );

  // Not testable on Linux; needs a Windows machine (see docs/quality/source-identity.md).
  it.todo("UNC path (\\\\server\\share) source: identity and case-insensitive comparison");
  it.todo("NTFS junction / reparse point to a source folder");
  it.todo("NTFS hard link to a source, and case-only difference on a slow or network volume");
  it.todo("slow I/O: bounded concurrency timing on HDD / network share / antivirus");
});

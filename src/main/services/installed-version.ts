import path from "node:path";
import { realFs } from "./real-fs";
import { compareVersions } from "./version-number";

/**
 * Updates are installed next to the original folder, so the shortcut still opens the old program. This record lets it
 * hand over to the newest version that is known to start.
 */
interface InstalledVersion {
  version: string;
  executable: string;
  /** When the hand-over began. Still set some time later means that the new version did not open. */
  startingAt?: number;
}

/** Opening the shortcut again within this time means impatience, not that the new version failed. */
const STARTING_MS = 30_000;
/** What the updater downloads into its folder, complete or broken off. */
const DOWNLOAD = /^SceneryWalker-v([\d.]+)-[a-f0-9]{12}\.(?:zip|app)(?:\.[a-f0-9-]+\.partial)?$/;

let pageVersion: string | undefined;

/** The version the user sees: newer than the program after an update that only changed the page. */
export const getPageVersion = (programVersion: string) => pageVersion ?? programVersion;
export const setPageVersion = (version: string) => {
  pageVersion = version;
};

const recordPath = (updatesRoot: string) => path.join(updatesRoot, "current.json");

function write(updatesRoot: string, record: InstalledVersion): void {
  realFs.mkdirSync(updatesRoot, { recursive: true });
  const target = recordPath(updatesRoot);
  realFs.writeFileSync(`${target}.partial`, JSON.stringify(record));
  // A virus scanner may hold the file for a moment.
  for (let attempt = 1; ; attempt += 1) {
    try {
      realFs.renameSync(`${target}.partial`, target);
      return;
    } catch (error) {
      if (attempt === 5) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
}

/** Call only for a version that has opened, or whose program code is the one running now. */
export function rememberInstalledVersion(updatesRoot: string, version: string, executable: string): void {
  write(updatesRoot, { version, executable });
}

/** The newer program to open instead of this one. Notes the time, so a version that does not open is not tried again and again. */
export function takeNewerVersion(updatesRoot: string, currentVersion: string): string | undefined {
  try {
    const record = JSON.parse(realFs.readFileSync(recordPath(updatesRoot), "utf8")) as InstalledVersion;
    const versions = path.join(updatesRoot, "versions") + path.sep;
    if (
      (record.startingAt !== undefined && Date.now() - record.startingAt > STARTING_MS) ||
      compareVersions(record.version, currentVersion) <= 0 ||
      !path.normalize(record.executable).startsWith(versions) ||
      !realFs.statSync(record.executable).isFile()
    )
      return undefined;
    if (record.startingAt === undefined) write(updatesRoot, { ...record, startingAt: Date.now() });
    return record.executable;
  } catch {
    return undefined;
  }
}

/** Keeps the running version and the one before; everything here was put here by the updater. */
export async function removeOldVersions(
  updatesRoot: string,
  currentVersion: string,
  keep: readonly string[],
): Promise<void> {
  for (const name of await realFs.promises.readdir(updatesRoot).catch(() => [] as string[])) {
    const version = DOWNLOAD.exec(name)?.[1];
    if (version && compareVersions(version, currentVersion) <= 0)
      await realFs.promises.rm(path.join(updatesRoot, name), { force: true });
  }
  const versions = path.join(updatesRoot, "versions");
  const names = await realFs.promises.readdir(versions).catch(() => [] as string[]);
  const folders = await Promise.all(
    names
      .filter((name) => name.startsWith("version-"))
      .map(async (name) => {
        const folder = path.join(versions, name);
        return { folder, changed: (await realFs.promises.stat(folder)).mtimeMs };
      }),
  );
  const unused = folders
    .filter(({ folder }) => !keep.some((file) => path.normalize(file).startsWith(folder + path.sep)))
    .sort((a, b) => b.changed - a.changed)
    .slice(1);
  for (const { folder } of unused) await realFs.promises.rm(folder, { recursive: true, force: true });
}

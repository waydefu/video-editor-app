import { createPackage } from "@electron/asar";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onlyPageDiffers } from "../src/main/services/app-archive";
import { rememberInstalledVersion, removeOldVersions, takeNewerVersion } from "../src/main/services/installed-version";
import { PortableUpdateService } from "../src/main/services/portable-update";
import { hashRuntime } from "../src/main/services/portable-update-install";

const PACKAGE = "SceneryWalkerSourceOrganizer-win32-x64";
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "layered-update-"));
});
afterEach(() => rm(root, { recursive: true, force: true }));

async function archive(name: string, files: Record<string, string>): Promise<string> {
  const source = path.join(root, `${name}-source`);
  for (const [file, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(source, file)), { recursive: true });
    await writeFile(path.join(source, file), text);
  }
  const target = path.join(root, `${name}.bin`);
  await createPackage(source, target);
  return target;
}

const app = (version: string, page: string, main = "main()") => ({
  "package.json": JSON.stringify({ name: "app", main: "dist-electron/main.js", version }),
  "dist/index.html": page,
  "dist-electron/main.js": main,
});

async function install(version: string, appArchive: string): Promise<string> {
  const directory = path.join(root, "installed", PACKAGE);
  await mkdir(path.join(directory, "resources", "assets"), { recursive: true });
  await writeFile(path.join(directory, `SceneryWalkerSourceOrganizer-v${version}.exe`), "electron");
  await writeFile(path.join(directory, "ffmpeg.dll"), "library");
  await writeFile(path.join(directory, "使用說明.txt"), `v${version}`);
  await cp(appArchive, path.join(directory, "resources", "app.asar"));
  return directory;
}

async function release(next: string, runtimeHash: string) {
  const bytes = await readFile(next);
  const info = (file: string, data: Buffer) => ({
    file,
    bytes: data.length,
    sha256: createHash("sha256").update(data).digest("hex"),
  });
  const zip = Buffer.from("complete package");
  const payload = Buffer.from(
    JSON.stringify({
      schemaVersion: 1,
      version: "0.89.0",
      ...info("scenerywalker-portable-win-x64.zip", zip),
      app: { ...info("scenerywalker-portable-app-win-x64.asar", bytes), runtimeHash },
    }),
  );
  const manifest = JSON.stringify({
    payload: payload.toString("base64"),
    signature: sign(null, payload, privateKey).toString("base64"),
  });
  const names = [
    "scenerywalker-portable-win-x64.zip",
    "scenerywalker-portable-app-win-x64.asar",
    "scenerywalker-portable-update.json",
  ];
  return vi.fn<typeof fetch>(async (input) => {
    const url = String(input);
    if (url.endsWith("/releases/latest"))
      return Response.json({ tag_name: "v0.89.0", assets: names.map((name) => ({ name })) });
    if (url.endsWith(".json")) return new Response(manifest);
    return new Response(new Uint8Array(url.endsWith(".asar") ? bytes : zip));
  });
}

async function service(next: string, runtimeHash?: string) {
  const installed = await install("0.88.0", await archive("current", app("0.88.0", "old page")));
  const keyPath = path.join(root, "key.pem");
  await writeFile(keyPath, publicKey.export({ type: "spki", format: "pem" }));
  const fetcher = await release(next, runtimeHash ?? (await hashRuntime(installed)));
  const smoke = vi.fn(async () => undefined);
  const extract = vi.fn(async (_file: string, destination: string) => {
    await cp(installed, path.join(destination, PACKAGE), { recursive: true });
    await cp(
      path.join(installed, "SceneryWalkerSourceOrganizer-v0.88.0.exe"),
      path.join(destination, PACKAGE, "SceneryWalkerSourceOrganizer-v0.89.0.exe"),
    );
  });
  const updates = new PortableUpdateService("0.88.0", true, path.join(root, "updates"), keyPath, fetcher, installed, {
    extract,
    smoke,
  });
  return { updates, fetcher, smoke, extract };
}

describe("layered updates", () => {
  it("downloads only the app when the rest is the same, and opens a new page without restarting", async () => {
    const next = await archive("next", app("0.89.0", "new page"));
    const { updates, fetcher, smoke, extract } = await service(next);
    expect((await updates.download()).state).toBe("READY");
    expect(fetcher.mock.calls.map(([url]) => String(url)).filter((url) => url.endsWith(".zip"))).toEqual([]);
    expect(await updates.prepare()).toMatchObject({ state: "PREPARED", withoutRestart: true });
    expect(extract).not.toHaveBeenCalled();
    expect(smoke).toHaveBeenCalledOnce();

    const open = vi.fn(async () => undefined);
    const applied = await updates.applyPage(open);
    expect(open).toHaveBeenCalledWith(
      path.join(applied.directory, "resources", "app.asar", "dist", "index.html"),
      "0.89.0",
    );
    expect((await readdir(applied.directory)).sort()).toEqual([
      "SceneryWalkerSourceOrganizer-v0.89.0.exe",
      "ffmpeg.dll",
      "resources",
    ]);
    expect(await readFile(path.join(applied.directory, "resources", "app.asar"))).toEqual(await readFile(next));
    expect(await updates.check()).toMatchObject({ state: "CURRENT", currentVersion: "0.89.0" });
  });

  it("asks for a restart when the program code changed", async () => {
    const { updates } = await service(await archive("next", app("0.89.0", "new page", "changed()")));
    await updates.download();
    expect(await updates.prepare()).toMatchObject({ state: "PREPARED", withoutRestart: false });
    await expect(updates.applyPage(async () => undefined)).rejects.toThrow(/重新啟動/);
    await updates.arm();
    expect(await updates.verifiedLaunch()).toContain("v0.89.0.exe");
  });

  it("downloads the complete package when the bundled files differ", async () => {
    const { updates, fetcher, extract } = await service(await archive("next", app("0.89.0", "page")), "other");
    await updates.download();
    expect(fetcher.mock.calls.some(([url]) => String(url).endsWith(".zip"))).toBe(true);
    await updates.prepare();
    expect(extract).toHaveBeenCalledOnce();
  });

  it("keeps the new version available when its page does not open, and refuses changed files", async () => {
    const { updates } = await service(await archive("next", app("0.89.0", "new page")));
    await updates.download();
    await updates.prepare();
    let page = "";
    await expect(
      updates.applyPage(async (file) => {
        page = file;
        throw new Error("打不開");
      }),
    ).rejects.toThrow("打不開");
    expect((await updates.check()).state).toBe("PREPARED");
    await writeFile(path.join(page, "..", "..", "..", "..", "ffmpeg.dll"), "changed");
    await expect(updates.applyPage(async () => undefined)).rejects.toThrow(/完整性/);
  });
});

it("onlyPageDiffers ignores the version and the page, and notices everything else", async () => {
  const base = await archive("base", app("1.0.0", "a"));
  expect(await onlyPageDiffers(base, await archive("page", app("1.1.0", "a much longer page")))).toBe(true);
  expect(await onlyPageDiffers(base, await archive("main", app("1.0.0", "a", "other()")))).toBe(false);
  const extra = { ...app("1.0.0", "a"), "node_modules/x/index.js": "x" };
  expect(await onlyPageDiffers(base, await archive("extra", extra))).toBe(false);
  const settings = { ...app("1.0.0", "a"), "package.json": JSON.stringify({ version: "1.0.0", main: "elsewhere.js" }) };
  expect(await onlyPageDiffers(base, await archive("settings", settings))).toBe(false);
});

describe("opening the newest version from the old shortcut", () => {
  const program = async (version: string) => {
    const directory = path.join(root, "versions", `version-${version}`, PACKAGE);
    await mkdir(directory, { recursive: true });
    const executable = path.join(directory, "app.exe");
    await writeFile(executable, version);
    return executable;
  };

  it("hands over once, and again only after the new version has opened", async () => {
    const newer = await program("0.89.0");
    expect(takeNewerVersion(root, "0.88.0")).toBeUndefined();
    rememberInstalledVersion(root, "0.89.0", newer);
    expect(takeNewerVersion(root, "0.89.0")).toBeUndefined();
    expect(takeNewerVersion(root, "0.88.0")).toBe(newer);
    // Opening the shortcut twice in a row is no failure of the new version.
    expect(takeNewerVersion(root, "0.88.0")).toBe(newer);
    // It never opened: this version runs itself instead of trying forever.
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
    expect(takeNewerVersion(root, "0.88.0")).toBeUndefined();
    vi.restoreAllMocks();
    rememberInstalledVersion(root, "0.89.0", newer);
    expect(takeNewerVersion(root, "0.88.0")).toBe(newer);
  });

  it("ignores programs outside the updates folder and deleted ones", async () => {
    await writeFile(path.join(root, "other.exe"), "");
    rememberInstalledVersion(root, "0.89.0", path.join(root, "versions", "..", "other.exe"));
    expect(takeNewerVersion(root, "0.88.0")).toBeUndefined();
    rememberInstalledVersion(root, "0.89.0", path.join(root, "versions", "gone", "app.exe"));
    expect(takeNewerVersion(root, "0.88.0")).toBeUndefined();
  });

  it("keeps the running version and the one before", async () => {
    const programs = [await program("1"), await program("2"), await program("3"), await program("4")];
    await mkdir(path.join(root, "versions", "mine"));
    for (const [index, file] of programs.entries())
      await utimes(path.dirname(path.dirname(file)), index + 1, index + 1);
    await removeOldVersions(root, "0.89.0", [programs[1]]);
    expect((await readdir(path.join(root, "versions"))).sort()).toEqual(["mine", "version-2", "version-4"]);
  });

  it("deletes downloads that are installed already, and nothing else", async () => {
    const id = "0123456789ab";
    const kept = [`SceneryWalker-v0.90.0-${id}.zip`, "SceneryWalker-v0.88.0-mine.zip", "current.json"];
    const used = [
      `SceneryWalker-v0.88.0-${id}.zip`,
      `SceneryWalker-v0.89.0-${id}.app`,
      `SceneryWalker-v0.89.0-${id}.app.${crypto.randomUUID()}.partial`,
    ];
    await Promise.all([...kept, ...used].map((name) => writeFile(path.join(root, name), "")));
    await removeOldVersions(root, "0.89.0", []);
    expect((await readdir(root)).sort()).toEqual([...kept].sort());
  });
});

import { isDeepStrictEqual } from "node:util";
import { realFs } from "./real-fs";

interface ArchiveEntry {
  files?: Record<string, ArchiveEntry>;
  size?: number;
  offset?: string;
  integrity?: unknown;
}

/** The parts of an `app.asar` that run outside the window: everything except `dist/` and the version number. */
async function mainCode(archivePath: string): Promise<unknown> {
  const file = await realFs.promises.open(archivePath, "r");
  try {
    const read = async (length: number, position: number) => {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, position);
      if (bytesRead !== length) throw new Error("程式檔不完整。");
      return buffer;
    };
    // Layout: 4, header size, padded size, text length (32-bit each), the header as JSON, then the files.
    const sizes = await read(16, 0);
    const headerSize = sizes.readUInt32LE(4);
    const textLength = sizes.readUInt32LE(12);
    if (textLength > headerSize || headerSize > 64 * 1024 ** 2) throw new Error("程式檔格式無效。");
    const { files = {} } = JSON.parse((await read(textLength, 16)).toString("utf8")) as ArchiveEntry;
    const about = files["package.json"];
    if (!about?.size || about.offset === undefined) throw new Error("程式檔缺少 package.json。");
    const { version: _version, ...settings } = JSON.parse(
      (await read(about.size, 8 + headerSize + Number(about.offset))).toString("utf8"),
    ) as Record<string, unknown>;
    // Offsets shift when `dist/` changes; the size and the checksum of each file say whether it is the same.
    const contents = (entry: ArchiveEntry): unknown => {
      if (entry.files)
        return Object.fromEntries(Object.entries(entry.files).map(([name, item]) => [name, contents(item)]));
      if (!entry.integrity) throw new Error("程式檔缺少檢查碼。");
      const { offset: _offset, ...rest } = entry;
      return rest;
    };
    const { dist: _dist, "package.json": _about, ...others } = files;
    return { settings, files: contents({ files: others }) };
  } finally {
    await file.close();
  }
}

/** True when only the window's page differs, so the new page can be opened by the program that is running now. */
export async function onlyPageDiffers(runningArchive: string, newArchive: string): Promise<boolean> {
  const [running, next] = await Promise.all([mainCode(runningArchive), mainCode(newArchive)]);
  return isDeepStrictEqual(running, next);
}

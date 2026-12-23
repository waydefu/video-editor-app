import * as nodeFs from "node:fs";

/**
 * Inside Electron, `node:fs` treats `app.asar` as a folder. Code that copies, hashes or checks a whole installation
 * needs the file itself.
 */
export const realFs: typeof nodeFs = process.versions.electron
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports -- only exists inside Electron
    (require("original-fs") as typeof nodeFs)
  : nodeFs;

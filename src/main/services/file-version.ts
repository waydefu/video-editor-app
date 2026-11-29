import type { Stats } from "node:fs";

import type { RenderOutputFileVersion } from "../../shared/domain";

/** Stable file identity for detecting ordinary replacement and concurrent writes. */
export type FileVersion = RenderOutputFileVersion;

export function fileVersion(file: Stats): FileVersion {
  return {
    size: file.size,
    mtimeMs: file.mtimeMs,
    ctimeMs: file.ctimeMs,
    birthtimeMs: file.birthtimeMs,
    dev: file.dev,
    ino: file.ino,
  };
}

export function sameFileVersion(a: FileVersion, b: FileVersion): boolean {
  return (
    a.size === b.size &&
    a.mtimeMs === b.mtimeMs &&
    a.ctimeMs === b.ctimeMs &&
    a.birthtimeMs === b.birthtimeMs &&
    a.dev === b.dev &&
    a.ino === b.ino
  );
}

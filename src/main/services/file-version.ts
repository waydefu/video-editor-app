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

/** External manifests may contain malformed optional metadata. Never compare unchecked objects. */
export function isFileVersion(value: unknown): value is FileVersion {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<FileVersion>;
  return [
    candidate.size,
    candidate.mtimeMs,
    candidate.ctimeMs,
    candidate.birthtimeMs,
    candidate.dev,
    candidate.ino,
  ].every((field) => typeof field === "number" && Number.isFinite(field));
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

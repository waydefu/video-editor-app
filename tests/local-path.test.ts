import { describe, expect, it } from "vitest";
import { isLocalAbsolutePath, isLocalAbsoluteWindowsPath } from "../src/shared/local-path";

describe("isLocalAbsoluteWindowsPath (Windows semantics on any host)", () => {
  it("accepts drive-letter absolute paths with either separator", () => {
    for (const value of ["C:\\media\\a.mp4", "d:/media/a.mp4", "Z:\\", "C:/"])
      expect(isLocalAbsoluteWindowsPath(value)).toBe(true);
  });

  it("rejects UNC, device, extended-length and drive-relative or rooted paths", () => {
    for (const value of [
      "\\\\host\\share\\x.mp4",
      "//host/share/x.mp4",
      "\\\\?\\C:\\x.mp4",
      "\\\\?\\UNC\\host\\share\\x.mp4",
      "\\\\.\\PhysicalDrive0",
      "//./pipe/x",
      "C:x.mp4",
      "\\x.mp4",
      "relative\\x.mp4",
      "",
      "C:\\bad\0name",
    ])
      expect(isLocalAbsoluteWindowsPath(value), JSON.stringify(value)).toBe(false);
  });

  it("rejects non-strings", () => {
    for (const value of [undefined, null, 5, {}, ["C:\\a"]]) expect(isLocalAbsoluteWindowsPath(value)).toBe(false);
  });
});

describe("isLocalAbsolutePath", () => {
  it("is the strict Windows rule on win32", () => {
    expect(isLocalAbsolutePath("C:\\a\\b.mp4", "win32")).toBe(true);
    expect(isLocalAbsolutePath("\\\\host\\share\\b.mp4", "win32")).toBe(false);
    expect(isLocalAbsolutePath("/home/user/b.mp4", "win32")).toBe(false);
  });

  it("accepts absolute POSIX paths and still rejects backslash UNC strings elsewhere", () => {
    expect(isLocalAbsolutePath("/home/user/b.mp4", "linux")).toBe(true);
    expect(isLocalAbsolutePath("\\\\host\\share\\b.mp4", "linux")).toBe(false);
    expect(isLocalAbsolutePath("relative/b.mp4", "darwin")).toBe(false);
    expect(isLocalAbsolutePath("", "linux")).toBe(false);
  });
});

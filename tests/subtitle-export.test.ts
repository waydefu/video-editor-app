import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { exportSrt, serializeSrt } from "../src/main/services/subtitle-export";
import { decodeSrtBuffer, importSrtFile, parseSrt } from "../src/main/services/subtitle-import";

const roots: string[] = [];
afterEach(async () => Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))));
describe("UTF-8 SRT export", () => {
  it("uses continuous numbering and standard millisecond timestamps", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "srt-測試-"));
    roots.push(root);
    const output = path.join(root, "繁中 字幕.srt");
    const cues = [
      { id: "a", startMs: 1234, endMs: 2567, text: "河內\n街景" },
      { id: "b", startMs: 3_600_000, endMs: 3_601_000, text: "第二段" },
    ];
    expect(serializeSrt(cues)).toContain("00:00:01,234 --> 00:00:02,567");
    expect(serializeSrt(cues)).toContain("01:00:00,000 --> 01:00:01,000");
    await writeFile(output, "old");
    await exportSrt(cues, output);
    const bytes = await readFile(output);
    expect(bytes.toString("utf8")).toContain("河內\r\n街景");
    expect(bytes[0]).not.toBe(0xff);
    expect((await readdir(root)).filter((name) => name.includes("partial") || name.includes("replaced"))).toEqual([]);
  });
  it("leaves no partial when cancelled", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "srt-cancel-"));
    roots.push(root);
    const controller = new AbortController();
    controller.abort();
    await expect(
      exportSrt([{ id: "a", startMs: 0, endMs: 1000, text: "字幕" }], path.join(root, "cancel.srt"), controller.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(await readdir(root)).toEqual([]);
  });
  it("wraps exported cues with the language default or per-cue override", () => {
    const chinese = serializeSrt([{ id: "zh", startMs: 0, endMs: 1_000, text: "一二三四五六七八九十十一十二十三" }]);
    expect(chinese).toContain("一二三四五六七八九十十一\r\n十二十三");
    const manual = serializeSrt([{ id: "en", startMs: 0, endMs: 1_000, text: "ABCDEFGHIJ", lineWidthChars: 6 }]);
    expect(manual).toContain("ABCDEF\r\nGHIJ");
  });
  it("keeps standard SRT text and timing unchanged when a cue has canvas position metadata", () => {
    const plain = serializeSrt([{ id: "positioned", startMs: 250, endMs: 1_250, text: "位置不寫入 SRT" }]);
    const positioned = serializeSrt([
      {
        id: "positioned",
        startMs: 250,
        endMs: 1_250,
        text: "位置不寫入 SRT",
        position: { xPercent: 25, yPercent: 70 },
      },
    ]);
    expect(positioned).toBe(plain);
  });
  it("imports UTF-8 BOM, multiline text and dot/comma milliseconds as editable cues", async () => {
    let id = 0;
    const cues = parseSrt(
      "\uFEFF1\r\n00:00:01,250 --> 00:00:03,500\r\n森林養護\r\n減少土壤流失\r\n\r\n2\r\n00:00:04.000 --> 00:00:06.125\r\n第二段",
      () => `import-${++id}`,
    );
    expect(cues).toEqual([
      expect.objectContaining({
        id: "import-1",
        startMs: 1250,
        endMs: 3500,
        text: "森林養護\n減少土壤流失",
        timelineScope: "MAIN",
        origin: "IMPORTED_SRT",
        reviewStatus: "CONFIRMED",
      }),
      expect.objectContaining({
        id: "import-2",
        startMs: 4000,
        endMs: 6125,
        text: "第二段",
        timelineScope: "MAIN",
        origin: "IMPORTED_SRT",
        reviewStatus: "CONFIRMED",
      }),
    ]);
  });
  it("reads an SRT through a Unicode path without modifying the source", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "srt-import-繁中-"));
    roots.push(root);
    const input = path.join(root, "河內 字幕.srt");
    const original = "1\n00:00:00,000 --> 00:00:02,000\n河內街景\n";
    await writeFile(input, original, "utf8");
    const result = await importSrtFile(input);
    expect(result.fileName).toBe("河內 字幕.srt");
    expect(result.cues[0]).toMatchObject({ startMs: 0, endMs: 2000, text: "河內街景", origin: "IMPORTED_SRT" });
    expect(await readFile(input, "utf8")).toBe(original);
  });
  it("rejects malformed or overlapping SRT without returning partial cues", () => {
    expect(() => parseSrt("1\nnot-a-time\n字幕")).toThrow(/缺少時間範圍/);
    expect(() => parseSrt("1\n00:00:00,000 --> 00:00:02,000\n一\n\n2\n00:00:01,000 --> 00:00:03,000\n二")).toThrow(
      /不可重疊/,
    );
  });
});

it("rejects mixing separate Intro and Main time origins into one SRT before changing existing files", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "srt-mixed-scopes-"));
  roots.push(root);
  const output = path.join(root, "existing.srt");
  await writeFile(output, "keep me");
  const cues = [
    { id: "intro", startMs: 0, endMs: 1000, text: "intro", timelineScope: "INTRO" as const },
    { id: "main", startMs: 0, endMs: 1000, text: "main", timelineScope: "MAIN" as const },
  ];
  await expect(exportSrt(cues, output)).rejects.toThrow(/分別匯出/);
  expect(await readFile(output, "utf8")).toBe("keep me");
  expect(await readdir(root)).toEqual(["existing.srt"]);
});

it("performs final approval validation before replacing the SRT", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "srt-approval-"));
  roots.push(root);
  const output = path.join(root, "existing.srt");
  await writeFile(output, "old");
  await expect(
    exportSrt([{ id: "a", startMs: 0, endMs: 1000, text: "new" }], output, undefined, () => {
      throw new Error("review stale");
    }),
  ).rejects.toThrow("review stale");
  expect(await readFile(output, "utf8")).toBe("old");
  expect(await readdir(root)).toEqual(["existing.srt"]);
});

describe("SRT encoding detection and timing-driven parsing", () => {
  const body = "1\n00:00:01,000 --> 00:00:02,000\n中文字幕\n";
  it("decodes UTF-8, UTF-8 BOM, UTF-16LE/BE BOM and Big5", () => {
    expect(decodeSrtBuffer(Buffer.from(body, "utf8"))).toEqual({ text: body, encoding: "utf-8" });
    expect(decodeSrtBuffer(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(body, "utf8")]))).toEqual({
      text: body,
      encoding: "utf-8-bom",
    });
    expect(decodeSrtBuffer(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(body, "utf16le")]))).toEqual({
      text: body,
      encoding: "utf-16le",
    });
    const be = Buffer.from(body, "utf16le");
    be.swap16();
    expect(decodeSrtBuffer(Buffer.concat([Buffer.from([0xfe, 0xff]), be]))).toEqual({
      text: body,
      encoding: "utf-16be",
    });
    // Big5 bytes for 中文字幕: a4 a4 a4 e5 a6 72 b9 f5
    const big5 = Buffer.concat([
      Buffer.from("1\n00:00:01,000 --> 00:00:02,000\n", "ascii"),
      Buffer.from([0xa4, 0xa4, 0xa4, 0xe5, 0xa6, 0x72, 0xb9, 0xf5]),
      Buffer.from("\n", "ascii"),
    ]);
    expect(decodeSrtBuffer(big5)).toEqual({ text: body, encoding: "big5" });
  });
  it("importSrtFile reads a Big5 file and records the encoding", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "srt-big5-"));
    roots.push(root);
    const input = path.join(root, "big5.srt");
    await writeFile(
      input,
      Buffer.concat([
        Buffer.from("1\n00:00:01,000 --> 00:00:02,000\n", "ascii"),
        Buffer.from([0xa4, 0xa4, 0xa4, 0xe5]),
      ]),
    );
    const result = await importSrtFile(input);
    expect(result.encoding).toBe("big5");
    expect(result.cues[0].text).toBe("中文");
  });
  it("tolerates blank lines inside cue text, missing indexes and trailing numbered blocks", () => {
    const cues = parseSrt(
      "1\n00:00:01,000 --> 00:00:02,000\n第一行\n\n第二行\n\n00:00:03,000 --> 00:00:04,000\n沒有編號\n\n3\n",
    );
    expect(cues.map((cue) => cue.text)).toEqual(["第一行\n\n第二行", "沒有編號"]);
    expect(cues[1]).toMatchObject({ startMs: 3000, endMs: 4000 });
  });
  it("treats short fractions as fractions of a second (',5' is 500 ms) and keeps tags verbatim", () => {
    const cues = parseSrt("1\n00:00:01,5 --> 00:00:02,25\n<i>斜體</i>");
    expect(cues[0]).toMatchObject({ startMs: 1500, endMs: 2250, text: "<i>斜體</i>" });
  });
  it("still rejects a file without any timing line", () => {
    expect(() => parseSrt("1\nhello\n\n2\nworld")).toThrow(/缺少時間範圍/);
  });
});

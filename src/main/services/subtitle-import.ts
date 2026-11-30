import { randomUUID } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { SubtitleCue, SubtitleImportResult } from "../../shared/domain";
import { validateSubtitleCues } from "../../shared/editing-rules";

const MAX_SRT_BYTES = 10 * 1024 * 1024;
const MAX_SRT_CUES = 10_000;

function parseTimestamp(value: string): number {
  const match = value.trim().match(/^(\d{1,3}):([0-5]\d):([0-5]\d)[,.](\d{1,3})$/);
  if (!match) throw new Error(`SRT 時間格式無效：${value.trim()}`);
  const milliseconds = Number(match[4].padEnd(3, "0"));
  return Number(match[1]) * 3_600_000 + Number(match[2]) * 60_000 + Number(match[3]) * 1000 + milliseconds;
}

const TIMING_LINE = /^\s*(\d{1,3}:[0-5]\d:[0-5]\d[,.]\d{1,3})\s*-->\s*(\d{1,3}:[0-5]\d:[0-5]\d[,.]\d{1,3})(?:\s.*)?$/;
const INDEX_LINE = /^\s*\d+\s*$/;

/**
 * Parses SRT text. Parsing is driven by timing lines: a cue is an optional
 * numeric index line, a `HH:MM:SS,mmm --> HH:MM:SS,mmm` line, then text that
 * runs until the next index+timing pair (blank lines inside the text are kept).
 * Fractions of 1-3 digits are right-padded, so `,5` means 500 ms.
 * Formatting tags such as `<i>` or `{\an8}` are preserved verbatim.
 */
export function parseSrt(contents: string, idFactory: () => string = randomUUID): SubtitleCue[] {
  const normalized = contents
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .trim();
  if (!normalized) throw new Error("SRT 檔案沒有字幕內容。");
  const lines = normalized.split("\n");
  const timingIndexes: number[] = [];
  lines.forEach((line, index) => {
    if (TIMING_LINE.test(line)) timingIndexes.push(index);
    else if (line.includes("-->")) throw new Error(`SRT 第 ${timingIndexes.length + 1} 段時間範圍無效。`);
  });
  if (!timingIndexes.length) throw new Error("SRT 第 1 段缺少時間範圍。");
  if (timingIndexes.length > MAX_SRT_CUES) throw new Error(`SRT 最多支援 ${MAX_SRT_CUES} 筆字幕。`);
  const hasIndexBefore = (timingIndex: number, floor: number) =>
    timingIndex - 1 > floor && INDEX_LINE.test(lines[timingIndex - 1]);
  if (
    lines.slice(0, hasIndexBefore(timingIndexes[0], -1) ? timingIndexes[0] - 1 : timingIndexes[0]).some((l) => l.trim())
  )
    throw new Error("SRT 第 1 段缺少時間範圍。");
  const cues = timingIndexes.map((timingIndex, index): SubtitleCue => {
    const match = TIMING_LINE.exec(lines[timingIndex]) as RegExpExecArray;
    const next = timingIndexes[index + 1];
    const textEnd = next === undefined ? lines.length : hasIndexBefore(next, timingIndex) ? next - 1 : next;
    const textLines = lines.slice(timingIndex + 1, textEnd);
    // A trailing numbered block (index without timing) after a blank line is not text.
    if (next === undefined) {
      while (textLines.length && !textLines[textLines.length - 1].trim()) textLines.pop();
      if (
        textLines.length > 1 &&
        INDEX_LINE.test(textLines[textLines.length - 1]) &&
        !textLines[textLines.length - 2].trim()
      )
        textLines.pop();
    }
    const text = textLines.join("\n").trim();
    if (!text) throw new Error(`SRT 第 ${index + 1} 段字幕文字不可空白。`);
    return {
      id: idFactory(),
      startMs: parseTimestamp(match[1]),
      endMs: parseTimestamp(match[2]),
      text,
      origin: "IMPORTED_SRT",
      reviewStatus: "CONFIRMED",
    };
  });
  return validateSubtitleCues(cues);
}

export type SrtEncoding = "utf-8" | "utf-8-bom" | "utf-16le" | "utf-16be" | "big5" | "gbk";

/** Decodes SRT bytes: BOM-marked UTF-8/UTF-16, then strict UTF-8, then Big5, then GBK. */
export function decodeSrtBuffer(buffer: Buffer): { text: string; encoding: SrtEncoding } {
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf)
    return { text: buffer.subarray(3).toString("utf8"), encoding: "utf-8-bom" };
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe)
    return { text: buffer.subarray(2).toString("utf16le"), encoding: "utf-16le" };
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const body = Buffer.from(buffer.subarray(2));
    if (body.length % 2) throw new Error("SRT 檔案編碼損毀，請另存為 UTF-8 後再匯入。");
    body.swap16();
    return { text: body.toString("utf16le"), encoding: "utf-16be" };
  }
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(buffer), encoding: "utf-8" };
  } catch {
    // fall through to legacy Chinese code pages
  }
  for (const encoding of ["big5", "gbk"] as const) {
    try {
      return { text: new TextDecoder(encoding, { fatal: true }).decode(buffer), encoding };
    } catch {
      // try next
    }
  }
  throw new Error("無法判斷 SRT 檔案編碼，請用記事本另存為 UTF-8 後再匯入。");
}

export async function importSrtFile(filePath: string): Promise<SubtitleImportResult> {
  if (path.extname(filePath).toLowerCase() !== ".srt") throw new Error("請選擇 .srt 字幕檔。");
  const file = await stat(filePath);
  if (!file.isFile()) throw new Error("選取的 SRT 路徑不是檔案。");
  if (file.size > MAX_SRT_BYTES) throw new Error("SRT 檔案超過 10 MB，請先確認檔案內容。");
  const { text, encoding } = decodeSrtBuffer(await readFile(filePath));
  return { filePath, fileName: path.basename(filePath), cues: parseSrt(text), encoding };
}

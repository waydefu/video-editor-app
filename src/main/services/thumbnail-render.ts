import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { SourceAsset, ThumbnailCandidate } from "../../shared/domain";
import { finalizePartialOutput } from "./atomic-output";
import { asBackgroundChild, registerChild } from "./child-registry";
import { assertOutputPathNotProtected, type ProtectedPathEntry } from "./protected-output-path";

export interface ThumbnailRenderOptions {
  /** Other project-referenced files (all sources, BGM) that the output must never touch. */
  protectedPaths?: readonly ProtectedPathEntry[];
  /** Protect sources newly referenced while the thumbnail was rendering. */
  getProtectedPaths?: () => readonly ProtectedPathEntry[];
  signal?: AbortSignal;
  /** The file FFmpeg reads for the source (`SourceService.readablePath`); a photo may need a decoded copy. */
  readablePath?: string;
}

function escapeFilterPath(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/:/g, "\\:").replace(/'/g, "\\'");
}
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
function fontPath(): string {
  return path.join(process.env.WINDIR || "C:\\Windows", "Fonts", "msjh.ttc");
}

export async function renderThumbnail(
  asset: SourceAsset,
  candidate: ThumbnailCandidate,
  outputPath: string,
  format: "jpg" | "png",
  ffmpegExecutable = process.env.FFMPEG_PATH || "ffmpeg",
  options: ThumbnailRenderOptions = {},
): Promise<{ sizeBytes: number; width: 1280; height: 720 }> {
  if (!asset.sourcePath || !path.isAbsolute(asset.sourcePath)) throw new Error("縮圖來源路徑無效。");
  if (!path.isAbsolute(outputPath) || (format !== "jpg" && format !== "png"))
    throw new Error("縮圖輸出位置或格式無效。");
  if (options.signal?.aborted) throw new DOMException("縮圖產出已取消。", "AbortError");
  const style = candidate.style;
  if (
    !style ||
    typeof style.text !== "string" ||
    ![
      style.overlayOpacityPercent,
      style.fontSizePx,
      style.outlineWidthPx,
      style.textXPercent,
      style.textYPercent,
    ].every(Number.isFinite)
  )
    throw new Error("縮圖樣式數值無效。");
  if (asset.kind === "VIDEO" && (!Number.isFinite(candidate.sourceTimeMs) || candidate.sourceTimeMs < 0))
    throw new Error("縮圖來源時間無效。");
  // Keep the existing 80 UTF-16 unit limit, without cutting any grapheme.
  let literalText = "";
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(style.text)) {
    if (literalText.length + segment.length > 80) break;
    literalText += segment;
  }
  const extension = path.extname(outputPath).toLowerCase();
  if ((format === "jpg" && extension !== ".jpg" && extension !== ".jpeg") || (format === "png" && extension !== ".png"))
    throw new Error("縮圖輸出副檔名與格式不一致。");
  const protectedPaths: ProtectedPathEntry[] = [
    { label: "縮圖來源素材", path: asset.sourcePath },
    ...(options.protectedPaths ?? []),
  ];
  await assertOutputPathNotProtected(outputPath, protectedPaths, { failClosed: true });
  await mkdir(path.dirname(outputPath), { recursive: true });
  // Per-job random names: a job only ever removes the files it created itself.
  const partial = `${outputPath}.${process.pid}.${randomUUID()}.partial${extension}`;
  const textPath = `${partial}.txt`;
  try {
    await writeFile(textPath, literalText, "utf8");
    const scalePad = "scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2:black";
    const overlay =
      candidate.style.overlayOpacityPercent > 0
        ? `,drawbox=x=0:y=0:w=iw:h=ih:color=black@${Math.max(0, Math.min(100, candidate.style.overlayOpacityPercent)) / 100}:t=fill`
        : "";
    const textColor = HEX_COLOR.test(candidate.style.textColor) ? candidate.style.textColor : "#FFFFFF";
    const text = literalText.trim()
      ? `,drawtext=fontfile='${escapeFilterPath(fontPath())}':textfile='${escapeFilterPath(textPath)}':expansion=none:fontcolor=${textColor}:fontsize=${Math.max(18, Math.min(180, Math.round(candidate.style.fontSizePx)))}:borderw=${Math.max(0, Math.min(12, Math.round(candidate.style.outlineWidthPx)))}:bordercolor=black:x=w*${Math.max(0, Math.min(100, candidate.style.textXPercent)) / 100}-text_w/2:y=h*${Math.max(0, Math.min(100, candidate.style.textYPercent)) / 100}-text_h/2`
      : "";
    const args = [
      "-y",
      ...(asset.kind === "VIDEO" ? ["-ss", String(Math.max(0, candidate.sourceTimeMs / 1000))] : []),
      "-i",
      options.readablePath ?? asset.sourcePath,
      "-frames:v",
      "1",
      "-vf",
      `${scalePad}${overlay}${text}`,
      "-an",
      ...(format === "jpg" ? ["-q:v", "2", "-f", "image2"] : ["-f", "image2"]),
      partial,
    ];
    await runThumbnailFfmpeg(ffmpegExecutable, args, options.signal);
    const file = await stat(partial);
    if (!file.isFile() || file.size < 128) throw new Error("縮圖檔案無效。");
    if (file.size > 2 * 1024 * 1024) throw new Error("縮圖超過 YouTube 2 MB 上限，請改用 JPG 或降低畫面複雜度後重試。");
    // Re-check identity right before commit: a protected file may have appeared or been linked since the start.
    await assertOutputPathNotProtected(outputPath, [...protectedPaths, ...(options.getProtectedPaths?.() ?? [])], {
      failClosed: true,
    });
    if (options.signal?.aborted) throw new DOMException("縮圖產出已取消。", "AbortError");
    await finalizePartialOutput(partial, outputPath);
    return { sizeBytes: file.size, width: 1280, height: 720 };
  } finally {
    // Only this job's uuid-named files. A successful finalize has already moved the partial away.
    await rm(partial, { force: true }).catch(() => undefined);
    await rm(textPath, { force: true }).catch(() => undefined);
  }
}

const THUMBNAIL_TIMEOUT_MS = 120_000;

function runThumbnailFfmpeg(executable: string, args: string[], signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("縮圖產出已取消。"));
      return;
    }
    const child = asBackgroundChild(() =>
      registerChild(
        spawn(executable, args, {
          shell: false,
          windowsHide: true,
          stdio: ["ignore", "ignore", "pipe"],
        }),
      ),
    );
    let stderr = "";
    // A stalled ffmpeg may ignore SIGTERM and has no other deadline; force-kill it.
    const onAbort = () => child.kill("SIGKILL");
    signal?.addEventListener("abort", onAbort, { once: true });
    let timedOut = false;
    const deadline = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, THUMBNAIL_TIMEOUT_MS);
    child.stderr?.on("data", (chunk) => {
      stderr = (stderr + String(chunk)).slice(-4_000);
    });
    child.once("error", (error) => {
      clearTimeout(deadline);
      signal?.removeEventListener("abort", onAbort);
      reject(error);
    });
    child.once("close", (code) => {
      clearTimeout(deadline);
      signal?.removeEventListener("abort", onAbort);
      if (signal?.aborted) reject(new Error("縮圖產出已取消。"));
      else if (timedOut) reject(new Error("縮圖產出逾時，已停止。"));
      else if (code === 0) resolve();
      else reject(new Error(`縮圖產出失敗：${stderr.trim().slice(-400)}`));
    });
  });
}

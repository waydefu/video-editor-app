import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { SourceAsset } from "../../shared/domain";
import { finalizePartialOutput } from "./atomic-output";
import { asBackgroundChild } from "./child-registry";
import { heifAlpha } from "./heif-alpha";
import { fileVersion, sameFileVersion, type FileVersion } from "./file-version";
import { SHORT_JOB_TIMEOUT_MS } from "./job-timeout";
import { assertWithinRoot } from "./path-safety";
import { ProcessFailure, runProcess } from "./process-runner";

/** Raise when photos are measured differently: saved projects then measure their photos again. */
export const PHOTO_INFO_VERSION = 1;
/** Raise when the decoded copies look different: saved picture work that holds them is then made again. */
export const DECODED_COPY_VERSION = "photo-v1";
/** FFmpeg decodes a still again for every output frame, so a huge photo is read from a smaller copy. */
const MAX_DIRECT_PIXELS = 50_000_000;
/** The largest output is 3840 pixels wide. */
const MAX_COPY_SIDE = 4096;
/** Pixel formats that can carry transparency; without flattening, whatever colour hides below it would show. */
const ALPHA_FORMAT = /^(?:rgba|bgra|argb|abgr|ya|yuva|gbrap|pal8)/;
/** FFmpeg turns these into a black picture without reporting an error. */
const JPEG_IN_TIFF = new Set(["6", "7"]);

export interface ReadablePhoto {
  /** The original, or an upright copy of it when FFmpeg cannot loop and filter the original. */
  path: string;
  /** Size of the original as it is shown, so after its rotation. */
  width: number;
  height: number;
}

interface ProbedStream {
  index: number;
  id?: string;
  width?: number;
  height?: number;
  pix_fmt?: string;
  disposition?: { default?: number };
}

interface PhotoProbe {
  format?: { format_name?: string };
  streams?: ProbedStream[];
  stream_groups?: Array<{
    index: number;
    id?: string;
    type?: string;
    disposition?: { default?: number };
    components?: Array<{ width?: number; height?: number }>;
  }>;
  frames?: Array<{
    width?: number;
    height?: number;
    pix_fmt?: string;
    tags?: Record<string, string>;
    side_data_list?: Array<{ rotation?: number }>;
  }>;
}

/** Photos of saved projects that were measured before rotation and tiles were taken into account. */
export function hasOutdatedPhotoInfo(asset: SourceAsset): boolean {
  return asset.kind === "IMAGE" && asset.metadataState === "READY" && asset.photoInfoVersion !== PHOTO_INFO_VERSION;
}

async function isFile(filePath: string): Promise<boolean> {
  const file = await stat(filePath).catch(() => undefined);
  return Boolean(file?.isFile() && file.size > 0);
}

/** One caller giving up must not stop the work others are waiting for. */
function abortable<T>(job: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return job;
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new DOMException("工作已取消。", "AbortError"));
    if (signal.aborted) onAbort();
    signal.addEventListener("abort", onAbort, { once: true });
    job.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

interface WebpFrame {
  still: Buffer;
  /** The whole picture; the frame may be only a part of it. */
  width: number;
  height: number;
  x: number;
  y: number;
}

/** FFmpeg cannot read animated WebP; its first frame, wrapped as a still picture, it can. */
export function firstWebpFrame(file: Buffer): WebpFrame | undefined {
  if (file.toString("latin1", 0, 4) !== "RIFF" || file.toString("latin1", 8, 12) !== "WEBP") return undefined;
  let canvas = { width: 0, height: 0 };
  for (let offset = 12; offset + 8 <= file.length;) {
    const size = file.readUInt32LE(offset + 4);
    if (file.toString("latin1", offset, offset + 4) === "VP8X")
      canvas = { width: file.readUIntLE(offset + 12, 3) + 1, height: file.readUIntLE(offset + 15, 3) + 1 };
    if (file.toString("latin1", offset, offset + 4) === "ANMF") {
      // Position, size, duration and flags of the frame come first; then the chunks of an ordinary WebP.
      const frame = file.subarray(offset + 8, offset + 8 + size);
      const header = Buffer.alloc(30);
      header.write("RIFF", 0, "latin1");
      header.writeUInt32LE(22 + frame.length - 16, 4);
      header.write("WEBPVP8X", 8, "latin1");
      header.writeUInt32LE(10, 16);
      header[20] = frame.toString("latin1", 16, 20) === "ALPH" ? 0x10 : 0;
      frame.copy(header, 24, 6, 12);
      const still = Buffer.concat([header, frame.subarray(16)]);
      return { still, ...canvas, x: frame.readUIntLE(0, 3) * 2, y: frame.readUIntLE(3, 3) * 2 };
    }
    offset += 8 + size + (size % 2);
  }
  return undefined;
}

/**
 * The one place that decides which file FFmpeg reads for a photo. An ordinary JPG or PNG is used as it is. HEIC and
 * AVIF, transparent, animated and very large photos are decoded once into an upright JPEG in the App cache. The
 * original is only read, and the project keeps pointing at it.
 *
 * ponytail: copies are never pruned (about 2 to 5 MB each), like the other preview caches.
 */
export class PhotoDecoder {
  private readonly photos = new Map<string, Promise<ReadablePhoto>>();

  constructor(
    readonly cacheRoot: string,
    private readonly ffmpegExecutable = process.env.FFMPEG_PATH || "ffmpeg",
    private readonly ffprobeExecutable = process.env.FFPROBE_PATH || "ffprobe",
  ) {}

  async open(sourcePath: string, signal?: AbortSignal): Promise<ReadablePhoto> {
    const version = fileVersion(await stat(sourcePath));
    const key = createHash("sha256")
      .update(JSON.stringify([DECODED_COPY_VERSION, path.resolve(sourcePath).toLocaleLowerCase("en-US"), version]))
      .digest("hex");
    for (;;) {
      let job = this.photos.get(key);
      if (!job) {
        job = asBackgroundChild(() => this.read(sourcePath, version, key));
        this.photos.set(key, job);
        job.catch(() => this.photos.delete(key));
      }
      const photo = await abortable(job, signal);
      if (await isFile(photo.path)) return photo;
      // The cache was emptied since: decode again.
      if (this.photos.get(key) === job) this.photos.delete(key);
    }
  }

  private async read(sourcePath: string, version: FileVersion, key: string): Promise<ReadablePhoto> {
    try {
      const probe = await this.probe(sourcePath);
      const frame = probe.frames?.[0];
      if (JPEG_IN_TIFF.has(frame?.tags?.Compression?.trim() ?? ""))
        throw new Error("無法讀取這張 TIFF 照片（內部使用 JPEG 壓縮）。請用看圖軟體另存成 JPG 或 PNG 後再匯入。");
      const { width = 0, height = 0, pix_fmt: pixelFormat = "" } = frame ?? {};
      // Only these readers know `-loop`; the others would fail or never end. A JPG read as a pipe may hold a second
      // picture (the brightness map of HDR photos), which FFmpeg would show in turns.
      const canLoop = /^(?:image2|(?!jpeg_).*_pipe)$/.test(probe.format?.format_name ?? "");
      if (canLoop && width && height && width * height <= MAX_DIRECT_PIXELS && !ALPHA_FORMAT.test(pixelFormat)) {
        const quarterTurn = Math.abs(frame?.side_data_list?.find((item) => item.rotation)?.rotation ?? 0) === 90;
        return { path: sourcePath, width: quarterTurn ? height : width, height: quarterTurn ? width : height };
      }
      return await this.readCopy(sourcePath, version, key, probe);
    } catch (error) {
      if (!(error instanceof ProcessFailure)) throw error;
      if (/no space left/i.test(error.stderr))
        throw new Error("磁碟空間不足，無法建立照片的預覽檔。請清出空間後再試。", { cause: error });
      throw new Error(
        "無法讀取這張照片：檔案可能已損壞，或格式不受支援。請確認檔案能正常開啟，或用看圖軟體另存成 JPG 後再匯入。",
        { cause: error },
      );
    }
  }

  private async readCopy(
    sourcePath: string,
    version: FileVersion,
    key: string,
    probe: PhotoProbe,
  ): Promise<ReadablePhoto> {
    const streams = probe.streams ?? [];
    const grids = (probe.stream_groups ?? []).filter((group) => group.type === "Tile Grid");
    const isMain = (item: { disposition?: { default?: number } }) => item.disposition?.default === 1;
    // The main picture is a grid of tiles or a single stream; the rest are thumbnails, depth and brightness maps.
    const mainStream = streams.find(isMain);
    const grid = grids.find(isMain) ?? (mainStream ? undefined : grids[0]);
    const stream = mainStream ?? streams[0];
    const webpFrame = probe.format?.format_name?.startsWith("webp")
      ? firstWebpFrame(await readFile(sourcePath))
      : undefined;
    const main = webpFrame ?? grid?.components?.[0] ?? stream;

    const output = assertWithinRoot(this.cacheRoot, path.join(this.cacheRoot, `${key}.jpg`));
    if (!(await isFile(output))) {
      const mainLabel = grid ? `0:g:${grid.index}` : `0:${stream?.index ?? 0}`;
      const alpha = await this.alphaLabel(sourcePath, probe, grid?.id ?? stream?.id);
      await this.convert(
        sourcePath,
        version,
        output,
        // The two may differ by a pixel: FFmpeg cuts a photo with an odd size to an even one.
        alpha
          ? `[${mainLabel}]split[main][size];[${alpha}][size]scale=rw:rh[alpha];[main][alpha]alphamerge,`
          : `[${mainLabel}]`,
        webpFrame,
      );
    }
    const copy = (await this.probe(output)).streams?.[0];
    if (!copy?.width || !copy.height) {
      await rm(output, { force: true });
      throw new ProcessFailure("照片轉換後無法讀取。", null, "");
    }
    // The copy is upright but may be smaller; the original has the full size but may lie on its side.
    const { width, height } = main?.width && main.height ? (main as { width: number; height: number }) : copy;
    const turned = width! > height! !== copy.width > copy.height;
    return { path: output, width: turned ? height! : width!, height: turned ? width! : height! };
  }

  /** FFmpeg's name for the picture that holds the transparency of a HEIC or AVIF, unless the photo is already on black. */
  private async alphaLabel(sourcePath: string, probe: PhotoProbe, photoId?: string): Promise<string | undefined> {
    if (!photoId || !probe.format?.format_name?.startsWith("mov")) return undefined;
    const alpha = heifAlpha(await readFile(sourcePath), Number(photoId));
    if (!alpha || alpha.premultiplied) return undefined;
    const same = (item: { id?: string }) => Number(item.id) === alpha.id;
    const grid = probe.stream_groups?.find((group) => group.type === "Tile Grid" && same(group));
    if (grid) return `0:g:${grid.index}`;
    const stream = probe.streams?.find(same);
    return stream && `0:${stream.index}`;
  }

  private async convert(
    sourcePath: string,
    version: FileVersion,
    output: string,
    input: string,
    webpFrame: WebpFrame | undefined,
  ): Promise<void> {
    await mkdir(this.cacheRoot, { recursive: true });
    const partial = `${output}.${randomUUID()}.partial.jpg`;
    const still = `${partial}.webp`;
    try {
      if (webpFrame) await writeFile(still, webpFrame.still);
      const place = webpFrame
        ? `format=rgba,premultiply=inplace=1,format=rgb24,pad=${webpFrame.width}:${webpFrame.height}:${webpFrame.x}:${webpFrame.y}:black,`
        : "";
      await runProcess(
        this.ffmpegExecutable,
        [
          "-hide_banner",
          "-loglevel",
          "error",
          "-nostdin",
          // A missing tile must fail here instead of leaving a hole in the picture.
          "-max_error_rate",
          "0",
          "-i",
          webpFrame ? still : sourcePath,
          // Tiles are joined by FFmpeg's own complex graph, so -vf is not available. Transparency becomes black, like
          // the bars around a photo.
          "-filter_complex",
          // A JPG is always read with the BT.601 matrix, whatever the photo used.
          `${input}${place}scale=w='min(iw,${MAX_COPY_SIDE})':h='min(ih,${MAX_COPY_SIDE})':force_original_aspect_ratio=decrease,format=rgba,premultiply=inplace=1,scale=out_color_matrix=bt601:out_range=pc,format=yuvj444p[photo]`,
          "-map",
          "[photo]",
          "-frames:v",
          "1",
          "-map_metadata",
          "-1",
          "-q:v",
          "2",
          "-update",
          "1",
          "-y",
          partial,
        ],
        undefined,
        { timeoutMs: SHORT_JOB_TIMEOUT_MS },
      );
      if (!(await isFile(partial))) throw new ProcessFailure("照片沒有可讀取的畫面。", null, "");
      if (!sameFileVersion(version, fileVersion(await stat(sourcePath))))
        throw new Error("照片在讀取時已變更，請重新讀取。");
      await finalizePartialOutput(partial, output);
    } finally {
      await rm(partial, { force: true });
      await rm(still, { force: true });
    }
  }

  private async probe(filePath: string): Promise<PhotoProbe> {
    const { stdout } = await runProcess(
      this.ffprobeExecutable,
      [
        "-v",
        "error",
        "-print_format",
        "json",
        "-select_streams",
        "v",
        "-read_intervals",
        "%+#1",
        "-show_format",
        "-show_streams",
        "-show_stream_groups",
        "-show_frames",
        filePath,
      ],
      undefined,
      { timeoutMs: SHORT_JOB_TIMEOUT_MS },
    );
    return JSON.parse(stdout) as PhotoProbe;
  }
}

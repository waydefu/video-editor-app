import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ConcatRenderRequest, ProjectManifest, SourceAsset, ThumbnailCandidate } from "../src/shared/domain";
import { mainRenderSelections } from "../src/shared/editing-rules";
import {
  ConcatRenderService,
  pictureBaseRenderSignature,
  runFfmpegWithProgress,
} from "../src/main/services/concat-render";
import { MediaProbe } from "../src/main/services/media-probe";
import { MetadataIngest } from "../src/main/services/metadata-ingest";
import { PhotoDecoder } from "../src/main/services/photo-decoder";
import { PreviewCache } from "../src/main/services/preview-cache";
import { runProcess } from "../src/main/services/process-runner";
import { ProjectStore } from "../src/main/services/project-store";
import { SourceService } from "../src/main/services/source-service";
import { renderThumbnail } from "../src/main/services/thumbnail-render";
import { heifPhoto, type HeifOptions } from "./helpers/heif";
import { requiresFfmpeg7, requiresWindowsFonts } from "./helpers/platform";

/** Four coloured quarters: turned or cut pictures cannot look right. Read left to right, top to bottom. */
const UPRIGHT = "red green blue yellow";
/** Transparent around the middle: only black may show there, never the magenta hidden below. */
const FLATTENED = "black black black black";
const COLOURS: Record<string, [number, number, number]> = {
  red: [220, 30, 30],
  green: [30, 200, 30],
  blue: [30, 30, 220],
  yellow: [230, 220, 30],
  black: [0, 0, 0],
  magenta: [255, 0, 255],
  white: [255, 255, 255],
};
const GREY_LEVELS: Record<string, [number, number, number]> = {
  red: [87, 87, 87],
  green: [130, 130, 130],
  blue: [52, 52, 52],
  yellow: [201, 201, 201],
};
/** 48x32 JPGs with the four quarters, in the two kinds that FFmpeg can read but not write. */
const GREY_JPG =
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/wAALCAAgADABAREA/8QAFwABAQEBAAAAAAAAAAAAAAAAAAYIB//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AiAXQIUF0Di4NjAxyDYwP/9k=";
const CMYK_JPG =
  "/9j/7gAOQWRvYmUAZAAAAAAA/9sAQwANCQoLCggNCwoLDg4NDxMgFRMSEhMnHB4XIC4pMTAuKS0sMzpKPjM2RjcsLUBXQUZMTlJTUjI+WmFaUGBKUVJP/8AAFAgAIAAwBEMRAE0RAFkRAEsRAP/EABYAAQEBAAAAAAAAAAAAAAAAAAAHBv/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAOBEMATQBZAEsAAD8A3LBsGpwAAIUtAAAAuqLgAACFLQAAACLrqAAAva6oUAAAgiFLqAAAva6oUAAA/9k=";

interface Photo {
  name: string;
  width: number;
  height: number;
  picture?: string;
  grey?: boolean;
  /** Read through a decoded copy instead of the original. */
  copy: boolean;
}

const photos: Photo[] = [];
let root: string;
let folder: string;
let store: ProjectStore;
let sources: SourceService;
let previews: PreviewCache;
let project: ProjectManifest;
let before: string;

const ffmpeg = (...args: string[]) => runProcess("ffmpeg", ["-v", "error", "-y", ...args]);
const assetOf = (name: string): SourceAsset => project.sources.find((asset) => asset.fileName === name)!;

/** Names the colours at the middle of the four quarters of (a part of) a picture. */
async function quarters(file: string, grey = false, crop = "null", seconds = 0): Promise<string> {
  const raw = path.join(root, "sample.rgb");
  await ffmpeg(
    ...(seconds ? ["-ss", String(seconds)] : []),
    ...["-i", file, "-frames:v", "1", "-vf", `${crop},scale=40:40`, "-pix_fmt", "rgb24", "-f", "rawvideo", raw],
  );
  const pixels = await readFile(raw);
  const names = [
    [6, 6],
    [33, 6],
    [6, 33],
    [33, 33],
  ].map(([x, y]) => {
    const pixel = pixels.subarray((y * 40 + x) * 3, (y * 40 + x) * 3 + 3);
    const near = Object.entries(grey ? GREY_LEVELS : COLOURS).find(([, colour]) =>
      colour.every((value, channel) => Math.abs(value - pixel[channel]) < 32),
    );
    return near?.[0] ?? `rgb(${[...pixel].join(",")})`;
  });
  return names.join(" ");
}

const picture = (width: number, height: number) => {
  const quarter = (colour: string, x: string, y: string) => {
    const hex = Buffer.from(COLOURS[colour]).toString("hex");
    return `drawbox=x=${x}:y=${y}:w=iw/2:h=ih/2:t=fill:color=0x${hex}`;
  };
  const filters = [
    `color=c=black:s=${width}x${height},format=rgb24`,
    quarter("red", "0", "0"),
    quarter("green", "iw/2", "0"),
    quarter("blue", "0", "ih/2"),
    quarter("yellow", "iw/2", "ih/2"),
  ];
  return ["-f", "lavfi", "-i", filters.join(",")];
};

/** Adds the EXIF orientation a camera writes, as the first segment of a JPG. */
function withOrientation(jpg: Buffer, orientation: number): Buffer {
  const tiff = Buffer.from([
    0x4d,
    0x4d,
    0,
    0x2a,
    0,
    0,
    0,
    8,
    0,
    1,
    1,
    0x12,
    0,
    3,
    0,
    0,
    0,
    1,
    0,
    orientation,
    0,
    0,
    0,
    0,
    0,
    0,
  ]);
  const exif = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
  const length = exif.length + 2;
  return Buffer.concat([
    jpg.subarray(0, 2),
    Buffer.from([0xff, 0xe1, length >> 8, length & 255]),
    exif,
    jpg.subarray(2),
  ]);
}

async function createPhotos(): Promise<void> {
  const master = path.join(root, "master.png");
  const tall = path.join(root, "tall.png");
  const file = (name: string) => path.join(folder, name);
  const add = (name: string, width = 300, height = 200, copy = false, rest: Partial<Photo> = {}) =>
    photos.push({ name, width, height, copy, ...rest });
  await ffmpeg(...picture(300, 200), "-frames:v", "1", master);
  await ffmpeg(...picture(200, 300), "-frames:v", "1", tall);

  // Orientation as cameras store it: the pixels lie turned and a tag says how to show them.
  const stored: Record<number, string> = { 1: "null", 3: "hflip,vflip", 6: "transpose=cclock", 8: "transpose=clock" };
  for (const [orientation, filter] of Object.entries(stored)) {
    for (const [source, width, height, label] of [
      [master, 300, 200, "橫"],
      [tall, 200, 300, "直"],
    ] as const) {
      const name = `方向${orientation} ${label}.JPG`;
      await ffmpeg("-i", source, "-vf", filter, "-q:v", "2", "-update", "1", file(name));
      await writeFile(file(name), withOrientation(await readFile(file(name)), Number(orientation)));
      add(name, width, height);
    }
  }
  await writeFile(file("灰階.jpeg"), Buffer.from(GREY_JPG, "base64"));
  // FFmpeg recognises a JPG of less than 2 KB by its content, like one with another extension.
  add("灰階.jpeg", 48, 32, true, { grey: true });
  await writeFile(file("cmyk.jpg"), Buffer.from(CMYK_JPG, "base64"));
  add("cmyk.jpg", 48, 32, true);
  await ffmpeg("-i", master, "-update", "1", file("一般 50%.PNG"));
  add("一般 50%.PNG");
  await ffmpeg("-i", master, "-pix_fmt", "rgb48be", "-update", "1", file("16位元.png"));
  add("16位元.png");
  await ffmpeg("-i", master, "-pix_fmt", "rgb48le", "-update", "1", file("16位元.tiff"));
  add("16位元.tiff");
  await ffmpeg("-i", tall, "-update", "1", file("直式.tif"));
  add("直式.tif", 200, 300);
  await ffmpeg("-i", master, "-update", "1", file("點陣.bmp"));
  add("點陣.bmp");
  await ffmpeg("-i", master, "-c:v", "libwebp", "-quality", "90", file("有損.webp"));
  add("有損.webp");
  await ffmpeg("-i", master, "-c:v", "libwebp", "-lossless", "1", file("無損.webp"));
  add("無損.webp", 300, 200, true);
  await ffmpeg(
    ...["-loop", "1", "-framerate", "5", "-t", "1", "-i", master, "-vf", "rotate=PI*floor(min(n\\,1))"],
    ...["-c:v", "libwebp_anim", "-quality", "90", file("動畫.webp")],
  );
  add("動畫.webp", 300, 200, true);
  const transparent = [
    ...["-f", "lavfi", "-i", "color=c=magenta:s=300x200,format=rgba"],
    ...["-vf", "geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(between(X,100,200)*between(Y,70,130),255,0)'"],
    ...["-frames:v", "1", "-update", "1"],
  ];
  for (const name of ["透明.png", "透明.tif"]) {
    await ffmpeg(...transparent, file(name));
    add(name, 300, 200, true, { picture: FLATTENED });
  }
  for (const name of ["奇數.jpg", "奇數.png", "奇數.bmp"]) {
    await ffmpeg(...picture(1001, 667), "-frames:v", "1", "-q:v", "2", "-update", "1", file(name));
    add(name, 1001, 667);
  }
  await ffmpeg(...picture(12000, 9000), "-frames:v", "1", "-q:v", "2", "-update", "1", file("超大.jpg"));
  add("超大.jpg", 12000, 9000, true);

  const wide = path.join(root, "wide.png");
  await ffmpeg(...picture(1000, 600), "-frames:v", "1", wide);
  for (const [codec, extension] of [
    ["hevc", "HEIC"],
    ["av1", "avif"],
  ] as const) {
    const heif = (tile?: number, quarterTurns = 0) =>
      heifPhoto({ codec, picture: wide, width: 1000, height: 600, tile, quarterTurns, workDir: root });
    await writeFile(file(`拼接.${extension}`), await heif(512));
    add(`拼接.${extension}`, 1000, 600, true);
    await writeFile(file(`單張.${extension}`), await heif());
    add(`單張.${extension}`, 1000, 600, true);
    // Stored on its side: the red quarter ends up at the bottom left after one turn to the left.
    await writeFile(file(`拼接直式.${extension}`), await heif(512, 1));
    add(`拼接直式.${extension}`, 600, 1000, true, { picture: "green yellow red blue" });
    await writeFile(file(`單張直式.${extension}`), await heif(undefined, 1));
    add(`單張直式.${extension}`, 600, 1000, true, { picture: "green yellow red blue" });
  }
  await writeFile(file("另一種副檔名.heif"), await readFile(file("拼接.HEIC")));
  add("另一種副檔名.heif", 1000, 600, true);
  // Phones and chat apps often give files the wrong extension; the content decides.
  await writeFile(file("其實是HEIC.jpg"), await readFile(file("拼接.HEIC")));
  add("其實是HEIC.jpg", 1000, 600, true);
  await writeFile(file("其實是JPG.heic"), await readFile(file("方向6 直.JPG")));
  add("其實是JPG.heic", 200, 300, true);
  // HDR photos carry a second JPG with the brightness; only the first one is the photo.
  const small = path.join(root, "small.jpg");
  await ffmpeg("-f", "lavfi", "-i", "color=c=white:s=150x100", "-frames:v", "1", "-update", "1", small);
  const bright = await readFile(small);
  for (const [name, copy] of [
    ["HDR.jpg", false],
    ["HDR.heic", true],
  ] as const) {
    await writeFile(file(name), Buffer.concat([await readFile(file("方向1 橫.JPG")), bright]));
    add(name, 300, 200, copy);
  }
  // The first frame of an animation may cover only a part of the picture.
  await ffmpeg(
    ...["-f", "lavfi", "-i", "color=c=black:s=300x200:r=5:d=0.4,format=rgba"],
    ...["-vf", "geq=r='if(gte(X,150)*gte(Y,100),220,0)':g=0:b=0:a='if(gte(X,150)*gte(Y,100),255,0)'"],
    ...["-c:v", "libwebp_anim", "-lossless", "1", file("貼圖.webp")],
  );
  add("貼圖.webp", 300, 200, true, { picture: "black black black red" });

  const hidden = path.join(root, "hidden.png");
  const mask = path.join(root, "mask.png");
  await ffmpeg("-f", "lavfi", "-i", "color=c=magenta:s=1000x600", "-frames:v", "1", hidden);
  await ffmpeg(
    ...["-f", "lavfi", "-i", "color=c=black:s=1000x600,drawbox=x=400:y=200:w=200:h=200:t=fill:color=white"],
    ...["-frames:v", "1", mask],
  );
  const hevcAlpha = { picture: mask, type: "urn:mpeg:hevc:2015:auxid:1" };
  const avifAlpha = { picture: mask, type: "urn:mpeg:mpegB:cicp:systems:auxiliary:alpha" };
  const photo = { picture: hidden, width: 1000, height: 600, workDir: root };
  const all = "magenta magenta magenta magenta";
  for (const [name, options, picture] of [
    ["透明單張.heic", { codec: "hevc", more: [hevcAlpha] }, FLATTENED],
    ["透明拼接.heic", { codec: "hevc", tile: 512, more: [hevcAlpha] }, FLATTENED],
    ["透明單張.avif", { codec: "av1", more: [avifAlpha] }, FLATTENED],
    // FFmpeg cuts the odd photo to an even size, but not its transparency.
    ["透明奇數.heic", { codec: "hevc", width: 1001, height: 599, tile: 512, more: [hevcAlpha] }, FLATTENED],
    ["透明奇數.avif", { codec: "av1", width: 1001, height: 599, tile: 512, more: [avifAlpha] }, FLATTENED],
    // A depth map is stored the same way and must not cut anything away.
    ["景深.heic", { codec: "hevc", tile: 512, more: [{ picture: mask, type: "urn:mpeg:hevc:2015:auxid:2" }] }, all],
    // The transparency belongs to another photo in the same file.
    ["兩張.heic", { codec: "hevc", more: [{ picture: wide }, { ...hevcAlpha, of: 1 }] }, all],
    // These colours were already multiplied by the transparency.
    ["已相乘.avif", { codec: "av1", more: [{ ...avifAlpha, premultiplied: true }] }, all],
  ] as Array<[string, Partial<HeifOptions> & Pick<HeifOptions, "codec">, string]>) {
    const merged = { ...photo, ...options };
    await writeFile(file(name), await heifPhoto(merged));
    add(name, merged.width, merged.height, true, { picture });
  }
}

const listing = async (directory: string) =>
  JSON.stringify(
    await Promise.all(
      (await readdir(directory)).sort().map(async (name) => {
        const file = await stat(path.join(directory, name));
        return [name, file.size, file.mtimeMs];
      }),
    ),
  );

async function newProject(name: string, files: string[]) {
  const target = new ProjectStore(path.join(root, name));
  await target.initialize();
  const service = new SourceService(target, new MediaProbe());
  const result = await service.importSelected(files);
  expect(result.errors).toEqual([]);
  return { store: target, sources: service };
}

vi.setConfig({ testTimeout: 30_000 });

describe.runIf(requiresFfmpeg7)("every supported kind of photo", () => {
  beforeAll(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "photo-formats-"));
    folder = path.join(root, "我的 照片");
    await mkdir(folder);
    await createPhotos();
    before = await listing(folder);
    ({ store, sources } = await newProject("project", [folder]));
    for (const asset of store.getProject().sources) await sources.ensureMetadata(asset.id);
    project = store.getProject();
    previews = new PreviewCache(path.join(root, "previews"), store, sources);
    await previews.initialize();
  }, 240_000);

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("knows the size of each photo as it is shown", () => {
    const measured = project.sources.map((asset) => ({
      name: asset.fileName,
      state: asset.metadataError ?? asset.metadataState,
      ...asset.mediaInfo,
    }));
    expect(measured).toHaveLength(photos.length);
    for (const { name, width, height } of photos)
      expect(measured.find((item) => item.name === name)).toMatchObject({
        state: "READY",
        width,
        height,
        displayWidth: width,
        displayHeight: height,
        rotationDegrees: 0,
        isPortrait: height > width,
      });
  });

  it("uses ordinary photos directly and decodes the others once", async () => {
    const copies: string[] = [];
    for (const { name, copy } of photos) {
      const asset = assetOf(name);
      const readable = await sources.readablePath(asset);
      expect([name, readable !== asset.sourcePath]).toEqual([name, copy]);
      if (copy) copies.push(path.basename(readable));
    }
    expect((await readdir(store.getPhotoCacheRoot())).sort()).toEqual(copies.sort());
  });

  it("shows each photo upright in thumbnails, large previews and intro previews", async () => {
    for (const { name, grey, picture: expected = UPRIGHT } of photos) {
      const asset = assetOf(name);
      const thumbnail = await previews.ensureWithPath(asset.id, "THUMBNAIL");
      const large = await previews.ensureWithPath(asset.id, "IMAGE_PREVIEW");
      const intro = await previews.ensureIntroThumbnail(asset.id, 0, 3_000);
      const introPath = await previews.resolveIntroThumbnailExisting(
        asset.id,
        new URL(intro.url).pathname.split("/").pop()!,
      );
      for (const file of [thumbnail.cachePath, large.cachePath, introPath]) {
        expect([name, await quarters(file, grey)]).toEqual([name, expected]);
        const { width, height } = await new MediaProbe().probe(file);
        expect([name, height! > width!]).toEqual([name, asset.mediaInfo!.isPortrait]);
      }
    }
  }, 180_000);

  it.runIf(requiresWindowsFonts)("puts HEIC and transparent photos in the publish thumbnail", async () => {
    const style = {
      ...{ text: ".", textXPercent: 50, textYPercent: 50, fontSizePx: 40 },
      ...{ textColor: "#FFFFFF", outlineWidthPx: 1, overlayOpacityPercent: 0 },
    };
    for (const name of ["拼接.HEIC", "方向6 橫.JPG"]) {
      const asset = assetOf(name);
      const output = path.join(root, `It's to publish-${asset.id}.jpg`);
      await renderThumbnail(asset, { sourceTimeMs: 0, style } as ThumbnailCandidate, output, "jpg", undefined, {
        readablePath: await sources.readablePath(asset),
      });
      expect(await quarters(output, false, "crop=1000:600")).toBe(UPRIGHT);
    }
  });

  it("renders every photo upright and complete, after the cache was emptied", async () => {
    for (const asset of project.sources) await store.setImageDuration(asset.id, 3_000);
    await rm(store.getPhotoCacheRoot(), { recursive: true });
    const clipSelections = mainRenderSelections(store.getProject());
    expect(clipSelections).toHaveLength(photos.length);
    const output = path.join(root, "photos.mp4");
    await new ConcatRenderService(store, sources).render(
      {
        outputToken: "photos",
        orderedAssetIds: clipSelections.map((clip) => clip.assetId),
        clipSelections,
        transitionSeconds: 0.3,
        resolution: "360P",
      },
      output,
    );
    for (const [index, clip] of clipSelections.entries()) {
      const asset = project.sources.find((item) => item.id === clip.assetId)!;
      const { grey, width, height, picture: expected = UPRIGHT } = photos.find((item) => item.name === asset.fileName)!;
      const scale = Math.min(640 / width, 360 / height);
      const crop = `crop=${Math.floor(width * scale)}:${Math.floor(height * scale)}`;
      const seen = await quarters(output, grey, crop, index * 2.7 + 1.5);
      expect([asset.fileName, seen]).toEqual([asset.fileName, expected]);
    }
    // The project still names the originals, and nothing was written next to them.
    expect(store.getProject().sources.map((asset) => path.dirname(asset.sourcePath))).toEqual(
      photos.map(() => path.dirname(project.sources[0].sourcePath)),
    );
    expect(await listing(folder)).toBe(before);
  }, 420_000);

  it("gives FFmpeg the copy of a HEIC", async () => {
    const { store: single, sources: service } = await newProject("single", [path.join(folder, "拼接.HEIC")]);
    const [asset] = single.getProject().sources;
    const seen: string[] = [];
    const request: ConcatRenderRequest = {
      outputToken: "single",
      orderedAssetIds: [asset.id],
      clipSelections: mainRenderSelections(single.getProject()),
      transitionSeconds: 0.3,
      resolution: "360P",
    };
    await new ConcatRenderService(single, service, undefined, async (executable, args, ...rest) => {
      seen.push(...args);
      return runFfmpegWithProgress(executable, args, ...rest);
    }).render(request, path.join(root, "single.mp4"));
    expect(seen).toContain(await service.readablePath(asset));
    expect(seen).not.toContain(asset.sourcePath);
    // Measuring the photos of an older project again must not make its unfinished renders useless.
    const measured = single.getProject();
    const older = { ...measured, sources: measured.sources.map(({ photoInfoVersion: _version, ...item }) => item) };
    expect(measured.sources[0].photoInfoVersion).toBeDefined();
    expect(pictureBaseRenderSignature(older, request)).toBe(pictureBaseRenderSignature(measured, request));
  }, 60_000);

  it("keeps the colours of photos stored with the BT.709 matrix", async () => {
    const sample = async (from: string) => {
      const raw = path.join(root, "matrix.rgb");
      await ffmpeg(
        "-i",
        from,
        "-frames:v",
        "1",
        "-vf",
        "scale=2:2:flags=area",
        "-pix_fmt",
        "rgb24",
        "-f",
        "rawvideo",
        raw,
      );
      return [...(await readFile(raw))];
    };
    const original = path.join(root, "wide.png");
    const expected = await sample(original);
    for (const codec of ["hevc", "av1"] as const) {
      const photo = path.join(root, `bt709-${codec}.heic`);
      const size = { width: 1000, height: 600, tile: 512 };
      await writeFile(photo, await heifPhoto({ codec, picture: original, ...size, matrix: "bt709", workDir: root }));
      const seen = await sample((await new PhotoDecoder(path.join(root, "matrix")).open(photo)).path);
      expect(Math.max(...seen.map((value, index) => Math.abs(value - expected[index])))).toBeLessThan(8);
    }
  }, 30_000);

  it("measures the photos of an older project again", async () => {
    const { store: old, sources: service } = await newProject(
      "old",
      ["拼接.HEIC", "方向6 直.JPG"].map((name) => path.join(folder, name)),
    );
    for (const asset of old.getProject().sources)
      await old.patchSourceTechnical(
        old.getProjectContext(),
        asset.id,
        { sourcePath: asset.sourcePath },
        {
          metadataState: "READY",
          mediaInfo: { width: 512, height: 512, displayWidth: 512, displayHeight: 512, rotationDegrees: 0 },
        },
      );
    const ingest = new MetadataIngest(old, service);
    ingest.start();
    await vi.waitFor(
      () =>
        expect(old.getProject().sources.map(({ mediaInfo }) => [mediaInfo?.width, mediaInfo?.height])).toEqual(
          old.getProject().sources.map(({ fileName }) => (fileName.endsWith("HEIC") ? [1000, 600] : [200, 300])),
        ),
      { timeout: 20_000 },
    );
    ingest.stop();
  }, 40_000);

  it("reports unreadable photos at import, in Chinese", async () => {
    const broken = path.join(root, "broken");
    await mkdir(broken);
    await writeFile(path.join(broken, "文字.jpg"), "這不是照片");
    await writeFile(path.join(broken, "空的.png"), "");
    for (const name of ["拼接.HEIC", "單張.avif", "16位元.png", "有損.webp"]) {
      const whole = await readFile(path.join(folder, name));
      await writeFile(path.join(broken, name), whole.subarray(0, Math.floor(whole.length * 0.6)));
    }
    // FFmpeg turns JPEG inside TIFF into a black picture without an error.
    const tiff = path.join(broken, "tiff-jpeg.tif");
    await ffmpeg(...picture(300, 200), "-frames:v", "1", "-compression_algo", "raw", "-update", "1", tiff);
    const bytes = await readFile(tiff);
    const entry = bytes.indexOf(Buffer.from([3, 1, 3, 0, 1, 0, 0, 0, 1, 0]));
    expect(entry).toBeGreaterThan(0);
    bytes.writeUInt16LE(7, entry + 8);
    await writeFile(tiff, bytes);

    const { store: bad, sources: service } = await newProject("bad", [broken]);
    for (const asset of bad.getProject().sources) {
      const { metadataState, metadataError } = await service.ensureMetadata(asset.id);
      expect([asset.fileName, metadataState]).toEqual([asset.fileName, "FAILED"]);
      expect(metadataError).toMatch(/^無法讀取這張.*照片/);
    }
  }, 60_000);

  it("shares one conversion between callers, survives one of them giving up and an emptied cache", async () => {
    const decoder = new PhotoDecoder(path.join(root, "shared"));
    const convert = vi.spyOn(decoder as unknown as { convert: () => Promise<void> }, "convert");
    const photo = path.join(folder, "拼接.HEIC");
    const abort = new AbortController();
    const waiting = [decoder.open(photo), decoder.open(photo, abort.signal), decoder.open(photo)];
    const aborted = expect(waiting[1]).rejects.toMatchObject({ name: "AbortError" });
    abort.abort();
    await aborted;
    const first = await waiting[0];
    expect(await waiting[2]).toEqual(first);
    expect(convert).toHaveBeenCalledTimes(1);
    await rm(first.path);
    expect((await stat((await decoder.open(photo)).path)).size).toBeGreaterThan(0);
    expect(convert).toHaveBeenCalledTimes(2);
  }, 30_000);
});

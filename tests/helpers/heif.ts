import { readFile } from "node:fs/promises";
import path from "node:path";
import { runProcess } from "../../src/main/services/process-runner";

/**
 * FFmpeg reads HEIC/AVIF photos but cannot write tiled ones, so this wraps pictures encoded by FFmpeg in the small
 * part of the HEIF container (ISO/IEC 23008-12) that phones use: one item per tile, joined by a `grid` item.
 */
const u16 = (...values: number[]) =>
  Buffer.concat(values.map((value) => Buffer.from([(value >> 8) & 255, value & 255])));
const u32 = (...values: number[]) =>
  Buffer.concat(
    values.map((value) => {
      const bytes = Buffer.alloc(4);
      bytes.writeUInt32BE(value);
      return bytes;
    }),
  );
const box = (type: string, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([u32(body.length + 8), Buffer.from(type, "latin1"), body]);
};
const fullBox = (type: string, version: number, ...parts: Buffer[]) =>
  box(type, Buffer.from([version, 0, 0, 0]), ...parts);

/** The first box of this type found by its name; enough for the one-frame MP4 files FFmpeg writes here. */
function findBox(file: Buffer, type: string): Buffer {
  const at = file.lastIndexOf(Buffer.from(type, "latin1"));
  return file.subarray(at - 4, at - 4 + file.readUInt32BE(at - 4));
}

export interface HeifOptions {
  codec: "hevc" | "av1";
  /** Picture that FFmpeg cuts into tiles; its size is the stored size, before `quarterTurns`. */
  picture: string;
  width: number;
  height: number;
  /** Without a tile size the photo is one single picture. */
  tile?: number;
  /** Counter-clockwise quarter turns a viewer must apply (`irot`). */
  quarterTurns?: number;
  /** More pictures of the same size. With a type (`auxC`) they belong to another one: `of` counts from the photo, 0. */
  more?: Array<{ picture: string; type?: string; of?: number; premultiplied?: true }>;
  /** Colour matrix of the stored picture. */
  matrix?: "bt709";
  workDir: string;
}

export async function heifPhoto(options: HeifOptions): Promise<Buffer> {
  const { codec, width, height, tile } = options;
  const hevc = codec === "hevc";
  const tileWidth = tile ?? width;
  const tileHeight = tile ?? height;
  const columns = Math.ceil(width / tileWidth);
  const rows = Math.ceil(height / tileHeight);
  const perPicture = columns * rows;
  const pictures: NonNullable<HeifOptions["more"]> = [{ picture: options.picture }, ...(options.more ?? [])];
  const samples: Buffer[] = [];
  const configs: Buffer[] = [];
  for (let index = 0; index < perPicture * pictures.length; index += 1) {
    const encoded = path.join(options.workDir, `heif-tile-${codec}-${index}.mp4`);
    const place = index % perPicture;
    const { picture, type } = pictures[Math.floor(index / perPicture)];
    const x = (place % columns) * tileWidth;
    const y = Math.floor(place / columns) * tileHeight;
    await runProcess("ffmpeg", [
      ...["-v", "error", "-y", "-i", picture, "-frames:v", "1"],
      ...[
        "-vf",
        `pad=${columns * tileWidth}:${rows * tileHeight}:0:0,crop=${tileWidth}:${tileHeight}:${x}:${y}` +
          (options.matrix ? `,scale=out_color_matrix=${options.matrix}:out_range=tv` : ""),
      ],
      ...(options.matrix ? ["-colorspace", options.matrix, "-color_range", "tv"] : []),
      ...["-pix_fmt", type ? "gray" : "yuv420p"],
      ...(hevc
        ? ["-c:v", "libx265", "-x265-params", "log-level=error", "-crf", "10", "-tag:v", "hvc1"]
        : ["-c:v", "libaom-av1", "-cpu-used", "8", "-crf", "10"]),
      encoded,
    ]);
    const file = await readFile(encoded);
    if (!place) configs.push(Buffer.from(findBox(file, hevc ? "hvcC" : "av1C")));
    samples.push(Buffer.from(findBox(file, "mdat").subarray(8)));
  }
  const isGrid = Boolean(tile);
  const tileIds = samples.map((_sample, index) => index + 1);
  // One item per picture: its grid, or the picture itself. The first is the photo.
  const pictureIds = pictures.map((_picture, index) => (isGrid ? samples.length : 0) + index + 1);
  const [mainId] = pictureIds;
  const kinds = pictures.map(({ type }) => type ?? "");
  const itemType = hevc ? "hvc1" : "av01";
  const item = (id: number, type: string) =>
    fullBox("infe", 2, u16(id, 0), Buffer.from(type, "latin1"), Buffer.from([0]));
  const items = [
    ...tileIds.map((id) => item(id, itemType)),
    ...(isGrid ? pictureIds.map((id) => item(id, "grid")) : []),
  ];
  // Properties: 1 tile size, 2 whole size, 3 rotation, then per picture its decoder config and what it is.
  const properties = box(
    "ipco",
    fullBox("ispe", 0, u32(tileWidth, tileHeight)),
    fullBox("ispe", 0, u32(width, height)),
    box("irot", Buffer.from([options.quarterTurns ?? 0])),
    ...configs.flatMap((config, index) => [config, fullBox("auxC", 0, Buffer.from(`${kinds[index]}\0`, "latin1"))]),
  );
  const uses = (id: number, ...indexes: number[]) =>
    Buffer.concat([u16(id), Buffer.from([indexes.length, ...indexes])]);
  const associations = [
    ...(isGrid ? tileIds.map((id, index) => uses(id, 0x84 + 2 * Math.floor(index / perPicture), 1)) : []),
    ...pictureIds.map((id, index) =>
      uses(id, ...(isGrid ? [2] : [0x84 + 2 * index, 1]), 0x83, ...(kinds[index] ? [5 + 2 * index] : [])),
    ),
  ];
  const grid = Buffer.concat([Buffer.from([0, 0, rows - 1, columns - 1]), u16(width, height)]);
  const references = [
    ...(isGrid
      ? pictureIds.map((id, index) =>
          box("dimg", u16(id, perPicture, ...tileIds.slice(index * perPicture, (index + 1) * perPicture))),
        )
      : []),
    ...pictures.flatMap(({ type, of = 0, premultiplied }, index) => [
      ...(type ? [box("auxl", u16(pictureIds[index], 1, pictureIds[of]))] : []),
      ...(premultiplied ? [box("prem", u16(pictureIds[of], 1, pictureIds[index]))] : []),
    ]),
  ];
  const meta = (dataStart: number) => {
    let offset = dataStart;
    const locations = samples.map((sample, index) => {
      const location = Buffer.concat([u16(index + 1, 0, 0, 1), u32(offset, sample.length)]);
      offset += sample.length;
      return location;
    });
    if (isGrid) locations.push(...pictureIds.map((id) => Buffer.concat([u16(id, 1, 0, 1), u32(0, grid.length)])));
    return fullBox(
      "meta",
      0,
      fullBox("hdlr", 0, u32(0), Buffer.from("pict", "latin1"), u32(0, 0, 0), Buffer.from([0])),
      fullBox("pitm", 0, u16(mainId)),
      fullBox("iloc", 1, Buffer.from([0x44, 0]), u16(locations.length), ...locations),
      fullBox("iinf", 0, u16(items.length), ...items),
      ...(references.length ? [fullBox("iref", 0, ...references)] : []),
      box("iprp", properties, fullBox("ipma", 0, u32(associations.length), ...associations)),
      box("idat", grid),
    );
  };
  const brand = hevc ? "heic" : "avif";
  const start = box("ftyp", Buffer.from(brand, "latin1"), u32(0), Buffer.from(`mif1${brand}`, "latin1"));
  const dataStart = start.length + meta(0).length + 8;
  return Buffer.concat([start, meta(dataStart), box("mdat", ...samples)]);
}

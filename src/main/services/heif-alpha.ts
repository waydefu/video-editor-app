interface Box {
  type: string;
  /** Of the content, after the header. */
  start: number;
  end: number;
}

/** What files write next to a picture that holds transparency: MIAF, and HEVC (`auxid:2` would be depth). */
const ALPHA_TYPE = /auxiliary:alpha$|auxid:1$/;

function boxes(file: Buffer, start: number, end: number): Box[] {
  const found: Box[] = [];
  for (let at = start; at + 8 <= end;) {
    const size = file.readUInt32BE(at);
    const long = size === 1;
    const boxEnd = size === 0 ? end : at + (long ? Number(file.readBigUInt64BE(at + 8)) : size);
    if (boxEnd <= at || boxEnd > end) break;
    found.push({ type: file.toString("latin1", at + 4, at + 8), start: at + (long ? 16 : 8), end: boxEnd });
    at = boxEnd;
  }
  return found;
}

/**
 * The picture that holds the transparency of a HEIC/AVIF photo (ISO/IEC 23008-12), by item number, which is also
 * FFmpeg's stream or group id. A file may hold several photos of the same size, depth and brightness maps, so only its
 * own links can tell. `premultiplied` means that the photo already is the picture on black.
 */
export function heifAlpha(file: Buffer, photoId: number): { id: number; premultiplied: boolean } | undefined {
  const inside = (parent: Box | undefined, type: string, skip = 0) =>
    parent ? boxes(file, parent.start + skip, parent.end).filter((box) => box.type === type) : [];
  const [meta] = boxes(file, 0, file.length).filter((box) => box.type === "meta");
  const [references] = inside(meta, "iref", 4);
  const [properties] = inside(meta, "iprp", 4);
  const [list] = inside(properties, "ipco");
  if (!references || !list) return undefined;

  const wide = file[references.start] > 0;
  const idSize = wide ? 4 : 2;
  const links = boxes(file, references.start + 4, references.end).map((box) => {
    const count = file.readUInt16BE(box.start + idSize);
    const id = (index: number) => file.readUIntBE(box.start + (index ? idSize + 2 + (index - 1) * idSize : 0), idSize);
    return { type: box.type, from: id(0), to: Array.from({ length: count }, (_item, index) => id(index + 1)) };
  });

  const alphaProperties = new Set<number>();
  boxes(file, list.start, list.end).forEach((box, index) => {
    if (box.type !== "auxC") return;
    const [name] = file.toString("latin1", box.start + 4, box.end).split("\0");
    if (ALPHA_TYPE.test(name)) alphaProperties.add(index + 1);
  });
  const alphaItems = new Set<number>();
  for (const box of inside(properties, "ipma")) {
    const itemSize = file[box.start] > 0 ? 4 : 2;
    const longIndex = (file[box.start + 3] & 1) === 1;
    let at = box.start + 8;
    for (let left = file.readUInt32BE(box.start + 4); left > 0; left -= 1) {
      const item = file.readUIntBE(at, itemSize);
      at += itemSize;
      for (let uses = file[at++]; uses > 0; uses -= 1) {
        // The highest bit only says whether a reader must know the property.
        const property = longIndex ? file.readUInt16BE(at) & 0x7fff : file[at] & 0x7f;
        at += longIndex ? 2 : 1;
        if (alphaProperties.has(property)) alphaItems.add(item);
      }
    }
  }
  const alpha = links.find((link) => link.type === "auxl" && link.to.includes(photoId) && alphaItems.has(link.from));
  if (!alpha) return undefined;
  const premultiplied = links.some(
    (link) => link.type === "prem" && link.from === photoId && link.to.includes(alpha.from),
  );
  return { id: alpha.from, premultiplied };
}

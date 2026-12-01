/**
 * A TrueType font for exportPdf.ts, for text the standard PDF fonts cannot show (Cyrillic, Greek, ...).
 * Reads what the PDF needs (glyph ids, advance widths, metrics) and writes a subset with only the glyphs a
 * document uses. Glyph ids are kept (unused glyphs are emptied), so the PDF's CIDs are the glyph ids
 * (Identity-H, /CIDToGIDMap /Identity). Pure, no network: the font is bundled (fonts/notoSans.ts).
 */

export interface EmbeddableFont {
  /** PostScript name, e.g. NotoSans-Regular. */
  name: string;
  unitsPerEm: number;
  /** In 1000ths of the em, as PDF font descriptors want. */
  bbox: [number, number, number, number];
  ascent: number;
  descent: number;
  capHeight: number;
  /** The glyph id for a code point; 0 (.notdef) when the font lacks it. */
  glyphOf(codePoint: number): number;
  /** The advance width of a glyph, in 1000ths of the em. */
  advance(glyphId: number): number;
  /** A TrueType file with only these glyphs (and their components, and .notdef); ids unchanged. */
  subset(glyphIds: Iterable<number>): Uint8Array;
}

export interface UnicodeFonts {
  regular: EmbeddableFont;
  bold: EmbeddableFont;
}

type Table = { offset: number; length: number };

const tag = (view: DataView, at: number) =>
  String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));

/** Reads a TrueType (glyf) font. Throws on a font it cannot use (CFF, no Unicode cmap). */
export function parseTrueType(bytes: Uint8Array, name: string): EmbeddableFont {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tables: Record<string, Table> = {};
  const numTables = view.getUint16(4);
  for (let i = 0; i < numTables; i += 1) {
    const at = 12 + i * 16;
    tables[tag(view, at)] = { offset: view.getUint32(at + 8), length: view.getUint32(at + 12) };
  }
  for (const required of ['head', 'hhea', 'maxp', 'hmtx', 'loca', 'glyf', 'cmap']) {
    if (!tables[required]) {
      throw new Error(`The font has no ${required} table.`);
    }
  }
  const head = tables.head.offset;
  const unitsPerEm = view.getUint16(head + 18);
  const per1000 = (value: number) => Math.round((value * 1000) / unitsPerEm);
  const bbox: [number, number, number, number] = [
    per1000(view.getInt16(head + 36)),
    per1000(view.getInt16(head + 38)),
    per1000(view.getInt16(head + 40)),
    per1000(view.getInt16(head + 42)),
  ];
  const longLoca = view.getInt16(head + 50) === 1;
  const hhea = tables.hhea.offset;
  const ascent = per1000(view.getInt16(hhea + 4));
  const descent = per1000(view.getInt16(hhea + 6));
  const numberOfHMetrics = view.getUint16(hhea + 34);
  const numGlyphs = view.getUint16(tables.maxp.offset + 4);
  const os2 = tables['OS/2'];
  const capHeight = os2 && view.getUint16(os2.offset) >= 2 ? per1000(view.getInt16(os2.offset + 88)) : ascent;

  // cmap: the Unicode BMP subtable (format 4).
  const cmap = tables.cmap.offset;
  let segments: { start: number; end: number; delta: number; rangeAt: number; range: number }[] | null = null;
  for (let i = 0; i < view.getUint16(cmap + 2); i += 1) {
    const platform = view.getUint16(cmap + 4 + i * 8);
    const encoding = view.getUint16(cmap + 6 + i * 8);
    const sub = cmap + view.getUint32(cmap + 8 + i * 8);
    if (!((platform === 3 && encoding === 1) || platform === 0) || view.getUint16(sub) !== 4) {
      continue;
    }
    const segCount = view.getUint16(sub + 6) / 2;
    const ends = sub + 14;
    const starts = ends + segCount * 2 + 2;
    const deltas = starts + segCount * 2;
    const ranges = deltas + segCount * 2;
    segments = [];
    for (let s = 0; s < segCount; s += 1) {
      segments.push({
        end: view.getUint16(ends + s * 2),
        start: view.getUint16(starts + s * 2),
        delta: view.getInt16(deltas + s * 2),
        rangeAt: ranges + s * 2,
        range: view.getUint16(ranges + s * 2),
      });
    }
    break;
  }
  if (!segments) {
    throw new Error('The font has no Unicode cmap.');
  }
  const found = segments;
  const glyphOf = (codePoint: number) => {
    if (codePoint > 0xffff) {
      return 0;
    }
    for (const seg of found) {
      if (codePoint > seg.end) {
        continue;
      }
      if (codePoint < seg.start) {
        return 0;
      }
      if (!seg.range) {
        return (codePoint + seg.delta) & 0xffff;
      }
      const glyph = view.getUint16(seg.rangeAt + seg.range + (codePoint - seg.start) * 2);
      return glyph ? (glyph + seg.delta) & 0xffff : 0;
    }
    return 0;
  };

  const hmtx = tables.hmtx.offset;
  const advance = (glyphId: number) =>
    per1000(view.getUint16(hmtx + Math.min(glyphId, numberOfHMetrics - 1) * 4));

  const loca = tables.loca.offset;
  const glyphRange = (glyphId: number): [number, number] =>
    longLoca
      ? [view.getUint32(loca + glyphId * 4), view.getUint32(loca + glyphId * 4 + 4)]
      : [view.getUint16(loca + glyphId * 2) * 2, view.getUint16(loca + glyphId * 2 + 2) * 2];
  const glyf = tables.glyf.offset;

  /** The glyphs a composite glyph is built from. */
  const components = (glyphId: number): number[] => {
    const [start, end] = glyphRange(glyphId);
    if (end - start < 10 || view.getInt16(glyf + start) >= 0) {
      return [];
    }
    const out: number[] = [];
    let at = glyf + start + 10;
    for (;;) {
      const flags = view.getUint16(at);
      out.push(view.getUint16(at + 2));
      at += 4 + (flags & 0x0001 ? 4 : 2);
      if (flags & 0x0008) at += 2;
      else if (flags & 0x0040) at += 4;
      else if (flags & 0x0080) at += 8;
      if (!(flags & 0x0020)) {
        return out;
      }
    }
  };

  const subset = (glyphIds: Iterable<number>): Uint8Array => {
    const keep = new Set<number>([0]);
    const queue = [...glyphIds].filter(id => id >= 0 && id < numGlyphs);
    while (queue.length) {
      const id = queue.pop() as number;
      if (keep.has(id) && id !== 0) {
        continue;
      }
      keep.add(id);
      for (const part of components(id)) {
        if (!keep.has(part)) queue.push(part);
      }
    }
    // glyf and a long loca with only the kept glyphs' outlines.
    let glyfLength = 0;
    for (const id of keep) {
      const [start, end] = glyphRange(id);
      glyfLength += (end - start + 3) & ~3;
    }
    const newGlyf = new Uint8Array(glyfLength);
    const newLoca = new DataView(new ArrayBuffer((numGlyphs + 1) * 4));
    let at = 0;
    for (let id = 0; id < numGlyphs; id += 1) {
      newLoca.setUint32(id * 4, at);
      if (keep.has(id)) {
        const [start, end] = glyphRange(id);
        newGlyf.set(bytes.subarray(glyf + start, glyf + end), at);
        at += (end - start + 3) & ~3;
      }
    }
    newLoca.setUint32(numGlyphs * 4, at);

    const copy = (name: string) => bytes.slice(tables[name].offset, tables[name].offset + tables[name].length);
    const newHead = copy('head');
    const headView = new DataView(newHead.buffer);
    headView.setUint32(8, 0); // checkSumAdjustment, set below
    headView.setInt16(50, 1); // long loca
    const out: [string, Uint8Array][] = [
      ['glyf', newGlyf],
      ['head', newHead],
      ['hhea', copy('hhea')],
      ['hmtx', copy('hmtx')],
      ['loca', new Uint8Array(newLoca.buffer)],
      ['maxp', copy('maxp')],
    ];
    for (const optional of ['OS/2', 'cvt ', 'fpgm', 'post', 'prep']) {
      if (tables[optional]) out.push([optional, copy(optional)]);
    }
    out.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    return writeFont(out, newHead);
  };

  return { name, unitsPerEm, bbox, ascent, descent, capHeight, glyphOf, advance, subset };
}

function checksum(data: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) {
    sum = (sum + (((data[i] << 24) | ((data[i + 1] ?? 0) << 16) | ((data[i + 2] ?? 0) << 8) | (data[i + 3] ?? 0)) >>> 0)) >>> 0;
  }
  return sum;
}

function writeFont(tables: [string, Uint8Array][], head: Uint8Array): Uint8Array {
  const count = tables.length;
  let pow = 1;
  let log = 0;
  while (pow * 2 <= count) {
    pow *= 2;
    log += 1;
  }
  const headerLength = 12 + count * 16;
  let length = headerLength;
  for (const [, data] of tables) length += (data.length + 3) & ~3;
  const out = new Uint8Array(length);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x00010000);
  view.setUint16(4, count);
  view.setUint16(6, pow * 16);
  view.setUint16(8, log);
  view.setUint16(10, count * 16 - pow * 16);
  let at = headerLength;
  let headAt = 0;
  tables.forEach(([name, data], i) => {
    const entry = 12 + i * 16;
    for (let c = 0; c < 4; c += 1) view.setUint8(entry + c, name.charCodeAt(c));
    view.setUint32(entry + 4, checksum(data));
    view.setUint32(entry + 8, at);
    view.setUint32(entry + 12, data.length);
    out.set(data, at);
    if (data === head) headAt = at;
    at += (data.length + 3) & ~3;
  });
  view.setUint32(headAt + 8, (0xb1b0afba - checksum(out)) >>> 0);
  return out;
}

function base64Bytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

let loading: Promise<UnicodeFonts> | null = null;

/**
 * Noto Sans Regular and Bold (OFL 1.1), read the first time a PDF needs them. The font data is a module of
 * its own, evaluated and decoded only then. It stays in this package's single bundle (webpackMode eager):
 * a separate chunk would be fetched from the host page's URL, which a host that re-bundles this package
 * does not serve.
 */
export function loadUnicodeFonts(): Promise<UnicodeFonts> {
  loading ??= import(/* webpackMode: "eager" */ './fonts/notoSans').then(data => ({
    regular: parseTrueType(base64Bytes(data.NOTO_SANS_REGULAR_BASE64), 'NotoSans-Regular'),
    bold: parseTrueType(base64Bytes(data.NOTO_SANS_BOLD_BASE64), 'NotoSans-Bold'),
  }));
  loading.catch(() => {
    loading = null;
  });
  return loading;
}

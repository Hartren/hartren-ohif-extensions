/**
 * Download PDF: a true PDF with selectable, searchable text, built without a PDF library.
 *
 * The printable document is laid out by the browser in a script-less frame at the A4 content width,
 * kept in a 1px-tall, overflow-hidden, clipped host in the viewport so a phone cannot shrink the
 * layout or gain a horizontal scrollbar. Every line of text is then written into the PDF as text, at the place
 * and size the browser gave it, in the matching standard PDF font (serif -> Times, sans -> Helvetica,
 * monospace -> Courier; bold and italic kept), scaled horizontally so each line keeps its measured
 * width. Backgrounds, borders and rules (tables, section lines), list markers and pictures are drawn
 * at their places too. Pages break at line and block boundaries.
 *
 * Text the standard fonts cannot show (Cyrillic, Greek, ...) is written in an embedded Unicode font,
 * Noto Sans (SIL OFL 1.1, pdfUnicodeFont.ts), subset to the glyphs used. It is loaded only when a document
 * needs it; a Latin-only document is written exactly as before, with no font embedded.
 *
 * No network access and no logging: the report never leaves the browser.
 *
 * Shared with @hartren/ohif-reporting-extension so both produce identical PDFs.
 * Keep both copies byte-identical and update their SHA-256 test pins together
 * (`sha256sum exportPdf.ts`).
 */

/** A4 in PDF points (1/72 inch). */
export const A4 = { width: 595.28, height: 841.89 };
/** The page margin, 18 mm, as the printed document has. */
export const MARGIN_PT = (18 / 25.4) * 72;
/** PDF points per CSS pixel. */
const PT_PER_PX = 72 / 96;
/** The width the document is laid out at: A4 less the margins, in CSS pixels. */
export const CONTENT_WIDTH_PX = Math.round((A4.width - 2 * MARGIN_PT) / PT_PER_PX);
/** The height of the content of one page, in CSS pixels. */
export const PAGE_CONTENT_HEIGHT_PX = Math.floor((A4.height - 2 * MARGIN_PT) / PT_PER_PX);

export type Rgb = [number, number, number];
export type FontFamily = 'sans' | 'serif' | 'mono';

/** The standard fonts every PDF reader has; no font is embedded. */
const BASE_FONTS: Record<FontFamily, [string, string, string, string]> = {
  sans: ['Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Helvetica-BoldOblique'],
  serif: ['Times-Roman', 'Times-Bold', 'Times-Italic', 'Times-BoldItalic'],
  mono: ['Courier', 'Courier-Bold', 'Courier-Oblique', 'Courier-BoldOblique'],
};
const FAMILIES: FontFamily[] = ['sans', 'serif', 'mono'];

/** CSS stacks with the same metrics as the PDF fonts, to measure a line's natural width. */
const MEASURE_STACK: Record<FontFamily, string> = {
  sans: 'Helvetica, Arial, "Liberation Sans", sans-serif',
  serif: '"Times New Roman", Times, "Liberation Serif", serif',
  mono: '"Courier New", Courier, "Liberation Mono", monospace',
};

import type { EmbeddableFont, UnicodeFonts } from './pdfUnicodeFont';

/** One line (or part of a line) of text, in CSS pixels from the top left of its page's content box. */
export interface TextRun {
  text: string;
  x: number;
  /** The baseline. */
  y: number;
  size: number;
  family: FontFamily;
  bold: boolean;
  italic: boolean;
  color: Rgb;
  /** Horizontal scaling in percent, so the line keeps the width the browser gave it. */
  scale: number;
  /** Extra space between characters (CSS letter-spacing), in pixels. */
  letterSpacing: number;
  /** The width the browser gave the line, in pixels (to fit a run written in the embedded font). */
  width?: number;
}

/** A filled rectangle (a background, a border side, a rule, an underline), in page pixels. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
  color: Rgb;
}

/** A picture as JPEG bytes, placed in page pixels. */
export interface PlacedImage {
  x: number;
  y: number;
  width: number;
  height: number;
  jpeg: Uint8Array;
  widthPx: number;
  heightPx: number;
}

export interface PageContent {
  runs: TextRun[];
  boxes: Box[];
  images: PlacedImage[];
}

/** What a laid-out document draws, in pixels from the top of the document. */
export interface DocumentContent extends PageContent {
  height: number;
  /** Bottoms of the lines and blocks, where a page may end. */
  breaks: number[];
  /** Spans a page must not cut through (lines of text, pictures), as [top, bottom]. */
  keep?: Array<[number, number]>;
}

// ---------------------------------------------------------------------------------------------
// Text encoding

/** Code points of WinAnsiEncoding's 0x80-0x9F row (the rest of 0x20-0xFF is Latin-1). */
const WIN_ANSI_EXTRA: Record<number, number> = {
  0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87,
  0x02c6: 0x88, 0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91,
  0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98,
  0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b, 0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f,
};

/** Characters the standard fonts lack, written the way a person would type them. */
const SUBSTITUTES: Record<string, string> = {
  '\u2264': '<=', '\u2265': '>=', '\u2260': '!=', '\u2192': '->', '\u2190': '<-', '\u2194': '<->',
  '\u2248': '~', '\u2212': '-', '\u2010': '-', '\u2011': '-', '\u2032': "'", '\u2033': '"',
  '\u25e6': '\u2022', '\u25aa': '\u2022', '\u25a0': '\u2022', '\u2023': '\u2022', '\u2043': '-',
  '\u2070': '0', '\u2074': '4', '\u2075': '5', '\u2076': '6', '\u2077': '7', '\u2078': '8', '\u2079': '9',
  '\u2080': '0', '\u2081': '1', '\u2082': '2', '\u2083': '3', '\u2084': '4', '\u2085': '5', '\u2086': '6',
  '\u2087': '7', '\u2088': '8', '\u2089': '9',
  // Greek letters and symbols common in reports (β-hCG, μg, Δ, α-fetoprotein). μ has a Latin-1 twin.
  '\u03bc': '\u00b5', '\u03b1': 'alpha', '\u03b2': 'beta', '\u03b3': 'gamma', '\u03b4': 'delta',
  '\u0394': 'Delta', '\u2206': 'Delta', '\u03ba': 'kappa', '\u03bb': 'lambda', '\u03c3': 'sigma', '\u03a3': 'Sigma',
  '\u03c0': 'pi', '\u03b8': 'theta', '\u03c9': 'omega', '\u03a9': 'Ohm', '\u2126': 'Ohm',
  '\u2191': 'up', '\u2193': 'down', '\u21d2': '=>', '\u2a7d': '<=', '\u2a7e': '>=', '\u223c': '~',
  '\u2213': '-/+', '\u221a': 'sqrt', '\u221e': 'infinity', '\u2103': '\u00b0C',
  '\u2715': '\u00d7', '\u2716': '\u00d7', '\u2713': 'yes', '\u2714': 'yes', '\u2717': 'no', '\u2718': 'no',
  '\u00a0': ' ', '\u2009': ' ', '\u200a': ' ', '\u202f': ' ', '\u200b': '', '\ufeff': '',
};

/** The text as WinAnsi bytes (one char per byte). Unsupported characters become '?'. Pure. */
export function encodeWinAnsi(text: string): string {
  let out = '';
  for (const char of text.normalize('NFC')) {
    const substitute = SUBSTITUTES[char];
    const chars = substitute ?? char;
    for (const c of chars) {
      const code = c.codePointAt(0) as number;
      if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) {
        out += String.fromCharCode(code);
      } else if (WIN_ANSI_EXTRA[code]) {
        out += String.fromCharCode(WIN_ANSI_EXTRA[code]);
      } else if (code === 0x09 || code === 0x0a || code === 0x0d) {
        out += ' ';
      } else {
        out += '?';
      }
    }
  }
  return out;
}

/**
 * The code points (beyond WinAnsi) the bundled Noto Sans subset has glyphs for: Latin-1 and Latin
 * Extended-A, Greek, Cyrillic, general punctuation and a few symbols. Both weights cover the same
 * set. Must match the font's cmap (fonts/README.md); exportPdfUnicode tests check it.
 */
export const UNICODE_FONT_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0xa0, 0x17f], [0x370, 0x377], [0x37a, 0x37f], [0x384, 0x38a], [0x38c, 0x38c], [0x38e, 0x3a1],
  [0x3a3, 0x3e1], [0x3f0, 0x4ff], [0x2010, 0x203f], [0x20ac, 0x20ac], [0x2103, 0x2103],
  [0x2116, 0x2116], [0x2122, 0x2122], [0x2126, 0x2126], [0x2212, 0x2212],
];

/** True when the bundled font has a glyph for the code point. Pure. */
export function unicodeFontCovers(code: number): boolean {
  return UNICODE_FONT_RANGES.some(([from, to]) => code >= from && code <= to);
}

/**
 * True when the text has a character the standard fonts cannot show (it would print as '?') and
 * the bundled font can. Text whose only such characters are outside the font (CJK, Arabic, Hebrew)
 * prints as '?' either way, so it does not embed the font. Pure.
 */
export function needsUnicodeFont(text: string): boolean {
  for (const char of text.normalize('NFC')) {
    if (char !== '?' && encodeWinAnsi(char).includes('?') && unicodeFontCovers(char.codePointAt(0) as number)) {
      return true;
    }
  }
  return false;
}

/**
 * The text as glyph ids of `font`. A character the font lacks is written as its substitute (as for
 * the standard fonts), else as '?'. `used` collects glyph id -> the text it shows (for ToUnicode). Pure
 * but for `used`.
 */
export function glyphsOf(text: string, font: EmbeddableFont, used?: Map<number, string>): number[] {
  const glyphs: number[] = [];
  const add = (char: string) => {
    const code = char.codePointAt(0) as number;
    const glyph = font.glyphOf(code === 0x09 || code === 0x0a || code === 0x0d ? 0x20 : code);
    if (glyph) {
      glyphs.push(glyph);
      if (used && !used.has(glyph)) used.set(glyph, code === 0x09 || code === 0x0a || code === 0x0d ? ' ' : char);
      return true;
    }
    return false;
  };
  for (const char of text.normalize('NFC')) {
    if (add(char)) {
      continue;
    }
    const substitute = SUBSTITUTES[char];
    if (substitute !== undefined && [...substitute].every(c => font.glyphOf(c.codePointAt(0) as number))) {
      [...substitute].forEach(add);
    } else {
      add('?');
    }
  }
  return glyphs;
}

/** A PDF literal string of WinAnsi bytes, ASCII only (escapes and octal for the rest). Pure. */
export function pdfString(bytes: string): string {
  let out = '(';
  for (let i = 0; i < bytes.length; i += 1) {
    const code = bytes.charCodeAt(i);
    const c = bytes[i];
    if (c === '\\' || c === '(' || c === ')') {
      out += `\\${c}`;
    } else if (code < 0x20 || code > 0x7e) {
      out += `\\${code.toString(8).padStart(3, '0')}`;
    } else {
      out += c;
    }
  }
  return `${out})`;
}

// ---------------------------------------------------------------------------------------------
// The PDF file

function bytesOf(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) {
    bytes[i] = text.charCodeAt(i) & 0xff;
  }
  return bytes;
}

const fmt = (value: number) => (Math.round(value * 100) / 100).toString();
const colour = ([r, g, b]: Rgb) => `${fmt(r / 255)} ${fmt(g / 255)} ${fmt(b / 255)}`;

function fontIndex(run: Pick<TextRun, 'family' | 'bold' | 'italic'>): number {
  return FAMILIES.indexOf(run.family) * 4 + (run.bold ? 1 : 0) + (run.italic ? 2 : 0);
}

/** Glyphs used per embedded font while writing pages: glyph id -> the text it shows. */
export interface UsedGlyphs {
  regular: Map<number, string>;
  bold: Map<number, string>;
}

/** The text operators of a run written in the embedded font. */
function unicodeRunOps(run: TextRun, fonts: UnicodeFonts, used: UsedGlyphs | undefined, X: (px: number) => number, Y: (px: number) => number): string {
  const font = run.bold ? fonts.bold : fonts.regular;
  const glyphs = glyphsOf(run.text, font, used ? (run.bold ? used.bold : used.regular) : undefined);
  // Keep the width the browser gave the line: the font's own widths, scaled like the standard-font runs.
  const natural = (glyphs.reduce((sum, glyph) => sum + font.advance(glyph), 0) / 1000) * run.size;
  const fit = run.width !== undefined && natural > 0
    ? (100 * (run.width - run.letterSpacing * Math.max(0, glyphs.length - 1))) / natural
    : run.scale;
  const scale = Math.min(160, Math.max(60, fit));
  const hex = glyphs.map(glyph => glyph.toString(16).padStart(4, '0')).join('');
  // No italic face is embedded: italic text is slanted (about 12 degrees).
  const slant = run.italic ? '0.21' : '0';
  return `/${run.bold ? 'U2' : 'U1'} ${fmt(run.size * PT_PER_PX)} Tf ${colour(run.color)} rg ${fmt(scale)} Tz ${fmt((run.letterSpacing * PT_PER_PX * 100) / (scale || 100))} Tc 1 0 ${slant} 1 ${fmt(X(run.x))} ${fmt(Y(run.y))} Tm <${hex}> Tj`;
}

/**
 * The drawing operators of one page. Pure (but for `used`). With `fonts`, a run the standard fonts
 * cannot show is written in the embedded font, and its glyphs are added to `used`.
 */
export function pageStream(page: PageContent, imageNames: string[] = [], fonts?: UnicodeFonts, used?: UsedGlyphs): string {
  const ops: string[] = [];
  const left = MARGIN_PT;
  const top = A4.height - MARGIN_PT;
  const X = (px: number) => left + px * PT_PER_PX;
  const Y = (px: number) => top - px * PT_PER_PX;
  // Nothing is drawn into the margins, even a picture taller than a page.
  ops.push(`q ${fmt(left)} ${fmt(MARGIN_PT)} ${fmt(A4.width - 2 * MARGIN_PT)} ${fmt(A4.height - 2 * MARGIN_PT)} re W n`);

  for (const box of page.boxes) {
    ops.push(
      `${colour(box.color)} rg ${fmt(X(box.x))} ${fmt(Y(box.y + box.height))} ${fmt(box.width * PT_PER_PX)} ${fmt(box.height * PT_PER_PX)} re f`
    );
  }
  page.images.forEach((image, index) => {
    ops.push(
      `q ${fmt(image.width * PT_PER_PX)} 0 0 ${fmt(image.height * PT_PER_PX)} ${fmt(X(image.x))} ${fmt(Y(image.y + image.height))} cm /${imageNames[index] ?? `Im${index}`} Do Q`
    );
  });
  if (page.runs.length) {
    ops.push('BT');
    for (const run of page.runs) {
      if (fonts && run.text.trim() && needsUnicodeFont(run.text)) {
        ops.push(unicodeRunOps(run, fonts, used, X, Y));
        continue;
      }
      const bytes = encodeWinAnsi(run.text);
      if (!bytes.trim()) {
        continue;
      }
      ops.push(
        `/F${fontIndex(run) + 1} ${fmt(run.size * PT_PER_PX)} Tf ${colour(run.color)} rg ${fmt(run.scale)} Tz ${fmt((run.letterSpacing * PT_PER_PX * 100) / (run.scale || 100))} Tc 1 0 0 1 ${fmt(X(run.x))} ${fmt(Y(run.y))} Tm ${pdfString(bytes)} Tj`
      );
    }
    ops.push('ET');
  }
  ops.push('Q');
  return ops.join('\n');
}

/** The ToUnicode CMap of an embedded font: glyph id -> text, for copy, search and screen readers. */
export function toUnicodeCMap(used: Map<number, string>): string {
  const utf16 = (text: string) =>
    Array.from({ length: text.length }, (_, i) => text.charCodeAt(i).toString(16).padStart(4, '0')).join('');
  const entries = [...used.entries()].sort((a, b) => a[0] - b[0]);
  const blocks: string[] = [];
  for (let i = 0; i < entries.length; i += 100) {
    const chunk = entries.slice(i, i + 100);
    blocks.push(`${chunk.length} beginbfchar\n${chunk.map(([glyph, text]) => `<${glyph.toString(16).padStart(4, '0')}> <${utf16(text)}>`).join('\n')}\nendbfchar`);
  }
  return [
    '/CIDInit /ProcSet findresource begin',
    '12 dict begin',
    'begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /Adobe-Identity-UCS def',
    '/CMapType 2 def',
    '1 begincodespacerange',
    '<0000> <FFFF>',
    'endcodespacerange',
    ...blocks,
    'endcmap',
    'CMapName currentdict /CMap defineresource pop',
    'end',
    'end',
  ].join('\n');
}

/**
 * Writes the PDF: A4 pages, the standard fonts, text as text. Pure, so it can be tested. With `fonts`,
 * text the standard fonts cannot show is written in an embedded subset of that font; without them (or
 * when no text needs it) nothing is embedded and the output is as before.
 */
export function buildPdf(pages: PageContent[], fonts?: UnicodeFonts): Uint8Array {
  const list = pages.length ? pages : [{ runs: [], boxes: [], images: [] }];
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (chunk: Uint8Array | string) => {
    const bytes = typeof chunk === 'string' ? bytesOf(chunk) : chunk;
    chunks.push(bytes);
    length += bytes.length;
  };
  let nextId = 1;
  const reserve = () => nextId++;
  const object = (id: number, body: () => void) => {
    offsets[id] = length;
    push(`${id} 0 obj\n`);
    body();
    push('\nendobj\n');
  };

  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const catalogId = reserve();
  const pagesId = reserve();
  const infoId = reserve();
  const fontIds = FAMILIES.flatMap(family => BASE_FONTS[family].map(name => ({ id: reserve(), name })));
  const needed = !!fonts && list.some(page => page.runs.some(run => run.text.trim() && needsUnicodeFont(run.text)));
  const unicodeFonts = needed ? fonts : undefined;
  const used: UsedGlyphs = { regular: new Map(), bold: new Map() };
  // Type0 font, CIDFontType2, descriptor, font file and ToUnicode for each weight.
  const embedded = unicodeFonts
    ? (['regular', 'bold'] as const).map(weight => ({
      weight,
      resource: weight === 'bold' ? 'U2' : 'U1',
      ids: { type0: reserve(), cid: reserve(), descriptor: reserve(), file: reserve(), toUnicode: reserve() },
    }))
    : [];
  const pageIds = list.map(page => ({
    page: reserve(),
    content: reserve(),
    images: page.images.map(() => reserve()),
  }));

  object(catalogId, () => push(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`));
  object(pagesId, () =>
    push(`<< /Type /Pages /Count ${list.length} /Kids [${pageIds.map(ids => `${ids.page} 0 R`).join(' ')}] >>`)
  );
  object(infoId, () => push('<< /Producer (Hartren) /Creator (Hartren Reporting) >>'));
  fontIds.forEach(font =>
    object(font.id, () =>
      push(`<< /Type /Font /Subtype /Type1 /BaseFont /${font.name} /Encoding /WinAnsiEncoding >>`)
    )
  );
  const fontResources = [
    ...fontIds.map((font, index) => `/F${index + 1} ${font.id} 0 R`),
    ...embedded.map(font => `/${font.resource} ${font.ids.type0} 0 R`),
  ].join(' ');

  list.forEach((page, index) => {
    const ids = pageIds[index];
    const names = page.images.map((_, i) => `Im${i}`);
    const xobjects = names.length
      ? ` /XObject << ${names.map((name, i) => `/${name} ${ids.images[i]} 0 R`).join(' ')} >>`
      : '';
    object(ids.page, () =>
      push(
        `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${A4.width.toFixed(2)} ${A4.height.toFixed(2)}] /Resources << /Font << ${fontResources} >>${xobjects} >> /Contents ${ids.content} 0 R >>`
      )
    );
    const stream = pageStream(page, names, unicodeFonts, used);
    object(ids.content, () => push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`));
    page.images.forEach((image, i) =>
      object(ids.images[i], () => {
        push(
          `<< /Type /XObject /Subtype /Image /Width ${image.widthPx} /Height ${image.heightPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.jpeg.length} >>\nstream\n`
        );
        push(image.jpeg);
        push('\nendstream');
      })
    );
  });

  embedded.forEach(({ weight, ids }) => {
    const font = (unicodeFonts as UnicodeFonts)[weight];
    const glyphs = used[weight];
    const baseFont = `${weight === 'bold' ? 'HRTNBD' : 'HRTNRG'}+${font.name}`;
    const widths = [...glyphs.keys()].sort((a, b) => a - b).map(glyph => `${glyph} [${font.advance(glyph)}]`).join(' ');
    object(ids.type0, () =>
      push(`<< /Type /Font /Subtype /Type0 /BaseFont /${baseFont} /Encoding /Identity-H /DescendantFonts [${ids.cid} 0 R] /ToUnicode ${ids.toUnicode} 0 R >>`)
    );
    object(ids.cid, () =>
      push(`<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${baseFont} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${ids.descriptor} 0 R /DW ${font.advance(0)} /W [${widths}] /CIDToGIDMap /Identity >>`)
    );
    object(ids.descriptor, () =>
      push(`<< /Type /FontDescriptor /FontName /${baseFont} /Flags 32 /FontBBox [${font.bbox.join(' ')}] /ItalicAngle 0 /Ascent ${font.ascent} /Descent ${font.descent} /CapHeight ${font.capHeight} /StemV ${weight === 'bold' ? 140 : 80} /FontFile2 ${ids.file} 0 R >>`)
    );
    const file = font.subset(glyphs.keys());
    object(ids.file, () => {
      push(`<< /Length ${file.length} /Length1 ${file.length} >>\nstream\n`);
      push(file);
      push('\nendstream');
    });
    const cmap = toUnicodeCMap(glyphs);
    object(ids.toUnicode, () => push(`<< /Length ${cmap.length} >>\nstream\n${cmap}\nendstream`));
  });

  const objectCount = nextId;
  const xref = length;
  push(`xref\n0 ${objectCount}\n0000000000 65535 f \n`);
  for (let id = 1; id < objectCount; id += 1) {
    push(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  }
  push(`trailer\n<< /Size ${objectCount} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Pages

/**
 * Where to cut the document into pages: at the bottom of a line or block when one ends in the lower
 * part of the page, else at the page height. `breaks` are the bottoms of the document's lines and
 * blocks, in pixels from its top. Pure.
 */
export function pageCuts(totalHeight: number, pageHeight: number, breaks: number[], keep: Array<[number, number]> = []): number[] {
  // A cut strictly inside a kept span (a line, a picture) would split it across two pages. A span
  // taller than a page cannot be kept whole, so it may be cut (and is clipped at each page).
  const kept = keep.filter(([top, bottom]) => bottom - top <= pageHeight);
  const inside = (y: number) => kept.filter(([top, bottom]) => top + 0.5 < y && y < bottom - 0.5);
  const sorted = Array.from(new Set(breaks.map(Math.round)))
    .filter(b => b > 0 && b < totalHeight && !inside(b).length)
    .sort((a, b) => a - b);
  const cuts: number[] = [];
  let top = 0;
  while (totalHeight - top > pageHeight) {
    const limit = top + pageHeight;
    // A boundary in the lower 40% of the page; otherwise cut at the page height.
    const candidates = sorted.filter(b => b <= limit && b > top + pageHeight * 0.6);
    let cut = candidates.length ? candidates[candidates.length - 1] : limit;
    if (!candidates.length) {
      // No good boundary: cut above whatever the page height would split, if it starts on this page.
      const tops = inside(limit).map(([spanTop]) => Math.floor(spanTop)).filter(spanTop => spanTop > top);
      if (tops.length) {
        cut = Math.min(...tops);
      }
    }
    cuts.push(cut);
    top = cut;
  }
  cuts.push(totalHeight);
  return cuts;
}

/**
 * Splits the document's content into pages at `cuts`: text and pictures go to the page their top is
 * on, boxes are clipped to each page they cross. Coordinates become page relative. Pure.
 */
export function splitPages(content: PageContent, cuts: number[], lineTop: (run: TextRun) => number = run => run.y - run.size * 0.8): PageContent[] {
  const pages: PageContent[] = cuts.map(() => ({ runs: [], boxes: [], images: [] }));
  const starts = cuts.map((_, i) => (i === 0 ? 0 : cuts[i - 1]));
  const pageOf = (y: number) => {
    const index = cuts.findIndex(cut => y < cut);
    return index === -1 ? cuts.length - 1 : index;
  };
  for (const run of content.runs) {
    const index = pageOf(Math.max(0, lineTop(run)));
    pages[index].runs.push({ ...run, y: run.y - starts[index] });
  }
  for (const image of content.images) {
    const index = pageOf(image.y);
    pages[index].images.push({ ...image, y: image.y - starts[index] });
  }
  for (const box of content.boxes) {
    cuts.forEach((cut, index) => {
      const top = Math.max(box.y, starts[index]);
      const bottom = Math.min(box.y + box.height, cut);
      if (bottom > top) {
        pages[index].boxes.push({ ...box, y: top - starts[index], height: bottom - top });
      }
    });
  }
  return pages;
}

// ---------------------------------------------------------------------------------------------
// Reading the laid-out document

/** `rgb(...)`/`rgba(...)` as a colour, or null when transparent. */
export function parseColour(value: string | null | undefined): Rgb | null {
  const match = /rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)/.exec(value ?? '');
  if (!match) {
    return null;
  }
  const alpha = match[4] === undefined ? 1 : match[4].endsWith('%') ? parseFloat(match[4]) / 100 : parseFloat(match[4]);
  if (alpha < 0.05) {
    return null;
  }
  // Blend a translucent colour on the white paper.
  const blend = (c: string) => Math.round(parseFloat(c) * alpha + 255 * (1 - alpha));
  return [blend(match[1]), blend(match[2]), blend(match[3])];
}

/** Which standard font family stands in for a CSS font-family list. Pure. */
export function fontFamilyOf(cssFamily: string): FontFamily {
  const families = cssFamily
    .split(',')
    .map(name => name.trim().replace(/^['"]|['"]$/g, '').toLowerCase());
  for (const name of families) {
    if (/mono|courier|consolas|menlo/.test(name)) {
      return 'mono';
    }
    if (name === 'sans-serif' || /sans|helvetica|arial|roboto|inter|segoe|system-ui|verdana|tahoma/.test(name)) {
      return 'sans';
    }
    if (name === 'serif' || /palatino|georgia|times|garamond|cambria|book|serif/.test(name)) {
      return 'serif';
    }
  }
  return 'sans';
}

function transformText(text: string, transform: string): string {
  if (transform === 'uppercase') {
    return text.toUpperCase();
  }
  if (transform === 'lowercase') {
    return text.toLowerCase();
  }
  if (transform === 'capitalize') {
    return text.replace(/(^|\s)(\S)/g, (_, space, first) => space + first.toUpperCase());
  }
  return text;
}

const ROMAN: [number, string][] = [
  [1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'],
  [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i'],
];

/** The marker text of a list item. Pure. */
export function listMarker(type: string, ordinal: number): string | null {
  switch (type) {
    case 'none':
      return null;
    case 'disc':
    case 'circle':
    case 'square':
      return '\u2022';
    case 'lower-alpha':
    case 'lower-latin':
      return `${String.fromCharCode(96 + (((ordinal - 1) % 26) + 1))}.`;
    case 'upper-alpha':
    case 'upper-latin':
      return `${String.fromCharCode(64 + (((ordinal - 1) % 26) + 1))}.`;
    case 'lower-roman':
    case 'upper-roman': {
      let rest = ordinal;
      let out = '';
      for (const [value, letters] of ROMAN) {
        while (rest >= value) {
          out += letters;
          rest -= value;
        }
      }
      return `${type === 'upper-roman' ? out.toUpperCase() : out}.`;
    }
    default:
      return /decimal|^\d/.test(type) || type === '' ? `${ordinal}.` : '\u2022';
  }
}

type Measure = (text: string, family: FontFamily, bold: boolean, italic: boolean, sizePx: number) => number | null;

function canvasMeasure(doc: Document): Measure {
  let context: CanvasRenderingContext2D | null = null;
  try {
    context = doc.createElement('canvas').getContext('2d');
  } catch {
    context = null;
  }
  return (text, family, bold, italic, sizePx) => {
    if (!context) {
      return null;
    }
    context.font = `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${sizePx}px ${MEASURE_STACK[family]}`;
    const width = context.measureText(text).width;
    return width > 0 ? width : null;
  };
}

/** Where the baseline sits in a line box of a text range, as a share of its height. */
const BASELINE_RATIO = 0.8;

/** Reads what the laid-out document draws: text lines, boxes, list markers, pictures. */
export function readDocument(doc: Document, measure: Measure = canvasMeasure(doc)): DocumentContent {
  const win = doc.defaultView as Window;
  const body = doc.body;
  const origin = body.getBoundingClientRect();
  const ox = origin.left;
  const oy = origin.top;
  const runs: TextRun[] = [];
  const boxes: Box[] = [];
  const images: PlacedImage[] = [];
  const breaks: number[] = [];
  const keep: Array<[number, number]> = [];
  let height = Math.max(body.scrollHeight, origin.height);

  const isWhite = (rgb: Rgb) => rgb[0] === 255 && rgb[1] === 255 && rgb[2] === 255;
  // Whether an element sits on a colour: its nearest painted ancestor is not white. Cached per element,
  // so the walk up the tree reads each ancestor's style once for the whole document.
  const onColour = new Map<Element, boolean>();
  const paintedBeneath = (element: Element): boolean => {
    const parent = element.parentElement;
    if (!parent || parent === body.parentElement) {
      return false;
    }
    let result = onColour.get(parent);
    if (result === undefined) {
      const colour = parseColour(win.getComputedStyle(parent).backgroundColor);
      result = colour ? !isWhite(colour) : paintedBeneath(parent);
      onColour.set(parent, result);
    }
    return result;
  };

  const fitScale = (text: string, family: FontFamily, bold: boolean, italic: boolean, size: number, spacing: number, width: number) => {
    const natural = measure(text, family, bold, italic, size);
    if (!natural) {
      return 100;
    }
    const scale = (100 * (width - spacing * Math.max(0, text.length - 1))) / natural;
    return Math.min(160, Math.max(60, scale));
  };

  // Text: one run per line of each text node.
  const walker = doc.createTreeWalker(body, 4 /* NodeFilter.SHOW_TEXT */);
  const range = doc.createRange();
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const parent = node.parentElement;
    if (!parent || !node.data.trim()) {
      continue;
    }
    const style = win.getComputedStyle(parent);
    if (style.visibility === 'hidden' || style.display === 'none') {
      continue;
    }
    const size = parseFloat(style.fontSize) || 16;
    const family = fontFamilyOf(style.fontFamily);
    const bold = (parseInt(style.fontWeight, 10) || 400) >= 600 || style.fontWeight === 'bold';
    const italic = style.fontStyle === 'italic' || style.fontStyle === 'oblique';
    const color = parseColour(style.color) ?? [0, 0, 0];
    const spacing = parseFloat(style.letterSpacing) || 0;
    const underline = (style.textDecorationLine || style.textDecoration || '').includes('underline');

    type Line = { words: string[]; left: number; right: number; top: number; bottom: number };
    const lines: Line[] = [];
    const words = /\S+/g;
    for (let match = words.exec(node.data); match; match = words.exec(node.data)) {
      range.setStart(node, match.index);
      range.setEnd(node, match.index + match[0].length);
      const rects = Array.from(range.getClientRects()).filter(rect => rect.width > 0 && rect.height > 0);
      if (!rects.length) {
        continue;
      }
      const rect = rects[0];
      const last = lines[lines.length - 1];
      if (last && Math.abs(rect.top - last.top) < 1 && rect.left >= last.right - 1) {
        last.words.push(match[0]);
        last.right = Math.max(last.right, rects[rects.length - 1].right);
      } else {
        lines.push({ words: [match[0]], left: rect.left, right: rects[rects.length - 1].right, top: rect.top, bottom: rect.bottom });
      }
    }
    for (const line of lines) {
      const text = transformText(line.words.join(' '), style.textTransform);
      const width = line.right - line.left;
      const top = line.top - oy;
      const lineHeight = line.bottom - line.top;
      const baseline = top + lineHeight * BASELINE_RATIO;
      runs.push({
        text,
        x: line.left - ox,
        y: baseline,
        size,
        family,
        bold,
        italic,
        color,
        scale: fitScale(text, family, bold, italic, size, spacing, width),
        letterSpacing: spacing,
        width,
      });
      breaks.push(line.bottom - oy);
      keep.push([top, line.bottom - oy]);
      if (underline) {
        boxes.push({ x: line.left - ox, y: baseline + size * 0.12, width, height: Math.max(0.75, size * 0.06), color });
      }
    }
  }
  range.detach?.();

  // Boxes, list markers and pictures.
  body.querySelectorAll('*').forEach(element => {
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 && rect.height <= 0) {
      return;
    }
    const style = win.getComputedStyle(element);
    if (style.visibility === 'hidden' || style.display === 'none') {
      return;
    }
    const x = rect.left - ox;
    const y = rect.top - oy;
    height = Math.max(height, rect.bottom - oy);
    if (/^(P|LI|TR|SECTION|HEADER|H[1-6]|TABLE|UL|OL|DIV|IMG)$/.test(element.tagName)) {
      breaks.push(rect.bottom - oy);
    }

    const background = parseColour(style.backgroundColor);
    // The page is white, so white is drawn only where it covers a colour (a white cell in a shaded box).
    if (background && (!isWhite(background) || paintedBeneath(element))) {
      boxes.push({ x, y, width: rect.width, height: rect.height, color: background });
    }
    const side = (name: 'Top' | 'Right' | 'Bottom' | 'Left') => {
      const width = parseFloat(style.getPropertyValue(`border-${name.toLowerCase()}-width`)) || 0;
      const lineStyle = style.getPropertyValue(`border-${name.toLowerCase()}-style`);
      const color = parseColour(style.getPropertyValue(`border-${name.toLowerCase()}-color`));
      if (!width || !color || lineStyle === 'none' || lineStyle === 'hidden') {
        return;
      }
      if (name === 'Top') boxes.push({ x, y, width: rect.width, height: width, color });
      if (name === 'Bottom') boxes.push({ x, y: y + rect.height - width, width: rect.width, height: width, color });
      if (name === 'Left') boxes.push({ x, y, width, height: rect.height, color });
      if (name === 'Right') boxes.push({ x: x + rect.width - width, y, width, height: rect.height, color });
    };
    (['Top', 'Right', 'Bottom', 'Left'] as const).forEach(side);

    if (style.display === 'list-item' && element.tagName === 'LI') {
      const list = element.parentElement;
      const items = list ? Array.from(list.children).filter(child => child.tagName === 'LI') : [element];
      const ordered = list?.tagName === 'OL';
      const reversed = ordered && list?.hasAttribute('reversed');
      const startAttr = ordered ? parseInt(list?.getAttribute('start') ?? '', 10) : NaN;
      const start = Number.isFinite(startAttr) ? startAttr : reversed ? items.length : 1;
      const value = parseInt(element.getAttribute('value') ?? '', 10);
      const ordinal = Number.isFinite(value) ? value : reversed ? start - items.indexOf(element) : start + items.indexOf(element);
      const marker = listMarker(style.listStyleType, ordinal);
      const first = runs.find(run => run.y >= y && run.y <= y + rect.height + 1 && run.x >= x - 1);
      if (marker && first) {
        const size = parseFloat(style.fontSize) || first.size;
        const family = fontFamilyOf(style.fontFamily);
        const width = measure(marker, family, false, false, size) ?? size * 0.5 * marker.length;
        runs.push({
          text: marker,
          // An inside marker sits at the start of the item's content box (its text is already moved
          // along by the browser); an outside one hangs to the left of the item.
          x:
            style.listStylePosition === 'inside'
              ? x + (parseFloat(style.borderLeftWidth) || 0) + (parseFloat(style.paddingLeft) || 0)
              : x - width - size * 0.4,
          y: first.y,
          size,
          family,
          bold: false,
          italic: false,
          color: parseColour(style.color) ?? first.color,
          scale: 100,
          letterSpacing: 0,
        });
      }
    }

    if (element.tagName === 'IMG') {
      const image = element as HTMLImageElement;
      try {
        const canvas = doc.createElement('canvas');
        const factor = 2;
        canvas.width = Math.max(1, Math.round(rect.width * factor));
        canvas.height = Math.max(1, Math.round(rect.height * factor));
        const context = canvas.getContext('2d');
        if (context && image.complete && image.naturalWidth > 0) {
          context.fillStyle = '#ffffff';
          context.fillRect(0, 0, canvas.width, canvas.height);
          context.drawImage(image, 0, 0, canvas.width, canvas.height);
          keep.push([y, y + rect.height]);
          images.push({
            x,
            y,
            width: rect.width,
            height: rect.height,
            jpeg: dataUrlBytes(canvas.toDataURL('image/jpeg', 0.9)),
            widthPx: canvas.width,
            heightPx: canvas.height,
          });
        }
      } catch {
        // A picture that cannot be read (another origin) is left out rather than failing the file.
      }
    }
  });

  return { runs, boxes, images, breaks, keep, height: Math.max(1, Math.ceil(height)) };
}

function dataUrlBytes(dataUrl: string): Uint8Array {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/** How long Download PDF waits for pictures and fonts before writing the file without them. */
export const LOAD_TIMEOUT_MS = 10000;

/** Resolves when `promise` settles or after `ms`, whichever is first; never rejects. */
export function settleWithin(promise: Promise<unknown> | undefined, ms: number): Promise<void> {
  return new Promise(resolve => {
    const timer = setTimeout(resolve, ms);
    Promise.resolve(promise)
      .catch(() => undefined)
      .then(() => {
        clearTimeout(timer);
        resolve();
      });
  });
}

/** Resolves when every picture in the document has loaded or failed. */
export function waitForImages(doc: Document): Promise<void> {
  const pending = Array.from(doc.images).filter(image => !image.complete);
  return Promise.all(
    pending.map(
      image =>
        new Promise<void>(resolve => {
          image.addEventListener('load', () => resolve(), { once: true });
          image.addEventListener('error', () => resolve(), { once: true });
        })
    )
  ).then(() => undefined);
}

/**
 * A 658px layout or print iframe that cannot widen the page: the host is `position: fixed` with
 * `width: 100%; max-width: 100%; height: 1px; overflow: hidden; clip-path: inset(0)`. The iframe
 * inside keeps its A4 content width. Call `attach()` after setting `onload` / `srcdoc` (print) or
 * before `document.write` (PDF).
 */
export function createHiddenLayoutFrame(
  doc: Document,
  {
    title,
    sandbox,
    width = CONTENT_WIDTH_PX,
    height = PAGE_CONTENT_HEIGHT_PX,
  }: { title: string; sandbox: string; width?: number; height?: number }
): { frame: HTMLIFrameElement; attach: () => void; remove: () => void } {
  const host = doc.createElement('div');
  host.setAttribute('data-export-frame-host', '');
  host.setAttribute('aria-hidden', 'true');
  Object.assign(host.style, {
    position: 'fixed',
    left: '0',
    top: '0',
    width: '100%',
    maxWidth: '100%',
    height: '1px',
    overflow: 'hidden',
    clipPath: 'inset(0)',
    opacity: '0',
    pointerEvents: 'none',
    zIndex: '-1',
  });
  const frame = doc.createElement('iframe');
  frame.setAttribute('sandbox', sandbox);
  frame.setAttribute('aria-hidden', 'true');
  frame.setAttribute('title', title);
  frame.tabIndex = -1;
  Object.assign(frame.style, {
    position: 'absolute',
    left: '0',
    top: '0',
    width: `${width}px`,
    minWidth: `${width}px`,
    maxWidth: 'none',
    height: `${height}px`,
    border: '0',
  });
  host.appendChild(frame);
  let attached = false;
  return {
    frame,
    attach: () => {
      if (!attached) {
        doc.body.appendChild(host);
        attached = true;
      }
    },
    remove: () => {
      host.remove();
      attached = false;
    },
  };
}


function normalizeLabelKey(text: string): string {
  return text.replace(/\s+/g, ' ').trim().replace(/:+\s*$/, '').toLowerCase();
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripLeadingPrefixFromSubtree(root: Element, label: string): void {
  const key = normalizeLabelKey(label);
  if (!key) return;
  const prefixRe = new RegExp(`^(\\s*)${escapeRegExp(key)}\\s*:\\s*`, 'i');
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
  let firstText: Text | null = null;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (node.data.trim()) {
      firstText = node;
      break;
    }
  }
  if (!firstText) return;
  if (prefixRe.test(firstText.data)) {
    firstText.data = firstText.data.replace(prefixRe, '$1');
    const parent = firstText.parentElement;
    if (parent && parent !== root && /^(STRONG|B|LABEL|SPAN)$/i.test(parent.tagName) && !parent.textContent?.trim()) {
      parent.remove();
    }
  }
}

/**
 * Defense-in-depth cleanup for printable report HTML before PDF layout:
 * - Removes a nested <label> that repeats its section heading (ignoring trailing colons).
 * - Strips a redundant leading "<Label>:" prefix from field content when it repeats its section heading
 *   or an immediately preceding label (e.g., "Technique: Portable AP..." inside a "Technique:" section).
 * - Collapses back-to-back duplicated "<Label>: <Label>:" prefixes within a single text node.
 */
export function stripDuplicateLabelPrefixes(doc: Document): void {
  const body = doc.body;
  if (!body) return;

  // 1. Section headings vs nested labels and leading content prefixes.
  body.querySelectorAll('section').forEach((section) => {
    const heading = Array.from(section.children).find((node) => /^(H[1-6]|HEADER)$/i.test(node.tagName));
    const headingKey = normalizeLabelKey(heading?.textContent || '');
    if (!headingKey) return;

    section.querySelectorAll('label').forEach((label) => {
      if (normalizeLabelKey(label.textContent || '') === headingKey && !label.querySelector('input, select, textarea')) {
        label.remove();
      }
    });

    const contentNodes = Array.from(section.children).filter((node) => node !== heading);
    for (const content of contentNodes) {
      if (!content.textContent?.trim()) continue;
      stripLeadingPrefixFromSubtree(content, headingKey);
      break;
    }
  });

  // 2. Inline <label> or <strong>/<b> ending with ":" followed by content repeating "<Label>:".
  body.querySelectorAll('label, strong, b').forEach((el) => {
    const raw = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (!raw) return;
    if (el.tagName !== 'LABEL' && !raw.endsWith(':')) return;
    const key = normalizeLabelKey(raw);
    if (!key) return;
    const prefixRe = new RegExp(`^(\\s*)${escapeRegExp(key)}\\s*:\\s*`, 'i');
    let next: ChildNode | null = el.nextSibling;
    while (next && next.nodeType === 3 && !(next.nodeValue || '').trim()) {
      next = next.nextSibling;
    }
    if (!next) return;
    if (next.nodeType === 3) {
      const val = next.nodeValue || '';
      if (prefixRe.test(val)) {
        next.nodeValue = val.replace(prefixRe, '$1');
      }
    } else if (next.nodeType === 1) {
      stripLeadingPrefixFromSubtree(next as Element, key);
    }
  });

  // 3. Back-to-back duplicated "<Label>: <Label>:" within a single text node.
  const doubledRe = /^(\s*)([A-Za-z][A-Za-z0-9 /&()-]{0,40})\s*:\s*\2\s*:\s*/i;
  const walker = doc.createTreeWalker(body, 4 /* NodeFilter.SHOW_TEXT */);
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (node.data && doubledRe.test(node.data)) {
      node.data = node.data.replace(doubledRe, '$1$2: ');
    }
  }
}

/**
 * Lays the printable document out in a hidden frame at the A4 content width and writes it as a PDF
 * with real text. `read` exists for tests.
 */
export async function renderPdf(
  html: string,
  {
    doc = document,
    read = readDocument,
    loadFonts = () => import(/* webpackMode: "eager" */ './pdfUnicodeFont').then(module => module.loadUnicodeFonts()),
  }: { doc?: Document; read?: (frameDoc: Document) => DocumentContent; loadFonts?: () => Promise<UnicodeFonts> } = {}
): Promise<Uint8Array> {
  // Same origin, so it can be read from here; no scripts run inside it.
  const { frame, attach, remove } = createHiddenLayoutFrame(doc, {
    title: 'Report to save as PDF',
    sandbox: 'allow-same-origin',
  });
  attach();
  try {
    const frameDoc = frame.contentDocument as Document;
    frameDoc.open();
    frameDoc.write(html);
    frameDoc.close();
    if (!frameDoc.querySelector('meta[name="viewport"]')) {
      const meta = frameDoc.createElement('meta');
      meta.setAttribute('name', 'viewport');
      meta.setAttribute('content', `width=${CONTENT_WIDTH_PX}, initial-scale=1`);
      (frameDoc.head ?? frameDoc.documentElement).appendChild(meta);
    }
    // The margins are the PDF page's; the body is the content box, locked to the A4 width.
    const root = frameDoc.documentElement;
    root.style.width = `${CONTENT_WIDTH_PX}px`;
    root.style.minWidth = `${CONTENT_WIDTH_PX}px`;
    frameDoc.body.style.margin = '0';
    frameDoc.body.style.background = '#ffffff';
    frameDoc.body.style.width = `${CONTENT_WIDTH_PX}px`;
    frameDoc.body.style.minWidth = `${CONTENT_WIDTH_PX}px`;
    // A picture or font that never loads must not leave "Preparing the PDF" up forever.
    await settleWithin(waitForImages(frameDoc), LOAD_TIMEOUT_MS);
    await settleWithin((frameDoc as Document & { fonts?: { ready?: Promise<unknown> } }).fonts?.ready, LOAD_TIMEOUT_MS);

    stripDuplicateLabelPrefixes(frameDoc);
    const content = read(frameDoc);
    const cuts = pageCuts(content.height, PAGE_CONTENT_HEIGHT_PX, content.breaks, content.keep);
    // The Unicode font is loaded only for a document with text the standard fonts cannot show.
    const fonts = content.runs.some(run => needsUnicodeFont(run.text)) ? await loadFonts() : undefined;
    return buildPdf(splitPages(content, cuts), fonts);
  } finally {
    remove();
  }
}

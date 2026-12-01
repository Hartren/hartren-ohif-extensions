/**
 * Text the standard PDF fonts cannot show (Cyrillic, Greek, ...) is
 * written in an embedded Noto Sans subset (OFL 1.1); a Latin-only PDF is unchanged. Synthetic text only.
 * The same checks as the standalone report editor's exportPdf.test.mjs.
 */
import {
  buildPdf,
  encodeWinAnsi,
  glyphsOf,
  needsUnicodeFont,
  renderPdf,
  toUnicodeCMap,
  unicodeFontCovers,
  type TextRun,
} from '../../../src/reporting/template/exportPdf';
import { loadUnicodeFonts } from '../../../src/reporting/template/pdfUnicodeFont';
import { NOTO_SANS_BOLD_BASE64, NOTO_SANS_REGULAR_BASE64 } from '../../../src/reporting/template/fonts/notoSans';

/** Windows (platform 3) name strings, OS/2 fsSelection and head macStyle of a base64 TrueType font. */
function fontInfo(base64: string) {
  const bytes = Uint8Array.from(Buffer.from(base64, 'base64'));
  const view = new DataView(bytes.buffer);
  const tables: Record<string, number> = {};
  for (let i = 0; i < view.getUint16(4); i += 1) {
    tables[String.fromCharCode(...Array.from(bytes.subarray(12 + i * 16, 16 + i * 16)))] = view.getUint32(12 + i * 16 + 8);
  }
  const at = tables.name;
  const strings = at + view.getUint16(at + 4);
  const names: Record<number, string> = {};
  for (let i = 0; i < view.getUint16(at + 2); i += 1) {
    const r = at + 6 + i * 12;
    if (view.getUint16(r) !== 3) continue;
    const offset = strings + view.getUint16(r + 10);
    let text = '';
    for (let c = 0; c < view.getUint16(r + 8); c += 2) text += String.fromCharCode(view.getUint16(offset + c));
    names[view.getUint16(r + 6)] = text;
  }
  return { names, fsSelection: view.getUint16(tables['OS/2'] + 62), macStyle: view.getUint16(tables.head + 44) };
}

const asText = (bytes: Uint8Array) => Array.from(bytes, b => String.fromCharCode(b)).join('');
const run = (text: string, extra: Partial<TextRun> = {}): TextRun => ({
  text, x: 0, y: 12, size: 16, family: 'serif', bold: false, italic: false, color: [28, 36, 48], scale: 100, letterSpacing: 0, ...extra,
});

describe('PDF export: non-Latin text', () => {
  it('keeps the WinAnsi path and tells which text needs the font', () => {
    expect(encodeWinAnsi('漢')).toBe('?');
    expect(needsUnicodeFont('Findings: 4.2 × 3.1 cm, ≥ 5, β-hCG, “quoted” — café')).toBe(false);
    expect(needsUnicodeFont('Why?')).toBe(false);
    expect(needsUnicodeFont('Привіт')).toBe(true);
    expect(needsUnicodeFont('Ελλάδα')).toBe(true);
  });

  it('does not embed the font for scripts it lacks (CJK, Arabic, Hebrew): they print ? either way', async () => {
    expect(needsUnicodeFont('漢字')).toBe(false);
    expect(needsUnicodeFont('مرحبا')).toBe(false);
    expect(needsUnicodeFont('שלום')).toBe(false);
    expect(needsUnicodeFont('Report 漢字 مرحبا שלום')).toBe(false);
    expect(needsUnicodeFont('Привіт 漢字')).toBe(true);
    const fonts = await loadUnicodeFonts();
    for (const face of [fonts.regular, fonts.bold]) {
      const differs: string[] = [];
      for (let code = 0xa0; code <= 0xffff; code += 1) {
        if (code >= 0xd800 && code <= 0xdfff) continue;
        if (unicodeFontCovers(code) !== face.glyphOf(code) > 0) differs.push(code.toString(16));
      }
      expect(differs).toEqual([]);
    }
    const loadFonts = jest.fn(async () => fonts);
    const doc = (runs: TextRun[]) => () => ({ runs, boxes: [], images: [], height: 100, breaks: [], keep: [] });
    const pdf = asText(await renderPdf('<p>x</p>', { read: doc([run('漢字 مرحبا שלום')]), loadFonts }));
    expect(loadFonts).not.toHaveBeenCalled();
    expect(pdf).not.toMatch(/FontFile2|Type0/);
  });

  it('names each bundled face for its weight', () => {
    const regular = fontInfo(NOTO_SANS_REGULAR_BASE64);
    const bold = fontInfo(NOTO_SANS_BOLD_BASE64);
    expect(regular.names[2]).toBe('Regular');
    expect(regular.names[6]).toBe('NotoSans-Regular');
    expect(bold.names[1]).toBe('Noto Sans');
    expect(bold.names[2]).toBe('Bold');
    expect(bold.names[4]).toBe('Noto Sans Bold');
    expect(bold.names[6]).toBe('NotoSans-Bold');
    expect(bold.names[3]).toMatch(/NotoSans-Bold$/);
    expect(bold.fsSelection & 0x60).toBe(0x20);
    expect(bold.macStyle & 1).toBe(1);
    expect(regular.fsSelection & 0x60).toBe(0x40);
  });

  it('writes a Latin-only letter exactly as without the font, with nothing embedded', async () => {
    const fonts = await loadUnicodeFonts();
    const pages = [{ runs: [run('Findings'), run('Impression ≥ 5 mm', { bold: true, y: 40, width: 200 })], boxes: [], images: [] }];
    expect(buildPdf(pages, fonts)).toEqual(buildPdf(pages));
    expect(asText(buildPdf(pages, fonts))).not.toMatch(/FontFile2|Type0/);
  });

  it('embeds a Type0 font with ToUnicode for Cyrillic, with no question marks', async () => {
    const fonts = await loadUnicodeFonts();
    const cyr = run('Техніка: КТ', { width: 90 });
    const out = asText(buildPdf([{ runs: [cyr, run('Висновок', { bold: true, y: 40, width: 70 }), run('Findings', { y: 70 })], boxes: [], images: [] }], fonts));
    expect(out).toMatch(/\/Subtype \/Type0 \/BaseFont \/HRTNRG\+NotoSans-Regular \/Encoding \/Identity-H/);
    expect(out).toMatch(/\/BaseFont \/HRTNBD\+NotoSans-Bold/);
    expect(out).toMatch(/\/CIDToGIDMap \/Identity/);
    expect(out).toMatch(/\/ToUnicode \d+ 0 R/);
    expect(out).toMatch(/\(Findings\) Tj/);
    expect(out).not.toMatch(/\(\?+[^)]*\) Tj/);
    const te = fonts.regular.glyphOf(0x0422);
    expect(out).toContain(`<${te.toString(16).padStart(4, '0')}> <0422>`);
    expect(out).toContain(`${te} [${fonts.regular.advance(te)}]`);
    expect(glyphsOf('漢', fonts.regular)).toEqual([fonts.regular.glyphOf(0x3f)]);
    expect(toUnicodeCMap(new Map([[5, 'Ж']]))).toContain('1 beginbfchar\n<0005> <0416>\nendbfchar');
  });

  it('subsets the font to the glyphs used, with a valid checksum', async () => {
    const fonts = await loadUnicodeFonts();
    const used = new Map<number, string>();
    const glyphs = glyphsOf('Привіт', fonts.regular, used);
    const sub = fonts.regular.subset(used.keys());
    const view = new DataView(sub.buffer, sub.byteOffset, sub.byteLength);
    const tables: Record<string, number> = {};
    for (let i = 0; i < view.getUint16(4); i += 1) {
      tables[String.fromCharCode(...Array.from(sub.subarray(12 + i * 16, 16 + i * 16)))] = view.getUint32(12 + i * 16 + 8);
    }
    const numGlyphs = view.getUint16(tables.maxp + 4);
    let nonEmpty = 0;
    for (let g = 0; g < numGlyphs; g += 1) {
      if (view.getUint32(tables.loca + (g + 1) * 4) > view.getUint32(tables.loca + g * 4)) nonEmpty += 1;
    }
    expect(nonEmpty).toBeLessThanOrEqual(new Set(glyphs).size + 5);
    expect(sub.length).toBeLessThan(12000);
    let sum = 0;
    for (let i = 0; i < sub.length; i += 4) sum = (sum + view.getUint32(i)) >>> 0;
    expect(sum).toBe(0xb1b0afba);
  });

  it('loads the font only for a document that needs it', async () => {
    const fonts = await loadUnicodeFonts();
    const loadFonts = jest.fn(async () => fonts);
    const doc = (runs: TextRun[]) => () => ({ runs, boxes: [], images: [], height: 100, breaks: [], keep: [] });
    await renderPdf('<p>x</p>', { read: doc([run('Findings')]), loadFonts });
    expect(loadFonts).not.toHaveBeenCalled();
    const pdf = asText(await renderPdf('<p>x</p>', { read: doc([run('Техніка', { width: 60 })]), loadFonts }));
    expect(loadFonts).toHaveBeenCalledTimes(1);
    expect(pdf).toContain('NotoSans-Regular');
  });
});

import {
  A4,
  MARGIN_PT,
  buildPdf,
  encodeWinAnsi,
  fontFamilyOf,
  listMarker,
  pageCuts,
  pageStream,
  parseColour,
  pdfString,
  readDocument,
  settleWithin,
  renderPdf,
  splitPages,
  type PageContent,
  type TextRun,
} from '../../../src/reporting/template/exportPdf';
import { exportFileName } from '../../../src/reporting/template/exportHtml';

/** The PDF as text, one character per byte, so offsets in it are byte offsets. */
const text = (pdf: Uint8Array) => Array.from(pdf, byte => String.fromCharCode(byte)).join('');

const run = (overrides: Partial<TextRun> = {}): TextRun => ({
  text: 'Findings',
  x: 0,
  y: 12,
  size: 16,
  family: 'serif',
  bold: false,
  italic: false,
  color: [28, 36, 48],
  scale: 100,
  letterSpacing: 0,
  ...overrides,
});

const page = (content: Partial<PageContent> = {}): PageContent => ({ runs: [], boxes: [], images: [], ...content });

describe('buildPdf', () => {
  it('is a PDF of A4 pages whose text is text, in the standard fonts', () => {
    const pdf = text(buildPdf([page({ runs: [run()] }), page({ runs: [run({ text: 'Impression', bold: true })] })]));
    expect(pdf.startsWith('%PDF-1.4\n')).toBe(true);
    expect(pdf.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(pdf).toMatch(/\/Type \/Pages \/Count 2 /);
    expect(pdf.match(/\/Type \/Page /g)).toHaveLength(2);
    expect(pdf).toContain(`/MediaBox [0 0 ${A4.width.toFixed(2)} ${A4.height.toFixed(2)}]`);
    expect(pdf).toContain('/BaseFont /Times-Roman /Encoding /WinAnsiEncoding');
    expect(pdf).toContain('/BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding');
    expect(pdf).toContain('(Findings) Tj');
    expect(pdf).toContain('(Impression) Tj');
    // No image of the letter, no embedded font.
    expect(pdf).not.toContain('/DCTDecode');
    expect(pdf).not.toContain('/FontFile');
  });

  it('has a cross-reference table that points at each object', () => {
    const pdf = text(buildPdf([page({ runs: [run()] })]));
    const startxref = Number(/startxref\n(\d+)/.exec(pdf)![1]);
    expect(pdf.slice(startxref, startxref + 4)).toBe('xref');
    const count = Number(/xref\n0 (\d+)/.exec(pdf)![1]);
    const entries = pdf.slice(startxref).split('\n').slice(3, 3 + count - 1);
    entries.forEach((entry, index) => {
      const offset = Number(entry.slice(0, 10));
      expect(pdf.slice(offset).startsWith(`${index + 1} 0 obj`)).toBe(true);
    });
    expect(pdf).toContain(`/Size ${count} /Root 1 0 R`);
  });

  it('keeps picture bytes as they are', () => {
    const jpeg = [0xff, 0xd8, 0x80, 0x00, 0xfe, 0xff, 0xd9];
    const pdf = buildPdf([page({ images: [{ x: 0, y: 0, width: 10, height: 10, jpeg: new Uint8Array(jpeg), widthPx: 20, heightPx: 20 }] })]);
    const at = text(pdf).indexOf('stream\n', text(pdf).indexOf('/DCTDecode')) + 'stream\n'.length;
    expect(Array.from(pdf.slice(at, at + jpeg.length))).toEqual(jpeg);
  });

  it('is still a valid one-page document when there is nothing to draw', () => {
    expect(text(buildPdf([]))).toMatch(/\/Count 1 /);
  });
});

describe('pageStream', () => {
  it('places text at its baseline inside the margins, with its font, size, colour and scaling', () => {
    const stream = pageStream(page({ runs: [run({ x: 96, y: 96, size: 16, bold: true, italic: true, scale: 98.5 })] }));
    const x = (MARGIN_PT + 72).toFixed(2).replace(/\.?0+$/, '');
    const y = (A4.height - MARGIN_PT - 72).toFixed(2).replace(/\.?0+$/, '');
    // Times-BoldItalic is the 8th font; 16px is 12pt.
    expect(stream).toContain(`/F8 12 Tf 0.11 0.14 0.19 rg 98.5 Tz 0 Tc 1 0 0 1 ${x} ${y} Tm (Findings) Tj`);
  });

  it('writes letter-spacing so that Tz scaling does not scale it a second time', () => {
    // 2px is 1.5pt; at 75% horizontal scaling the PDF must ask for 2pt so it shows as 1.5pt.
    expect(pageStream(page({ runs: [run({ scale: 75, letterSpacing: 2 })] }))).toContain('75 Tz 2 Tc');
    expect(pageStream(page({ runs: [run({ scale: 100, letterSpacing: 2 })] }))).toContain('100 Tz 1.5 Tc');
  });

  it('clips each page to its content area, so nothing is drawn into the margins', () => {
    const stream = pageStream(page({ runs: [run()] }));
    const m = MARGIN_PT.toFixed(2).replace(/\.?0+$/, '');
    expect(stream.startsWith(`q ${m} ${m} `)).toBe(true);
    expect(stream).toMatch(/ re W n\n/);
    expect(stream.endsWith('\nQ')).toBe(true);
  });

  it('draws boxes as filled rectangles', () => {
    const stream = pageStream(page({ boxes: [{ x: 0, y: 0, width: 96, height: 4, color: [255, 0, 0] }] }));
    expect(stream).toContain(`1 0 0 rg ${MARGIN_PT.toFixed(2).replace(/\.?0+$/, '')}`);
    expect(stream).toMatch(/ 72 3 re f$/m);
  });
});

describe('text encoding', () => {
  it('writes WinAnsi and substitutes what the standard fonts lack', () => {
    expect(encodeWinAnsi('4.2 × 3.1 cm, 38 °C')).toBe('4.2 \xD7 3.1 cm, 38 \xB0C');
    expect(encodeWinAnsi('“a” – b — c • d')).toBe('\x93a\x94 \x96 b \x97 c \x95 d');
    expect(encodeWinAnsi('≥ 5, ≤ 2, SpO₂')).toBe('>= 5, <= 2, SpO2');
    expect(encodeWinAnsi('漢')).toBe('?');
  });

  it('keeps the symbols medical reports use', () => {
    expect(encodeWinAnsi('β-hCG 5 μg/L, α-fetoprotein, γ-GT, δ, ΔT')).toBe('beta-hCG 5 \xB5g/L, alpha-fetoprotein, gamma-GT, delta, DeltaT');
    expect(encodeWinAnsi('± 2 mm, ≤ 3, ≥ 4, 37 °C, 2 × 3 cm, 5 µg')).toBe('\xB1 2 mm, <= 3, >= 4, 37 \xB0C, 2 \xD7 3 cm, 5 \xB5g');
    expect(encodeWinAnsi('A → B, ↑ ALT, ↓ Hb, ℃, Ω, ∼5, ⩽ 1, ✓')).toBe('A -> B, up ALT, down Hb, \xB0C, Ohm, ~5, <= 1, yes');
    // None of the common ones fall through to '?'.
    expect(encodeWinAnsi('μαβγδΔ±≤≥°×→↑↓≈−–—‰½¼¾²³¹')).not.toContain('?');
  });

  it('escapes PDF string syntax and keeps the file ASCII', () => {
    expect(pdfString('a (b) \\c')).toBe('(a \\(b\\) \\\\c)');
    expect(pdfString('\xD7')).toBe('(\\327)');
  });
});

describe('reading styles', () => {
  it('maps CSS font families to the standard fonts', () => {
    expect(fontFamilyOf('"Palatino Linotype", Palatino, Georgia, serif')).toBe('serif');
    expect(fontFamilyOf('Roboto, "Segoe UI", Helvetica, Arial, sans-serif')).toBe('sans');
    expect(fontFamilyOf('ui-monospace, Menlo, monospace')).toBe('mono');
    expect(fontFamilyOf('Unknown')).toBe('sans');
  });

  it('parses colours and blends translucent ones on white', () => {
    expect(parseColour('rgb(28, 36, 48)')).toEqual([28, 36, 48]);
    expect(parseColour('rgba(0, 0, 0, 0.5)')).toEqual([128, 128, 128]);
    expect(parseColour('rgba(0, 0, 0, 0)')).toBeNull();
    expect(parseColour('transparent')).toBeNull();
  });

  it('writes list markers', () => {
    expect(listMarker('disc', 1)).toBe('•');
    expect(listMarker('decimal', 3)).toBe('3.');
    expect(listMarker('lower-alpha', 2)).toBe('b.');
    expect(listMarker('upper-roman', 4)).toBe('IV.');
    expect(listMarker('none', 1)).toBeNull();
  });
});

describe('pages', () => {
  it('is one page when the document fits', () => {
    expect(pageCuts(500, 1000, [100, 400])).toEqual([500]);
  });

  it('cuts at the last line that ends in the lower part of the page, so no line is split', () => {
    expect(pageCuts(2500, 1000, [300, 700, 950, 1600, 1900, 2200])).toEqual([950, 1900, 2500]);
  });

  it('cuts at the page height when no line ends low enough on the page', () => {
    expect(pageCuts(2500, 1000, [100, 300])).toEqual([1000, 2000, 2500]);
  });

  it('never cuts through a picture or a line: it moves to the next page', () => {
    // A picture from 850 to 1150 crosses the page height (1000) and no boundary is low enough on page 1
    // except one inside the picture.
    expect(pageCuts(2000, 1000, [300, 1100, 1150], [[850, 1150]])).toEqual([850, 1850, 2000]);
    // A line from 990 to 1010 straddles the page height: cut above it.
    expect(pageCuts(1500, 1000, [100], [[990, 1010]])).toEqual([990, 1500]);
  });

  it('cuts a picture taller than a page, since it cannot be moved whole', () => {
    expect(pageCuts(2500, 1000, [], [[100, 1400]])).toEqual([1000, 2000, 2500]);
  });

  it('keeps a picture whole on the page it starts on', () => {
    const image = { x: 0, y: 850, width: 10, height: 300, jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), widthPx: 10, heightPx: 10 };
    const cuts = pageCuts(2000, 1000, [1150], [[850, 1150]]);
    const pages = splitPages(page({ images: [image] }), cuts);
    expect(pages[1].images).toEqual([expect.objectContaining({ y: 0, height: 300 })]);
    expect(pages[0].images).toEqual([]);
  });

  it('puts each line on the page it starts on and clips boxes to each page', () => {
    const pages = splitPages(
      page({
        runs: [run({ y: 100 }), run({ text: 'Second', y: 1100 })],
        boxes: [{ x: 0, y: 900, width: 10, height: 200, color: [0, 0, 0] }],
      }),
      [1000, 1500]
    );
    expect(pages[0].runs.map(r => r.text)).toEqual(['Findings']);
    expect(pages[1].runs).toEqual([expect.objectContaining({ text: 'Second', y: 100 })]);
    expect(pages[0].boxes).toEqual([expect.objectContaining({ y: 900, height: 100 })]);
    expect(pages[1].boxes).toEqual([expect.objectContaining({ y: 0, height: 100 })]);
  });
});

describe('readDocument', () => {
  const at = (rects: Record<string, [number, number, number, number]>) =>
    jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const [x, y, width, height] = rects[(this as HTMLElement).id] ?? [0, 0, 0, 0];
      return { x, y, left: x, top: y, width, height, right: x + width, bottom: y + height, toJSON: () => ({}) } as DOMRect;
    });

  afterEach(() => {
    jest.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('draws a white background over a coloured one, and leaves white on the white page out', () => {
    document.body.innerHTML =
      '<div id="shade" style="background: rgb(241, 236, 227)"><div id="cell" style="background: rgb(255, 255, 255)"></div></div>' +
      '<div id="plain" style="background: rgb(255, 255, 255)"></div>';
    at({ shade: [0, 0, 200, 100], cell: [10, 10, 50, 20], plain: [0, 120, 200, 40] });
    const { boxes } = readDocument(document, () => null);
    expect(boxes).toEqual([
      expect.objectContaining({ x: 0, y: 0, color: [241, 236, 227] }),
      expect.objectContaining({ x: 10, y: 10, color: [255, 255, 255] }),
    ]);
  });

  it('reads each ancestor background once, however many white boxes sit inside it', () => {
    const cells = Array.from({ length: 20 }, (_, i) => `<i id="c${i}" style="display:block;background: rgb(255, 255, 255)"></i>`).join('');
    document.body.innerHTML = `<div id="shade" style="background: rgb(241, 236, 227)"><div id="row">${cells}</div></div>`;
    const rects: Record<string, [number, number, number, number]> = { shade: [0, 0, 200, 400], row: [0, 0, 200, 400] };
    for (let i = 0; i < 20; i += 1) rects[`c${i}`] = [0, i * 20, 200, 20];
    at(rects);
    const spy = jest.spyOn(window, 'getComputedStyle');
    const { boxes } = readDocument(document, () => null);
    expect(boxes.filter(box => box.color[0] === 255)).toHaveLength(20);
    const rowReads = spy.mock.calls.filter(([element]) => (element as HTMLElement).id === 'row').length;
    // Once for the row's own box, once as the cells' parent.
    expect(rowReads).toBe(2);
  });
});

describe('settleWithin', () => {
  it('resolves when the work settles, or at the time limit if it never does', async () => {
    jest.useFakeTimers();
    try {
      let done = false;
      settleWithin(new Promise(() => undefined), 10000).then(() => (done = true));
      await Promise.resolve();
      expect(done).toBe(false);
      jest.advanceTimersByTime(10000);
      await Promise.resolve();
      expect(done).toBe(true);
      await expect(settleWithin(Promise.reject(new Error('x')), 10)).resolves.toBeUndefined();
      await expect(settleWithin(undefined, 10)).resolves.toBeUndefined();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('exportFileName', () => {
  it('names a PDF the same way as the HTML file', () => {
    const now = new Date(2026, 2, 2, 9, 5);
    expect(exportFileName(now, 'pdf')).toBe(exportFileName(now).replace(/\.html$/, '.pdf'));
  });
});

describe('renderPdf', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('lays the letter out in a sandboxed frame where no script runs, and removes the frame after', async () => {
    let seen: { sandbox: string | null; text: string } | null = null;
    const read = (frameDoc: Document) => {
      const frame = document.querySelector('iframe') as HTMLIFrameElement;
      const host = frame.parentElement as HTMLElement;
      seen = { sandbox: frame.getAttribute('sandbox'), text: frameDoc.body.textContent ?? '' };
      expect(frame.style.width).toBe('658px');
      expect(frame.style.minWidth).toBe('658px');
      expect(host.getAttribute('data-export-frame-host')).toBe('');
      expect(host.style.opacity).toBe('0');
      expect(host.style.overflow).toBe('hidden');
      expect(host.style.clipPath).toBe('inset(0)');
      expect(host.style.width).toBe('100%');
      expect(host.style.maxWidth).toBe('100%');
      expect(host.style.position).toBe('fixed');
      expect(frame.style.left).toBe('0px');
      expect(frameDoc.body.style.width).toBe('658px');
      expect(frameDoc.documentElement.style.width).toBe('658px');
      expect(frameDoc.querySelector('meta[name="viewport"]')?.getAttribute('content')).toBe('width=658, initial-scale=1');
      return { runs: [run()], boxes: [], images: [], breaks: [], height: 100 };
    };

    const pdf = text(await renderPdf('<p>Findings</p>', { read }));
    // Same origin so it can be read from here; no allow-scripts, so the letter cannot run any.
    expect(seen).toEqual({ sandbox: 'allow-same-origin', text: 'Findings' });
    expect(pdf).toContain('(Findings) Tj');
    expect(document.querySelector('iframe')).toBeNull();
  });
});

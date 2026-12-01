import { buildExportHtml, embedImages, exportFileName, printHtml, saveBlob, SAVE_BLOB_REVOKE_MS } from '../../../src/reporting/template/exportHtml';
import { CONTENT_WIDTH_PX } from '../../../src/reporting/template/exportPdf';
import { isPhoneOrTablet } from '../../../src/reporting/template/saveAndPrint';

const STORED = '/api/StructuredReport/Image?session=s&structuredReportId=r&itemId=IMG1';
const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');

describe('buildExportHtml', () => {
  describe('empty optional fields', () => {
    const letter = (indication: string, history: string, impression: string) =>
      `<section data-section-name="ClinicalInfo" data-section-required="false"><h4>Indication</h4>` +
      `<p><label for="Ind">Indication</label><input type="text" id="Ind" data-field-type="TEXT" data-field-required="false" value="${indication}"></p>` +
      `<p><label for="Hx">History</label><input type="text" id="Hx" data-field-type="TEXT" data-field-required="false" value="${history}"></p></section>` +
      `<section data-section-name="Technique" data-section-required="false"><h4>Technique</h4>` +
      `<div id="Tech" data-field-type="GENERATIVE" data-field-required="false"><div data-generative>[Technique]</div></div></section>` +
      `<section data-section-name="Impression" data-section-required="true"><h4>Impression</h4>` +
      `<div id="Imp" data-field-type="GENERATIVE" data-field-required="true"><div data-generative>${impression}</div></div></section>`;

    it('leaves out an empty optional field with its label, and keeps a filled one', () => {
      const doc = parse(buildExportHtml(letter('Synthetic cough', '  ', 'No acute finding.')));
      expect(doc.body.textContent).toContain('Synthetic cough');
      expect(doc.body.textContent).not.toContain('History');
    });

    it('leaves out a section whose fields are all empty optional fields, heading too (a leftover placeholder is empty)', () => {
      const doc = parse(buildExportHtml(letter('Synthetic cough', '', 'No acute finding.')));
      expect(doc.querySelector('[data-section-name="Technique"]')).toBeNull();
      expect(doc.body.textContent).not.toContain('Technique');
    });

    it('keeps an empty required field and its section', () => {
      const doc = parse(buildExportHtml(letter('', '', '')));
      expect(doc.querySelector('[data-section-name="Impression"]')).not.toBeNull();
      expect(doc.body.textContent).toContain('Impression');
      expect(doc.querySelector('[data-section-name="ClinicalInfo"]')).toBeNull();
    });

    it('typed words such as Not provided are a value', () => {
      const doc = parse(buildExportHtml(letter('Not provided', 'None', 'x')));
      expect(doc.body.textContent).toContain('Not provided');
      expect(doc.body.textContent).toContain('None');
    });
  });

  it('is a complete document with a charset and its own style', () => {
    const html = buildExportHtml('<section><h4>Findings</h4><p>Normal.</p></section>');
    const doc = parse(html);
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(doc.querySelector('meta[charset="utf-8"]')).not.toBeNull();
    expect(doc.querySelector('meta[name="viewport"]')?.getAttribute('content')).toBe(`width=${CONTENT_WIDTH_PX}, initial-scale=1`);
    expect(doc.querySelector('style')!.textContent).toContain('Palatino');
    expect(doc.querySelector('style')!.textContent).toContain('@media print');
    expect(doc.querySelector('style')!.textContent).toContain('@page');
    expect(doc.querySelector('style')!.textContent).toContain('size: A4');
    expect(doc.querySelector('style')!.textContent).toContain('img { max-width: 100%;');
    expect(doc.querySelector('style')!.textContent).not.toContain('max-width: 180px');
  });

  it('keeps symbols as they are written', () => {
    const doc = parse(buildExportHtml('<p>Liver 16 µm × 4 ≥ 3 °C</p>'));
    expect(doc.body.textContent).toBe('Liver 16 µm × 4 ≥ 3 °C');
  });

  it('shows the study line', () => {
    const doc = parse(buildExportHtml('<div class="mast"><b>DOE, JANE · P-001</b></div><section><h4>A</h4></section>'));
    expect(doc.querySelector('.mast')!.textContent).toBe('DOE, JANE · P-001');
  });

  it('keeps placed pictures, without the editor hooks', () => {
    const html = buildExportHtml(
      '<section><img class="rr-placed-image" data-report-item="IMG1" data-image-src="x" src="data:image/png;base64,AAAA" alt="Key image"></section>'
    );
    const image = parse(html).querySelector('img')!;
    expect(image.getAttribute('src')).toBe('data:image/png;base64,AAAA');
    expect(image.hasAttribute('data-report-item')).toBe(false);
    expect(image.hasAttribute('data-image-src')).toBe(false);
    expect(image.hasAttribute('class')).toBe(false);
  });

  it('keeps no script, handler or editor attribute', () => {
    const html = buildExportHtml(
      '<p onclick="x()" contenteditable="true" spellcheck="true">Hi</p><script>alert(1)</script><img src=x onerror="alert(1)">'
    );
    expect(html).not.toMatch(/onclick|onerror|<script|contenteditable|spellcheck/);
  });

  it('strips hidden instruction and template guides, and keeps the findings text', () => {
    const instruction = 'SYNTHETIC_INSTRUCTION_DO_NOT_PRINT';
    const html = buildExportHtml(
      `<section><h4>Findings</h4>` +
        `<div data-field-name="Findings"><div data-generative><p>Liver is normal.</p></div>` +
        `<div data-personalize>${instruction}</div>` +
        `<div data-template>Original field template</div></div></section>`
    );
    const doc = parse(html);
    expect(doc.body.textContent).toContain('Liver is normal.');
    expect(doc.body.textContent).not.toContain(instruction);
    expect(doc.body.textContent).not.toContain('Original field template');
    expect(html).not.toMatch(/data-personalize|data-template|SYNTHETIC_INSTRUCTION_DO_NOT_PRINT/);
  });
});

describe('embedImages', () => {
  const png = () => new Blob([Uint8Array.from([137, 80, 78, 71])], { type: 'image/png' });

  it('puts a stored picture into the file as a data URL', async () => {
    const load = jest.fn(async () => png());
    const out = await embedImages(`<html><body><img src="${STORED.replace(/&/g, '&amp;')}"></body></html>`, load);
    expect(load).toHaveBeenCalledWith(STORED, 'IMG1');
    expect(parse(out).querySelector('img')!.getAttribute('src')).toMatch(/^data:image\/png;base64,/);
  });

  it('leaves pictures that are already inside the file, and web pictures, alone', async () => {
    const load = jest.fn(async () => png());
    const html = '<html><body><img src="data:image/png;base64,AAAA"><img src="https://x.test/a.png"></body></html>';
    expect(await embedImages(html, load)).toBe(html);
    expect(load).not.toHaveBeenCalled();
  });

  it('says so when a picture cannot be loaded, instead of leaving a broken box', async () => {
    const out = await embedImages(`<html><body><img src="${STORED.replace(/&/g, '&amp;')}"><p>after</p></body></html>`, async () => null);
    const doc = parse(out);
    expect(doc.querySelector('img')).toBeNull();
    expect(doc.body.textContent).toContain('[Image unavailable]');
    expect(doc.body.textContent).toContain('after');
  });

  it('treats a failing load the same as a missing picture', async () => {
    const out = await embedImages(`<html><body><img src="${STORED.replace(/&/g, '&amp;')}"></body></html>`, async () => {
      throw new Error('offline');
    });
    expect(parse(out).body.textContent).toContain('[Image unavailable]');
  });
});

describe('exportFileName', () => {
  it('is dated and holds nothing about the patient', () => {
    expect(exportFileName(new Date(2026, 9, 4, 8, 5))).toBe('Report-2026-10-04-0805.html');
  });
});

const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const MAC_SAFARI_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';

const tick = (ms = 5) => new Promise(resolve => setTimeout(resolve, ms));

/** Spec: window.open(..., 'noopener') always returns null, even when the tab opened. */
function fakeOpen() {
  const calls: Array<{ url: string; target: string | undefined; features: string | undefined }> = [];
  const windows: Array<{ closed: boolean; opener: Window | null }> = [];
  const spy = jest.spyOn(window, 'open').mockImplementation((url?: string | URL, target?: string, features?: string) => {
    calls.push({ url: String(url), target, features });
    if (typeof features === 'string' && /(?:^|,)\s*noopener\s*(?:,|$)/.test(features)) {
      return null;
    }
    const opened = { closed: false, opener: window as unknown as Window | null };
    windows.push(opened);
    return opened as unknown as Window;
  });
  return { spy, calls, windows };
}

function mockMatchMedia(coarse: boolean) {
  const media = (query: string) =>
    ({
      matches: query.includes('pointer: coarse') ? coarse : false,
      media: query,
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() {
        return false;
      },
    }) as unknown as MediaQueryList;
  const original = window.matchMedia;
  Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: media });
  return {
    mockRestore() {
      if (original) {
        Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: original });
      } else {
        delete (window as { matchMedia?: typeof media }).matchMedia;
      }
    },
  };
}

function mockPrintView(print: () => void, focus: () => void) {
  const listeners: Record<string, EventListener> = {};
  return {
    print,
    focus,
    addEventListener: (name: string, fn: EventListener) => {
      listeners[name] = fn;
    },
    removeEventListener: (name: string, fn: EventListener) => {
      if (listeners[name] === fn) {
        delete listeners[name];
      }
    },
    listeners,
  };
}

describe('printHtml', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    jest.restoreAllMocks();
  });

  function framePrinting(options: { desktopCleanupMs?: number; fallbackMs?: number; focusGraceMs?: number } = { desktopCleanupMs: 0, fallbackMs: 0 }) {
    const print = jest.fn();
    const focus = jest.fn();
    const promise = printHtml('<p>Report</p>', document, options);
    const frame = document.querySelector('iframe') as HTMLIFrameElement;
    return { promise, frame, print, focus };
  }

  it('prints the document in a clipped host at the A4 width, and removes the frame after a desktop delay', async () => {
    const { promise, frame, print, focus } = framePrinting();
    expect(frame.getAttribute('srcdoc')).toBe('<p>Report</p>');
    expect(frame.getAttribute('aria-hidden')).toBe('true');
    expect(frame.style.width).toBe(`${CONTENT_WIDTH_PX}px`);
    expect(frame.style.minWidth).toBe(`${CONTENT_WIDTH_PX}px`);
    const host = frame.parentElement as HTMLElement;
    expect(host.getAttribute('data-export-frame-host')).toBe('');
    expect(host.style.overflow).toBe('hidden');
    expect(host.style.maxWidth).toBe('100%');
    expect(host.style.clipPath).toBe('inset(0)');
    expect(frame.getAttribute('sandbox')).toBe('allow-same-origin allow-modals');
    expect(typeof frame.onload).toBe('function');

    Object.defineProperty(frame, 'contentWindow', { value: mockPrintView(print, focus) });
    frame.onload!(new Event('load'));
    await promise;
    expect(focus).toHaveBeenCalledTimes(1);
    expect(print).toHaveBeenCalledTimes(1);
    await tick();
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('gives the frame its report before inserting it, so it loads once, with the report', async () => {
    const inserted: Array<{ srcdoc: string | null; onload: string; sandbox: string | null; host: string | null }> = [];
    const append = jest.spyOn(document.body, 'appendChild').mockImplementation(function (this: HTMLElement, node: Node) {
      const el = node as HTMLElement;
      const frame = (el.tagName === 'IFRAME' ? el : el.querySelector('iframe')) as HTMLIFrameElement;
      inserted.push({
        srcdoc: frame?.getAttribute('srcdoc') ?? null,
        onload: typeof frame?.onload,
        sandbox: frame?.getAttribute('sandbox') ?? null,
        host: el.getAttribute('data-export-frame-host'),
      });
      return HTMLElement.prototype.appendChild.call(this, node);
    });
    try {
      const { promise, frame, print, focus } = framePrinting();
      expect(inserted).toEqual([
        { srcdoc: '<p>Report</p>', onload: 'function', sandbox: 'allow-same-origin allow-modals', host: '' },
      ]);
      Object.defineProperty(frame, 'contentWindow', { value: mockPrintView(print, focus) });
      frame.onload!(new Event('load'));
      frame.onload!(new Event('load'));
      await promise;
      expect(print).toHaveBeenCalledTimes(1);
    } finally {
      append.mockRestore();
    }
  });

  it('fails, and still cleans up, when the browser cannot print', async () => {
    const { promise, frame, focus } = framePrinting();
    Object.defineProperty(frame, 'contentWindow', {
      value: mockPrintView(() => {
        throw new Error('blocked');
      }, focus),
    });
    frame.onload!(new Event('load'));
    await expect(promise).rejects.toThrow('blocked');
    await tick();
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('fails when the frame has no window', async () => {
    const { promise, frame } = framePrinting();
    Object.defineProperty(frame, 'contentWindow', { value: null });
    frame.onload!(new Event('load'));
    await expect(promise).rejects.toThrow(/could not be opened/);
  });

  it('on iOS keeps the frame after print(), ignores an immediate focus, then removes it on a later focus', async () => {
    const ua = jest.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(IPHONE_UA);
    const print = jest.fn();
    const focus = jest.fn();
    try {
      const promise = printHtml('<p>Report</p>', document, { fallbackMs: 60_000, focusGraceMs: 40 });
      const frame = document.querySelector('iframe') as HTMLIFrameElement;
      Object.defineProperty(frame, 'contentWindow', { value: mockPrintView(print, focus) });
      frame.onload!(new Event('load'));
      await promise;
      expect(print).toHaveBeenCalledTimes(1);
      expect(document.querySelector('iframe')).toBe(frame);
      window.dispatchEvent(new Event('focus'));
      await tick();
      expect(document.querySelector('iframe')).toBe(frame);
      await tick(50);
      window.dispatchEvent(new Event('focus'));
      await tick();
      expect(document.querySelector('iframe')).toBeNull();
    } finally {
      ua.mockRestore();
    }
  });

  it('on Android keeps the frame after print() and removes it on afterprint once the grace has passed', async () => {
    const ua = jest.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(ANDROID_UA);
    const print = jest.fn();
    const focus = jest.fn();
    try {
      const promise = printHtml('<p>Report</p>', document, { fallbackMs: 60_000, focusGraceMs: 0 });
      const frame = document.querySelector('iframe') as HTMLIFrameElement;
      const view = mockPrintView(print, focus);
      Object.defineProperty(frame, 'contentWindow', { value: view });
      frame.onload!(new Event('load'));
      await promise;
      expect(print).toHaveBeenCalledTimes(1);
      expect(document.querySelector('iframe')).toBe(frame);
      (view.listeners.afterprint as () => void)();
      await tick();
      expect(document.querySelector('iframe')).toBeNull();
    } finally {
      ua.mockRestore();
    }
  });

  it('on iOS and Android keeps the frame when print() fires afterprint and focus synchronously', async () => {
    for (const uaValue of [IPHONE_UA, ANDROID_UA]) {
      document.body.innerHTML = '';
      const ua = jest.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(uaValue);
      try {
        const promise = printHtml('<p>Report</p>', document); // default 1s grace
        const frame = document.querySelector('iframe') as HTMLIFrameElement;
        const view = mockPrintView(() => {}, () => {});
        view.print = () => {
          (view.listeners.afterprint as () => void)();
          window.dispatchEvent(new Event('focus'));
        };
        Object.defineProperty(frame, 'contentWindow', { value: view });
        frame.onload!(new Event('load'));
        await promise;
        expect(document.querySelector('iframe')).toBe(frame);
      } finally {
        ua.mockRestore();
      }
    }
  });

  it('on desktop waits at least 1s after print() before removing the frame'
, async () => {
    const { promise, frame, print, focus } = framePrinting({ desktopCleanupMs: 40, fallbackMs: 60_000 });
    Object.defineProperty(frame, 'contentWindow', { value: mockPrintView(print, focus) });
    frame.onload!(new Event('load'));
    await promise;
    expect(document.querySelector('iframe')).toBe(frame);
    await tick();
    expect(document.querySelector('iframe')).toBe(frame);
    await tick(50);
    expect(document.querySelector('iframe')).toBeNull();
  });
});

describe('saveBlob', () => {
  beforeEach(() => {
    if (typeof URL.createObjectURL !== 'function') {
      URL.createObjectURL = () => 'blob:test';
    }
    if (typeof URL.revokeObjectURL !== 'function') {
      URL.revokeObjectURL = () => undefined;
    }
  });
  afterEach(() => {
    document.body.innerHTML = '';
    jest.restoreAllMocks();
  });

  const iPhoneNav = (extra: object = {}) =>
    ({
      userAgent: IPHONE_UA,
      platform: 'iPhone',
      maxTouchPoints: 5,
      ...extra,
    }) as unknown as Navigator;

  it('shares a File on a phone when the browser can', async () => {
    const share = jest.fn(async () => undefined);
    const canShare = jest.fn(() => true);
    const create = jest.spyOn(URL, 'createObjectURL');
    await expect(saveBlob(new Blob(['hi'], { type: 'application/pdf' }), 'Report.pdf', iPhoneNav({ canShare, share }), document)).resolves.toBe(
      'shared'
    );
    expect(canShare).toHaveBeenCalled();
    expect(share).toHaveBeenCalledTimes(1);
    const shared = share.mock.calls[0][0] as ShareData;
    expect(shared.files?.[0]).toBeInstanceOf(File);
    expect(shared.files?.[0].name).toBe('Report.pdf');
    expect(create).not.toHaveBeenCalled();
  });

  it('stops when the user cancels the share sheet', async () => {
    const err = Object.assign(new Error('cancel'), { name: 'AbortError' });
    const share = jest.fn(async () => {
      throw err;
    });
    const create = jest.spyOn(URL, 'createObjectURL');
    await expect(saveBlob(new Blob(['x'], { type: 'application/pdf' }), 'Report.pdf', iPhoneNav({ canShare: () => true, share }), document)).resolves.toBe(
      'cancelled'
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('falls back to a download when canShare returns false', async () => {
    const share = jest.fn();
    const create = jest.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
    const open = fakeOpen();
    await expect(
      saveBlob(new Blob(['x'], { type: 'application/pdf' }), 'Report.pdf', iPhoneNav({ canShare: () => false, share }), document)
    ).resolves.toBe('downloaded');
    expect(share).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalled();
    expect(open.calls.length).toBe(1);
    expect(open.calls[0].features).toBeUndefined();
    expect(open.windows[0].opener).toBeNull();
    open.spy.mockRestore();
  });

  it('keeps a plain download on desktop even when canShare is true', async () => {
    expect(isPhoneOrTablet({ userAgent: MAC_SAFARI_UA, platform: 'MacIntel', maxTouchPoints: 0 })).toBe(false);
    const share = jest.fn(async () => undefined);
    const canShare = jest.fn(() => true);
    const create = jest.spyOn(URL, 'createObjectURL').mockReturnValue('blob:desk');
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const nav = { userAgent: MAC_SAFARI_UA, platform: 'MacIntel', maxTouchPoints: 0, canShare, share } as unknown as Navigator;
    await expect(saveBlob(new Blob(['x'], { type: 'application/pdf' }), 'Report.pdf', nav, document)).resolves.toBe('downloaded');
    expect(share).not.toHaveBeenCalled();
    expect(click).toHaveBeenCalled();
  });

  it('falls back to a download when share is not available', async () => {
    const create = jest.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
    const revoke = jest.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    await expect(saveBlob(new Blob(['x'], { type: 'application/pdf' }), 'Report.pdf')).resolves.toBe('downloaded');
    expect(create).toHaveBeenCalled();
    expect(click).toHaveBeenCalled();
    await new Promise(resolve => setTimeout(resolve, 1100));
    expect(revoke).toHaveBeenCalledWith('blob:test');
  });

  it('shows a Save button when share is refused after an async build, and only then shares', async () => {
    const share = jest
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('activation gone'), { name: 'NotAllowedError' }))
      .mockResolvedValueOnce(undefined);
    const pending = saveBlob(new Blob(['x'], { type: 'application/pdf' }), 'Report.pdf', iPhoneNav({ canShare: () => true, share }), document);
    await tick();
    const bar = document.querySelector('[data-hartren-save-ready]') as HTMLElement;
    expect(bar).not.toBeNull();
    const save = Array.from(bar.querySelectorAll('button')).find(b => b.textContent === 'PDF ready — Save') as HTMLButtonElement;
    expect(save).toBeTruthy();
    let settled: string | undefined;
    void pending.then(value => {
      settled = value;
    });
    await tick();
    expect(settled).toBeUndefined();
    save.click();
    await expect(pending).resolves.toBe('shared');
    expect(share).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[data-hartren-save-ready]')).toBeNull();
  });

  it('returns cancelled when the user dismisses the Save button, and never reports a save', async () => {
    const share = jest.fn(async () => {
      throw Object.assign(new Error('activation gone'), { name: 'NotAllowedError' });
    });
    const pending = saveBlob(new Blob(['x'], { type: 'application/pdf' }), 'Report.pdf', iPhoneNav({ canShare: () => true, share }), document);
    await tick();
    const dismiss = document.querySelector('[data-hartren-save-ready] button[aria-label="Dismiss save"]') as HTMLButtonElement;
    dismiss.click();
    await expect(pending).resolves.toBe('cancelled');
    expect(document.querySelector('[data-hartren-save-ready]')).toBeNull();
  });

  it('focuses the Save button, and a second save cancels the first waiting promise', async () => {
    const share = jest.fn(async () => {
      throw Object.assign(new Error('activation gone'), { name: 'NotAllowedError' });
    });
    const first = saveBlob(new Blob(['x'], { type: 'application/pdf' }), 'Report.pdf', iPhoneNav({ canShare: () => true, share }), document);
    await tick();
    const firstBar = document.querySelector('[data-hartren-save-ready]') as HTMLElement;
    const save = Array.from(firstBar.querySelectorAll('button')).find(b => b.textContent === 'PDF ready — Save') as HTMLButtonElement;
    expect(document.activeElement).toBe(save);
    const second = saveBlob(new Blob(['y'], { type: 'application/pdf' }), 'Report.pdf', iPhoneNav({ canShare: () => true, share }), document);
    await tick();
    await expect(first).resolves.toBe('cancelled');
    expect(document.querySelectorAll('[data-hartren-save-ready]')).toHaveLength(1);
    const dismiss = document.querySelector('[data-hartren-save-ready] button[aria-label="Dismiss save"]') as HTMLButtonElement;
    dismiss.click();
    await expect(second).resolves.toBe('cancelled');
  });

  it('opens the blob in a new tab on iOS and does not revoke immediately', async () => {
    const create = jest.spyOn(URL, 'createObjectURL').mockReturnValue('blob:ios');
    const revoke = jest.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const open = fakeOpen();
    try {
      await expect(saveBlob(new Blob(['x'], { type: 'application/pdf' }), 'Report.pdf', iPhoneNav(), document)).resolves.toBe('downloaded');
      expect(open.calls).toEqual([{ url: 'blob:ios', target: '_blank', features: undefined }]);
      expect(open.windows[0].opener).toBeNull();
      expect(revoke).not.toHaveBeenCalled();
      await tick(20);
      expect(revoke).not.toHaveBeenCalled();
      expect(SAVE_BLOB_REVOKE_MS).toBe(60_000);
    } finally {
      open.spy.mockRestore();
    }
  });


  it('shows a Save button when window.open is blocked on iOS, and opens on a fresh tap', async () => {
    const create = jest.spyOn(URL, 'createObjectURL').mockReturnValue('blob:blocked');
    const open = fakeOpen();
    open.spy.mockImplementation((url?: string | URL, target?: string, features?: string) => {
      if (typeof features === 'string' && features.includes('noopener')) {
        return null;
      }
      if (open.calls.length === 0) {
        open.calls.push({ url: String(url), target, features });
        return null;
      }
      const opened = { closed: false, opener: window as unknown as Window | null };
      open.calls.push({ url: String(url), target, features });
      open.windows.push(opened);
      return opened as unknown as Window;
    });
    try {
      const pending = saveBlob(new Blob(['x'], { type: 'application/pdf' }), 'Report.pdf', iPhoneNav({ canShare: () => false }), document);
      await tick();
      const bar = document.querySelector('[data-hartren-save-ready]') as HTMLElement;
      expect(bar).not.toBeNull();
      const save = Array.from(bar.querySelectorAll('button')).find(b => b.textContent === 'PDF ready — Save') as HTMLButtonElement;
      let settled: string | undefined;
      void pending.then(value => {
        settled = value;
      });
      await tick();
      expect(settled).toBeUndefined();
      save.click();
      await expect(pending).resolves.toBe('downloaded');
      expect(open.calls).toHaveLength(2);
      expect(open.calls.every(call => call.features !== 'noopener')).toBe(true);
      expect(open.windows[0].opener).toBeNull();
      expect(document.querySelector('[data-hartren-save-ready]')).toBeNull();
    } finally {
      create.mockRestore();
      open.spy.mockRestore();
    }
  });
});

describe('isPhoneOrTablet', () => {
  const CRIOS =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0.6099.119 Mobile/15E148 Safari/604.1';
  const WINDOWS_CHROME =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
  const CHROMEOS =
    'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

  it('is true for iPhone, CriOS, iPadOS, and Android, and false on desktop browsers', () => {
    expect(isPhoneOrTablet({ userAgent: IPHONE_UA, platform: 'iPhone', maxTouchPoints: 5 })).toBe(true);
    expect(isPhoneOrTablet({ userAgent: CRIOS, platform: 'iPhone', maxTouchPoints: 5 })).toBe(true);
    expect(isPhoneOrTablet({ userAgent: MAC_SAFARI_UA, platform: 'MacIntel', maxTouchPoints: 5 })).toBe(true);
    expect(isPhoneOrTablet({ userAgent: ANDROID_UA, platform: 'Linux armv8l', maxTouchPoints: 5 })).toBe(true);
    expect(isPhoneOrTablet({ userAgent: MAC_SAFARI_UA, platform: 'MacIntel', maxTouchPoints: 0 })).toBe(false);
    expect(isPhoneOrTablet({ userAgent: WINDOWS_CHROME, platform: 'Win32', maxTouchPoints: 0 })).toBe(false);
    expect(isPhoneOrTablet({ userAgent: CHROMEOS, platform: 'Linux x86_64', maxTouchPoints: 0 })).toBe(false);
  });

  it('treats an Android tablet in desktop-site mode as a phone, and not a Windows touch laptop', () => {
    const desktopSite = {
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      platform: 'Linux x86_64',
      maxTouchPoints: 5,
    };
    const touchLaptop = { userAgent: WINDOWS_CHROME, platform: 'Win32', maxTouchPoints: 5 };
    const coarse = mockMatchMedia(true);
    try {
      expect(isPhoneOrTablet(desktopSite)).toBe(true);
    } finally {
      coarse.mockRestore();
    }
    const fine = mockMatchMedia(false);
    try {
      expect(isPhoneOrTablet(desktopSite)).toBe(false);
      expect(isPhoneOrTablet(touchLaptop)).toBe(false);
    } finally {
      fine.mockRestore();
    }
  });
});

/**
 * "add image" keeps measurements and annotations (cornerstone's svg-layer) and drops every OHIF
 * overlay. The browser parts jsdom lacks (2D canvas, image loading, blob URLs) are faked; the real
 * thing is checked headless in Chromium (see the PR).
 */
import { captureActiveViewport } from '../../../src/reporting/assistant/captureViewport';
import { buildAnnotationSvg, findAnnotationLayer } from '../../../src/reporting/assistant/annotationLayer';
import { resetCineState } from '../../__mocks__/cornerstoneTools';

const SVG_NS = 'http://www.w3.org/2000/svg';
const PLAIN = 'data:image/jpeg;base64,PLAIN0';
const COMPOSED = 'data:image/jpeg;base64,COMPOSED';
const PATIENT = 'DOE^JANE MRN 0000 DOB 19000101';

let serialized: string[] = [];
let createdUrls: string[] = [];
let revokedUrls: string[] = [];
let imageFails = false;
let drawCalls: any[][] = [];
const realSerialize = XMLSerializer.prototype.serializeToString;

class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private _src = '';
  set src(value: string) {
    this._src = value;
    setTimeout(() => (imageFails ? this.onerror?.() : this.onload?.()), 0);
  }
  get src() {
    return this._src;
  }
}

beforeEach(() => {
  serialized = [];
  createdUrls = [];
  revokedUrls = [];
  imageFails = false;
  drawCalls = [];
  jest.spyOn(XMLSerializer.prototype, 'serializeToString').mockImplementation(function (this: XMLSerializer, node: Node) {
    const text = realSerialize.call(this, node);
    serialized.push(text);
    return text;
  });
  (URL as any).createObjectURL = jest.fn(() => {
    const url = `blob:svg-${createdUrls.length + 1}`;
    createdUrls.push(url);
    return url;
  });
  (URL as any).revokeObjectURL = jest.fn((url: string) => revokedUrls.push(url));
  (global as any).Image = FakeImage;
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => ({ drawImage: (...args: any[]) => drawCalls.push(args) }) as any
  );
  jest.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(() => COMPOSED);
});

afterEach(() => {
  jest.restoreAllMocks();
  resetCineState();
  delete (URL as any).createObjectURL;
  delete (URL as any).revokeObjectURL;
  document.body.innerHTML = '';
  document.head.innerHTML = '';
});

/**
 * A viewport as cornerstone and OHIF build it: the cornerstone element holds `.viewport-element`
 * with the canvas and the svg-layer; OHIF's overlay with patient details sits on top as DOM.
 */
function viewportDom({ cssWidth = 64, cssHeight = 48, ratio = 2, annotations = true } = {}) {
  const element = document.createElement('div');
  element.className = 'cornerstone-viewport-element';
  const inner = document.createElement('div');
  inner.className = 'viewport-element';
  const canvas = document.createElement('canvas');
  canvas.width = cssWidth * ratio;
  canvas.height = cssHeight * ratio;
  (canvas as any).toDataURL = jest.fn(() => PLAIN);

  const layer = document.createElementNS(SVG_NS, 'svg');
  layer.setAttribute('class', 'svg-layer');
  layer.setAttribute('id', 'svg-layer-vp1');
  layer.appendChild(document.createElementNS(SVG_NS, 'defs'));
  if (annotations) {
    const group = document.createElementNS(SVG_NS, 'g');
    group.setAttribute('data-annotation-uid', 'len1');
    const line = document.createElementNS(SVG_NS, 'line');
    for (const [k, v] of Object.entries({ x1: '5', y1: '5', x2: '50', y2: '40', stroke: 'rgb(0, 255, 0)' })) {
      line.setAttribute(k, v);
    }
    line.setAttribute('onclick', 'alert(1)');
    const text = document.createElementNS(SVG_NS, 'text');
    text.textContent = '57.3 mm';
    group.append(line, text);
    // Things that must never reach the picture, even if something put them in the layer.
    const foreign = document.createElementNS(SVG_NS, 'foreignObject');
    foreign.textContent = PATIENT;
    const image = document.createElementNS(SVG_NS, 'image');
    image.setAttribute('href', 'https://example.invalid/overlay.png');
    const linked = document.createElementNS(SVG_NS, 'rect');
    linked.setAttribute('fill', 'url(https://example.invalid/x.svg#p)');
    linked.setAttribute('filter', 'url(#shadow-svg-layer-vp1)');
    layer.append(group, foreign, image, linked);
  }
  inner.append(canvas, layer);

  const overlay = document.createElement('div');
  overlay.className = 'viewport-overlay';
  overlay.textContent = PATIENT;
  element.append(inner, overlay);
  document.body.append(element);
  Object.defineProperty(element, 'clientWidth', { value: cssWidth });
  Object.defineProperty(element, 'clientHeight', { value: cssHeight });

  const overlayReads: string[] = [];
  for (const prop of ['textContent', 'innerText', 'innerHTML', 'outerHTML']) {
    Object.defineProperty(overlay, prop, {
      get() {
        overlayReads.push(prop);
        return '';
      },
    });
  }
  return { element, canvas, layer, line: layer.querySelector('line'), overlayReads };
}

const services = (viewport: any) => ({
  services: {
    viewportGridService: { getState: () => ({ activeViewportId: 'vp1' }) },
    cornerstoneViewportService: { getCornerstoneViewport: () => viewport },
    cineService: { getState: () => ({ cines: {} }) },
  },
});

describe('add image keeps measurements and annotations', () => {
  it('a measurement (line and its value) is in the output, drawn over the image', async () => {
    const { element, canvas } = viewportDom();
    const result = await captureActiveViewport(services({ element, canvas, getActors: () => [{}] }));

    expect(result).toEqual({ kind: 'image', dataUrl: COMPOSED });
    expect(serialized).toHaveLength(1);
    expect(serialized[0]).toMatch(/<line[^>]*x1="5"/);
    expect(serialized[0]).toContain('57.3 mm');
    // first the image, then the annotations on top, at the canvas size
    expect(drawCalls).toHaveLength(2);
    expect(drawCalls[0]).toEqual([canvas, 0, 0]);
    expect(drawCalls[1][0]).toBeInstanceOf(FakeImage);
    expect(drawCalls[1].slice(1)).toEqual([0, 0, canvas.width, canvas.height]);
  });

  it('overlay text and anything outside the annotations is absent', async () => {
    const { element, canvas, overlayReads } = viewportDom();
    await captureActiveViewport(services({ element, canvas }));

    const svg = serialized[0];
    expect(svg).not.toContain('DOE^JANE');
    expect(svg).not.toContain('MRN');
    expect(svg).not.toMatch(/foreignObject|<image|<script|<style/i);
    expect(svg).not.toContain('example.invalid');
    expect(svg).not.toContain('onclick');
    expect(svg).toContain('url(#shadow-svg-layer-vp1)'); // a reference inside the SVG is kept
    expect(overlayReads).toEqual([]);
  });

  it('loads the SVG from a blob URL and revokes it, fetching nothing', async () => {
    const fetchSpy = jest.fn();
    (global as any).fetch = fetchSpy;
    const { element, canvas } = viewportDom();
    await captureActiveViewport(services({ element, canvas }));
    expect(createdUrls).toEqual(['blob:svg-1']);
    expect(revokedUrls).toEqual(['blob:svg-1']);
    expect(fetchSpy).not.toHaveBeenCalled();
    delete (global as any).fetch;
  });

  it('scales the CSS-pixel layer to the canvas (devicePixelRatio 2)', async () => {
    const { element, canvas } = viewportDom({ cssWidth: 64, cssHeight: 48, ratio: 2 });
    await captureActiveViewport(services({ element, canvas }));
    const root = new DOMParser().parseFromString(serialized[0], 'image/svg+xml').documentElement;
    expect(root.getAttribute('width')).toBe('128');
    expect(root.getAttribute('height')).toBe('96');
    expect(root.getAttribute('viewBox')).toBe('0 0 64 48');
    expect(root.getAttribute('preserveAspectRatio')).toBe('none');
  });

  it('without a CSS size it falls back to devicePixelRatio', () => {
    const { layer } = viewportDom({ cssWidth: 50, cssHeight: 40, ratio: 3 });
    const svg = buildAnnotationSvg(layer as any, { cssWidth: 50, cssHeight: 40, pixelWidth: 150, pixelHeight: 120 });
    expect(svg).toContain('viewBox="0 0 50 40"');
    expect(svg).toContain('width="150"');
  });

  it('inlines the computed styles, so the picture keeps the colours and font', async () => {
    const style = document.createElement('style');
    style.textContent = '.svg-layer text { font-size: 14px; fill: rgb(255, 255, 0); }';
    document.head.append(style);
    const { element, canvas } = viewportDom();
    await captureActiveViewport(services({ element, canvas }));
    const text = new DOMParser().parseFromString(serialized[0], 'image/svg+xml').querySelector('text')!;
    expect(text.getAttribute('style')).toMatch(/font-size:\s*14px/);
    expect(text.getAttribute('style')).toMatch(/fill:\s*rgb\(255, 255, 0\)/);
  });

  it('a failed SVG serialization still captures the image (plain canvas)', async () => {
    (XMLSerializer.prototype.serializeToString as jest.Mock).mockImplementation(() => {
      throw new Error('serialize');
    });
    const consoleSpies = (['log', 'warn', 'error'] as const).map(m => jest.spyOn(console, m).mockImplementation(() => undefined));
    const { element, canvas } = viewportDom();
    const result = await captureActiveViewport(services({ element, canvas }));
    expect(result).toEqual({ kind: 'image', dataUrl: PLAIN });
    consoleSpies.forEach(spy => expect(spy).not.toHaveBeenCalled());
  });

  it('an SVG that fails to load still captures the image, and its URL is revoked', async () => {
    imageFails = true;
    const { element, canvas } = viewportDom();
    const result = await captureActiveViewport(services({ element, canvas }));
    expect(result).toEqual({ kind: 'image', dataUrl: PLAIN });
    expect(revokedUrls).toEqual(createdUrls);
  });

  it('a composed canvas that cannot be read (tainted) falls back to the plain canvas', async () => {
    (HTMLCanvasElement.prototype.toDataURL as jest.Mock).mockImplementation(() => {
      throw new DOMException('tainted', 'SecurityError');
    });
    const { element, canvas } = viewportDom();
    expect(await captureActiveViewport(services({ element, canvas }))).toEqual({ kind: 'image', dataUrl: PLAIN });
  });

  it('no annotations: the plain canvas, nothing serialized', async () => {
    const { element, canvas } = viewportDom({ annotations: false });
    expect(await captureActiveViewport(services({ element, canvas }))).toEqual({ kind: 'image', dataUrl: PLAIN });
    expect(serialized).toEqual([]);
    expect(createdUrls).toEqual([]);
  });

  it('finds the layer only inside the viewport element', () => {
    const { element, layer } = viewportDom();
    expect(findAnnotationLayer(element)).toBe(layer);
    const elsewhere = document.createElement('div');
    document.body.append(elsewhere);
    expect(findAnnotationLayer(elsewhere)).toBeNull();
    expect(findAnnotationLayer(null)).toBeNull();
  });
});

/**
 * Measurements and annotations for the "add image" capture.
 *
 * Cornerstone draws every annotation (lines, handles, ROIs, arrows and their measurement text) into
 * one SVG per viewport, `svg.svg-layer`, inside the viewport element, on top of the canvas. Only that
 * SVG is taken: OHIF's overlays (patient name, MRN, date of birth, window/level, corner text) are
 * separate DOM elements and are never read. No html2canvas.
 *
 * The SVG is cloned, cleaned (no <image>, <foreignObject>, scripts, styles, links or external
 * references, so the canvas cannot be tainted), given the computed styles inline (an SVG drawn as an
 * image sees no page stylesheets), scaled from CSS pixels to canvas pixels, and drawn onto a copy of
 * the canvas through a blob: URL that is revoked afterwards. Nothing is fetched and nothing is logged.
 *
 * Text in the layer is what cornerstone tools 5.6.8 write: measurement values (length, area, mean,
 * angle, ...) and labels a user typed (e.g. an arrow's text). No tool reads patient details into it.
 * <image> is still removed because OHIF's DICOM overlay-plane tool draws overlay bitmaps (which can
 * carry burned-in text) as SVG images.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
const LOAD_TIMEOUT_MS = 3000;

/** Elements that are dropped from the clone, with everything inside them. */
const DROPPED_ELEMENTS = new Set(['image', 'foreignobject', 'script', 'style', 'a', 'iframe', 'video', 'audio', 'canvas', 'object', 'embed']);

/** Styles copied inline from the live layer, so the clone looks the same when drawn as an image. */
const INLINED_STYLES = [
  'stroke',
  'stroke-width',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-opacity',
  'fill',
  'fill-opacity',
  'fill-rule',
  'opacity',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'text-anchor',
  'dominant-baseline',
  'alignment-baseline',
  'paint-order',
  'visibility',
  'display',
  'filter',
];

/** The viewport's annotation layer, looked up only inside the viewport's own element. */
export function findAnnotationLayer(viewportElement: Element | null | undefined): SVGSVGElement | null {
  const layer = viewportElement?.querySelector?.('.viewport-element > svg.svg-layer') ?? null;
  return layer && layer.namespaceURI === SVG_NS ? (layer as SVGSVGElement) : null;
}

/** True when the layer has something drawn in it (more than its <defs>). */
export function hasAnnotations(layer: SVGSVGElement): boolean {
  return Array.from(layer.children).some(child => child.localName !== 'defs');
}

/** A reference that stays inside the SVG (`#id` or `url(#id)`), or no reference at all. */
function isLocalReference(value: string): boolean {
  const urls = value.match(/url\(([^)]*)\)/gi);
  if (urls) {
    return urls.every(url => /^url\(\s*['"]?#/i.test(url));
  }
  return true;
}

function cleanAttributes(element: Element): void {
  for (const attribute of Array.from(element.attributes)) {
    const name = attribute.name.toLowerCase();
    const value = attribute.value;
    if (name.startsWith('on')) {
      element.removeAttribute(attribute.name);
    } else if (name === 'href' || name === 'xlink:href' || name.endsWith(':href')) {
      if (!value.trim().startsWith('#')) {
        element.removeAttribute(attribute.name);
      }
    } else if (/url\(/i.test(value) && !isLocalReference(value)) {
      element.removeAttribute(attribute.name);
    }
  }
}

function inlineStyles(source: Element, target: Element, view: Window | null): void {
  const computed = view?.getComputedStyle?.(source);
  if (!computed) {
    return;
  }
  const style = (target as SVGElement).style;
  if (!style) {
    return;
  }
  for (const property of INLINED_STYLES) {
    const value = computed.getPropertyValue(property);
    if (value && isLocalReference(value)) {
      style.setProperty(property, value);
    }
  }
}

/** Walks the live layer and its clone together: drops unsafe elements, cleans and styles the rest. */
function cleanClone(source: Element, target: Element, view: Window | null): void {
  cleanAttributes(target);
  inlineStyles(source, target, view);
  const sourceChildren = Array.from(source.children);
  const targetChildren = Array.from(target.children);
  targetChildren.forEach((child, index) => {
    if (DROPPED_ELEMENTS.has(child.localName.toLowerCase())) {
      child.remove();
      return;
    }
    cleanClone(sourceChildren[index], child, view);
  });
}

/**
 * The layer as a standalone SVG document, sized to the canvas: `cssWidth` x `cssHeight` CSS pixels
 * (the viewBox, which is what the annotations are drawn in) shown at `pixelWidth` x `pixelHeight`.
 */
export function buildAnnotationSvg(
  layer: SVGSVGElement,
  size: { cssWidth: number; cssHeight: number; pixelWidth: number; pixelHeight: number }
): string {
  const clone = layer.cloneNode(true) as SVGSVGElement;
  cleanClone(layer, clone, layer.ownerDocument?.defaultView ?? null);
  clone.removeAttribute('style');
  clone.removeAttribute('class');
  clone.removeAttribute('id');
  // The serializer writes the SVG namespace itself; an xmlns attribute as well would be a duplicate.
  clone.removeAttribute('xmlns');
  clone.setAttribute('width', String(size.pixelWidth));
  clone.setAttribute('height', String(size.pixelHeight));
  clone.setAttribute('viewBox', `0 0 ${size.cssWidth} ${size.cssHeight}`);
  clone.setAttribute('preserveAspectRatio', 'none');
  return new XMLSerializer().serializeToString(clone);
}

/** The CSS size the layer is drawn in. */
export function layerCssSize(layer: SVGSVGElement, viewportElement: Element, canvas: HTMLCanvasElement) {
  const rect = layer.getBoundingClientRect?.();
  const ratio = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
  const cssWidth = rect?.width || (viewportElement as HTMLElement).clientWidth || canvas.width / ratio;
  const cssHeight = rect?.height || (viewportElement as HTMLElement).clientHeight || canvas.height / ratio;
  return { cssWidth, cssHeight };
}

function loadSvgImage(svg: string): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    const timer = setTimeout(() => reject(new Error('timeout')), LOAD_TIMEOUT_MS);
    image.onload = () => {
      clearTimeout(timer);
      resolve(image);
    };
    image.onerror = () => {
      clearTimeout(timer);
      reject(new Error('load'));
    };
    image.src = url;
  }).finally(() => URL.revokeObjectURL(url));
}

/**
 * A copy of `canvas` with the viewport's annotations drawn on it, or null when there are none or
 * anything fails (the caller then takes the plain canvas).
 */
export async function canvasWithAnnotations(
  canvas: HTMLCanvasElement,
  viewportElement: Element | null | undefined
): Promise<HTMLCanvasElement | null> {
  const layer = findAnnotationLayer(viewportElement);
  if (!layer || !viewportElement || !hasAnnotations(layer)) {
    return null;
  }
  const { cssWidth, cssHeight } = layerCssSize(layer, viewportElement, canvas);
  if (!cssWidth || !cssHeight) {
    return null;
  }
  const svg = buildAnnotationSvg(layer, {
    cssWidth,
    cssHeight,
    pixelWidth: canvas.width,
    pixelHeight: canvas.height,
  });
  const image = await loadSvgImage(svg);

  const copy = canvas.ownerDocument.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  const context = copy.getContext('2d');
  if (!context) {
    return null;
  }
  context.drawImage(canvas, 0, 0);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return copy;
}

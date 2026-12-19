/**
 * Captures the picture in the active viewport for the Assistant's "add image" command.
 *
 * The cornerstone viewport's own canvas is read, with cornerstone's annotation layer (measurements
 * and annotations, see annotationLayer.ts) drawn onto a copy of it. OHIF's overlays (patient name,
 * MRN, date of birth, window/level, corner text) are separate DOM elements and are never part of the
 * capture; nothing here renders the page (no html2canvas). If the annotations cannot be drawn, the
 * plain canvas is taken.
 *
 * Nothing is logged: the picture, its image id and its data URL stay out of the console.
 */
import { utilities as toolsUtilities } from '@cornerstonejs/tools';
import { canvasWithAnnotations } from './annotationLayer';

export type ViewportCapture =
  | { kind: 'image'; dataUrl: string }
  /** A cine or video is playing: there is no frame the radiologist chose. */
  | { kind: 'playing' }
  /** No active viewport, a viewport still loading (no actors), no canvas, or an empty picture. */
  | { kind: 'none' };

/**
 * How the picture is encoded. Without options it is a JPEG at the canvas size, as before. maxSize caps
 * the longer side in pixels (the picture is scaled down, never up).
 */
export interface CaptureEncoding {
  readonly format?: 'image/png' | 'image/jpeg';
  readonly maxSize?: number;
}

/** Whether the active viewport has a still picture the Add current image button can capture. */
export type ViewportImageAvailability = 'image' | 'playing' | 'none';

const JPEG_QUALITY = 0.92;
const DATA_URL = /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/]+=*$/;

/**
 * A cine started by the cine player is in OHIF's cine state; one started another way
 * (cineService.playClip) may only be in cornerstone's own cine tool state. Either one
 * saying it plays is enough to refuse.
 */
function isCornerstoneCinePlaying(viewport: any): boolean {
  try {
    const element = viewport?.element;
    if (!element) {
      return false;
    }
    const state = toolsUtilities?.cine?.getToolState?.(element);
    return !!state && state.intervalId !== undefined && state.intervalId !== null;
  } catch {
    return false;
  }
}

function isPlaying(services: any, viewportId: string, viewport: any): boolean {
  const cine = services.cineService?.getState?.()?.cines?.[viewportId];
  if (cine?.isPlaying) {
    return true;
  }
  if (isCornerstoneCinePlaying(viewport)) {
    return true;
  }
  const video = viewport?.videoElement;
  return !!video && video.paused === false;
}

/** Still loading: the viewport has nothing to draw yet. Works for stack, volume and 3D viewports. */
function isLoading(viewport: any): boolean {
  if (typeof viewport?.getActors !== 'function') {
    return false;
  }
  const actors = viewport.getActors();
  return !Array.isArray(actors) || actors.length === 0;
}

function canvasOf(viewport: any): HTMLCanvasElement | null {
  const canvas = viewport?.canvas ?? viewport?.getCanvas?.();
  return typeof HTMLCanvasElement !== 'undefined' && canvas instanceof HTMLCanvasElement ? canvas : null;
}

type ActiveViewportState =
  | { kind: 'playing' }
  | { kind: 'none' }
  | { kind: 'ready'; viewport: any; canvas: HTMLCanvasElement };

function activeViewportState(servicesManager: any): ActiveViewportState {
  const services = servicesManager?.services ?? {};
  const viewportId = services.viewportGridService?.getState?.()?.activeViewportId;
  if (!viewportId) {
    return { kind: 'none' };
  }
  return viewportStateById(services, viewportId);
}

/** The same checks for one viewport by id (the Add current image availability and the Assistant's measurement capture share them). */
function viewportStateById(services: any, viewportId: string): ActiveViewportState {
  const viewport = services.cornerstoneViewportService?.getCornerstoneViewport?.(viewportId);
  if (!viewport) {
    return { kind: 'none' };
  }
  if (isPlaying(services, viewportId, viewport)) {
    return { kind: 'playing' };
  }
  if (isLoading(viewport)) {
    return { kind: 'none' };
  }
  const canvas = canvasOf(viewport);
  if (!canvas || !canvas.width || !canvas.height) {
    return { kind: 'none' };
  }
  return { kind: 'ready', viewport, canvas };
}

/** A cheap look at the active viewport, without reading the picture: used to enable the button. */
export function activeViewportImageAvailability(servicesManager: any): ViewportImageAvailability {
  const state = activeViewportState(servicesManager);
  return state.kind === 'ready' ? 'image' : state.kind;
}

async function captureState(state: ActiveViewportState, encoding: CaptureEncoding = {}): Promise<ViewportCapture> {
  if (state.kind !== 'ready') {
    return { kind: state.kind };
  }
  const annotated = await withAnnotations(state.canvas, state.viewport.element, encoding);
  if (annotated) {
    return { kind: 'image', dataUrl: annotated };
  }
  return asCapture(encode(state.canvas, encoding));
}

export async function captureActiveViewport(servicesManager: any, encoding?: CaptureEncoding): Promise<ViewportCapture> {
  return captureState(activeViewportState(servicesManager), encoding);
}

/** The canvas as a data URL in the asked format, scaled down to maxSize; null when it cannot be scaled. */
function encode(canvas: HTMLCanvasElement, { format = 'image/jpeg', maxSize }: CaptureEncoding): string | null {
  const longer = Math.max(canvas.width, canvas.height);
  let source = canvas;
  // A maxSize that is not a usable number (NaN, Infinity, below 1) is ignored: the picture keeps its size.
  const limit = maxSize !== undefined && Number.isFinite(maxSize) && maxSize >= 1 ? maxSize : undefined;
  if (limit !== undefined && longer > limit) {
    const scale = limit / longer;
    const scaled = canvas.ownerDocument.createElement('canvas');
    scaled.width = Math.max(1, Math.round(canvas.width * scale));
    scaled.height = Math.max(1, Math.round(canvas.height * scale));
    const context = scaled.getContext('2d');
    if (!context) {
      return null;
    }
    context.drawImage(canvas, 0, 0, scaled.width, scaled.height);
    source = scaled;
  }
  return format === 'image/png' ? source.toDataURL('image/png') : source.toDataURL('image/jpeg', JPEG_QUALITY);
}

/** Captures one viewport the same way as the "add image" command. */
export async function captureViewportById(services: any, viewportId: string): Promise<ViewportCapture> {
  return captureState(viewportStateById(services, viewportId));
}

function asCapture(dataUrl: unknown): ViewportCapture {
  return typeof dataUrl === 'string' && DATA_URL.test(dataUrl) ? { kind: 'image', dataUrl } : { kind: 'none' };
}

/** The canvas with its annotations as a data URL (JPEG unless asked otherwise), or null to fall back to the plain canvas. */
async function withAnnotations(
  canvas: HTMLCanvasElement,
  element: Element | undefined,
  encoding: CaptureEncoding
): Promise<string | null> {
  try {
    const copy = await canvasWithAnnotations(canvas, element);
    if (!copy) {
      return null;
    }
    const capture = asCapture(encode(copy, encoding));
    return capture.kind === 'image' ? capture.dataUrl : null;
  } catch {
    return null;
  }
}

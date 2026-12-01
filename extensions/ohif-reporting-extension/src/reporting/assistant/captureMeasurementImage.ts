/**
 * Picture of the image a measurement sits on, used when measurement sync adds a Key image.
 *
 * Prefers a viewport already showing that image (annotations included, same path as "add image").
 * If the cine is playing there, or the image is not on screen, loads that image onto a canvas
 * when cornerstone's `loadImageToCanvas` is already on the page. Returns null when nothing
 * could be captured.
 */
import { captureViewportById } from './captureViewport';
import { keyImageIdentity } from '../keyImageIdentity';
import { isKnownStudy } from '../knownStudy';

const JPEG_QUALITY = 0.92;
const DATA_URL = /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/]+=*$/;

/**
 * Session study (`getSessionStudy`) still matches the study on screen (`getClientId`).
 * When those helpers are not wired (unit tests that only exercise viewport selection), this is true.
 */
export function sessionStudyMatches(services: any): boolean {
  const assistant = services.ohifAssistantService;
  if (!assistant || (typeof assistant.getSessionStudy !== 'function' && typeof assistant.getClientId !== 'function')) {
    return true;
  }
  const study = assistant.getSessionStudy?.();
  if (!isKnownStudy(study)) {
    return false;
  }
  const onScreen = assistant.getClientId?.();
  if (onScreen !== undefined && onScreen !== null && study !== String(onScreen).trim()) {
    return false;
  }
  return true;
}

export async function captureMeasurementImage(
  servicesManager: any,
  measurement: any
): Promise<{ dataUrl: string } | null> {
  const services = servicesManager?.services ?? {};
  if (!sessionStudyMatches(services)) {
    return null;
  }
  for (const viewportId of viewportIdsForMeasurement(services, measurement)) {
    const captured = await captureViewportById(services, viewportId);
    // The canvas capture awaits (annotations). A scroll or a prior dragged in can change
    // what that viewport shows, or the session study can diverge from the study on screen.
    if (!sessionStudyMatches(services)) {
      return null;
    }
    const viewport = services.cornerstoneViewportService?.getCornerstoneViewport?.(viewportId);
    if (captured.kind === 'image' && viewportShowsMeasurement(viewport, measurement)) {
      return { dataUrl: captured.dataUrl };
    }
  }
  const dataUrl = await loadImageIdToDataUrl(referencedImageId(measurement, services.displaySetService));
  if (!sessionStudyMatches(services)) {
    return null;
  }
  return dataUrl ? { dataUrl } : null;
}

function listViewportIds(services: any): string[] {
  const state = services.viewportGridService?.getState?.() ?? {};
  const viewports = state.viewports;
  let ids: string[] = [];
  if (viewports && typeof viewports.keys === 'function') {
    ids = [...viewports.keys()].map(String);
  } else if (viewports && typeof viewports === 'object') {
    ids = Object.keys(viewports);
  }
  const active = state.activeViewportId ? String(state.activeViewportId) : '';
  if (active && !ids.includes(active)) {
    ids = [active, ...ids];
  } else if (active) {
    ids = [active, ...ids.filter(id => id !== active)];
  }
  return ids;
}

function viewportIdsForMeasurement(services: any, measurement: any): string[] {
  return listViewportIds(services).filter(id => {
    const viewport = services.cornerstoneViewportService?.getCornerstoneViewport?.(id);
    return viewport && viewportShowsMeasurement(viewport, measurement);
  });
}

export function viewportShowsMeasurement(viewport: any, measurement: any): boolean {
  const current = viewport?.getCurrentImageId?.();
  if (!current || typeof current !== 'string') {
    return false;
  }
  if (measurement?.referencedImageId && current === measurement.referencedImageId) {
    return true;
  }
  const sop = measurement?.SOPInstanceUID;
  return !!sop && current.includes(String(sop));
}

function referencedImageId(measurement: any, displaySetService: any): string | undefined {
  if (typeof measurement?.referencedImageId === 'string' && measurement.referencedImageId) {
    return measurement.referencedImageId;
  }
  const series = measurement?.referenceSeriesUID;
  const sop = measurement?.SOPInstanceUID;
  if (!series || !sop) {
    return undefined;
  }
  const displaySet = displaySetService?.getDisplaySetsForSeries?.(series)?.[0];
  const instances: any[] = Array.isArray(displaySet?.instances) ? displaySet.instances : [];
  const instance = instances.find(candidate => candidate?.SOPInstanceUID === sop) ?? displaySet?.instance;
  const imageId = instance?.imageId ?? instance?.imageIds?.[0];
  return typeof imageId === 'string' && imageId ? imageId : undefined;
}

/**
 * Off-screen load via cornerstone's `loadImageToCanvas` when it is already on the page.
 * No package import: unit tests mock only `@cornerstonejs/tools`.
 */
async function loadImageIdToDataUrl(imageId: string | undefined): Promise<string | null> {
  if (!imageId || typeof document === 'undefined') {
    return null;
  }
  try {
    const utilities =
      (globalThis as any).cornerstone?.utilities ?? (globalThis as any).cornerstone3D?.utilities;
    if (typeof utilities?.loadImageToCanvas !== 'function') {
      return null;
    }
    const canvas = document.createElement('canvas');
    await utilities.loadImageToCanvas({ canvas, imageId, thumbnail: false });
    if (!canvas.width || !canvas.height) {
      return null;
    }
    const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
    return typeof dataUrl === 'string' && DATA_URL.test(dataUrl) ? dataUrl : null;
  } catch {
    return null;
  }
}

/** Readable series/instance identity of the active viewport, or null when it cannot be determined. */
export function imageIdentityFromActiveViewport(servicesManager: any): string | null {
  try {
    const services = servicesManager?.services ?? {};
    const state = services.viewportGridService?.getState?.() ?? {};
    const viewportId = state.activeViewportId;
    if (!viewportId) {
      return null;
    }
    const viewport = services.cornerstoneViewportService?.getCornerstoneViewport?.(viewportId);
    const currentId = viewport?.getCurrentImageId?.();
    const viewports = state.viewports;
    const entry = viewports?.get?.(viewportId) ?? viewports?.[viewportId];
    const dsUID = entry?.displaySetInstanceUIDs?.[0];
    const displaySet = dsUID ? services.displaySetService?.getDisplaySetByUID?.(dsUID) : undefined;
    if (!displaySet) {
      return null;
    }
    const instances: any[] = Array.isArray(displaySet.instances) ? displaySet.instances : [];
    const instance =
      (typeof currentId === 'string' &&
        instances.find(
          candidate =>
            candidate?.imageId === currentId ||
            (candidate?.SOPInstanceUID && currentId.includes(String(candidate.SOPInstanceUID)))
        )) ||
      displaySet.instance ||
      instances[0] ||
      {};
    const series = text(displaySet.SeriesNumber ?? instance.SeriesNumber);
    const inst = text(instance.InstanceNumber);
    const frame = text(instance.frameNumber ?? instance.FrameNumber);
    return keyImageIdentity({ series, instance: inst, frame });
  } catch {
    return null;
  }
}

function text(value: unknown): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  const s = String(value).trim();
  return s === '' ? undefined : s;
}

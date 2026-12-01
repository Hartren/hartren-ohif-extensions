/**
 * The shared "add the current image" path: the Assistant command and the Images button both use
 * addCurrentImage / captureActiveViewport, so one image per slice and any later measurement-sync
 * dedupe stay in one place. A click is a hand-added item (`fromAssistant` is omitted); the
 * Assistant command still flags the item as from the Assistant.
 */
import {
  activeViewportImageAvailability,
  captureActiveViewport,
  type ViewportImageAvailability,
} from './assistant/captureViewport';
import { addCurrentImage } from './assistant/commands';
import { imageIdentityFromActiveViewport } from './assistant/captureMeasurementImage';
import { isMeasurementSyncEnabled } from './measurementSync';
import type ReportingDataService from './service/ReportingDataService';

export type { ViewportImageAvailability };

export interface CurrentImageSource {
  /** Same function the Assistant's includeImageInReport command runs, as a hand-added item. */
  add: () => Promise<string>;
  availability: () => ViewportImageAvailability;
  subscribe: (onChange: () => void) => () => void;
}

const GRID_EVENTS = ['ACTIVE_VIEWPORT_ID_CHANGED', 'LAYOUT_CHANGED', 'VIEWPORTS_READY', 'GRID_STATE_CHANGED'];
const VIEWPORT_EVENTS = [
  'VIEWPORT_DATA_CHANGED',
  'VIEWPORT_ADDED',
  'VIEWPORT_REMOVED',
  'VIEWPORT_VOLUMES_CHANGED',
];
const CINE_EVENTS = ['CINE_STATE_CHANGED'];
/** Official CS3 names and the unprefixed aliases used in some tests and builds. */
const IMAGE_EVENTS = [
  'CORNERSTONE_IMAGE_RENDERED',
  'IMAGE_RENDERED',
  'CORNERSTONE_STACK_NEW_IMAGE',
  'STACK_NEW_IMAGE',
  'CORNERSTONE_VOLUME_NEW_IMAGE',
  'VOLUME_NEW_IMAGE',
];
const VIDEO_EVENTS = ['play', 'playing', 'pause', 'ended', 'emptied'];

function listen(service: any, names: string[] | undefined, onChange: () => void, stops: Array<() => void>) {
  if (!service || typeof service.subscribe !== 'function') {
    return;
  }
  const events = service.EVENTS ?? {};
  const keys = names?.length ? names.filter(name => events[name]) : Object.keys(events);
  for (const key of keys) {
    const sub = service.subscribe(events[key], onChange);
    stops.push(() => {
      if (typeof sub === 'function') {
        sub();
      } else {
        sub?.unsubscribe?.();
      }
    });
  }
}

function listenDom(target: any, names: string[], onChange: () => void, stops: Array<() => void>) {
  if (!target || typeof target.addEventListener !== 'function') {
    return;
  }
  for (const name of names) {
    target.addEventListener(name, onChange);
    stops.push(() => target.removeEventListener?.(name, onChange));
  }
}

function activeViewport(servicesManager: any): any {
  const services = servicesManager?.services ?? {};
  const viewportId = services.viewportGridService?.getState?.()?.activeViewportId;
  if (!viewportId) {
    return null;
  }
  return services.cornerstoneViewportService?.getCornerstoneViewport?.(viewportId) ?? null;
}

/** Bind to the active viewport's element and video, so load, render, and pause are seen. */
function listenActiveViewportMedia(servicesManager: any, onChange: () => void, stops: Array<() => void>) {
  const viewport = activeViewport(servicesManager);
  listenDom(viewport?.element, IMAGE_EVENTS, onChange, stops);
  listenDom(viewport?.videoElement, VIDEO_EVENTS, onChange, stops);
}

/** Re-enables or disables the button when the cine, viewport, or loaded image changes. */
export function subscribeToActiveViewportImage(servicesManager: any, onChange: () => void): () => void {
  const services = servicesManager?.services ?? {};
  const stops: Array<() => void> = [];
  let mediaStops: Array<() => void> = [];

  const rebindMedia = () => {
    mediaStops.forEach(stop => {
      try {
        stop();
      } catch {
        // The previous viewport may already have gone away.
      }
    });
    mediaStops = [];
    listenActiveViewportMedia(servicesManager, onChange, mediaStops);
  };

  const onViewportChange = () => {
    rebindMedia();
    onChange();
  };

  listen(services.viewportGridService, GRID_EVENTS, onViewportChange, stops);
  listen(services.cornerstoneViewportService, VIEWPORT_EVENTS, onViewportChange, stops);
  listen(services.cineService, CINE_EVENTS, onChange, stops);
  if (stops.length === 0) {
    listen(services.viewportGridService, undefined, onViewportChange, stops);
  }
  rebindMedia();

  return () =>
    [...stops, ...mediaStops].forEach(stop => {
      try {
        stop();
      } catch {
        // The service may already have gone away with the study.
      }
    });
}

export function currentImageSourceFromServices(
  servicesManager: any,
  service?: ReportingDataService
): CurrentImageSource {
  const reportingDataService = service ?? servicesManager?.services?.reportingDataService;
  return {
    // Same identity and flag as the Assistant's includeImageInReport; the flag is read on every click.
    add: () =>
      addCurrentImage(reportingDataService, () => captureActiveViewport(servicesManager), {
        fromAssistant: false,
        imageIdentity: () => imageIdentityFromActiveViewport(servicesManager),
        measurementSyncEnabled: isMeasurementSyncEnabled(),
      }),
    availability: () => activeViewportImageAvailability(servicesManager),
    subscribe: onChange => subscribeToActiveViewportImage(servicesManager, onChange),
  };
}

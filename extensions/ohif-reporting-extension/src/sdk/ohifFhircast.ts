/**
 * FHIRcast in the OHIF viewer's Reporting column: the Reporting column follows the FHIRcast hub the
 * organization set up, and the hub's study opens in the viewer. Runs in the browser.
 *
 *   GET  api/Fhircast/Settings   is FHIRcast on for this organization? (off, or unreadable: nothing happens)
 *   POST api/Fhircast/Session    the hub session to subscribe with (hub address, topic, short-lived token)
 *
 *   controller  the one launch context, started from the study in the viewer's address
 *   navigator   OhifStudyNavigator: opens the study a hub names in the viewer
 *   session     FhircastSession: maps hub events onto the controller and keeps the status for the bar
 *
 * Launch hub.url and hub.topic in the viewer's address win over the organization's default hub.
 */
import { createReportingClient, LaunchContextController } from '@hartren/reporting';
import { FhircastSession, readHubLaunch, resolveHubConnection } from '@hartren/reporting/fhircast';
import type { FhircastApi } from '@hartren/reporting/fhircast';
import { resolveHartrenReportApiUrl } from '../utils/hartrenApiUrl';
import { accessTokenFor } from '../reporting/registration';
import { OhifStudyNavigator } from './OhifStudyNavigator';
import { readOhifLaunchContext } from './ohifLaunchContext';

/** What the FHIRcast status bar needs from a session. */
export type OhifFhircastSession = Pick<FhircastSession, 'status' | 'subscribe' | 'stop' | 'retry' | 'dismissClosed'>;

export interface OhifFhircast {
  readonly session: OhifFhircastSession;
  /** The full hub session, for content sharing (ohifContentSharing). */
  readonly hubSession: FhircastSession;
  readonly controller: LaunchContextController;
  /** Stops following the hub and stops opening studies for it. */
  stop(): void;
}

export interface StartOhifFhircastOptions {
  readonly api: Pick<FhircastApi, 'settings' | 'session' | 'proxy'>;
  /** The viewer's address. Default window.location.href. */
  readonly href?: () => string;
  /** Opens an address in the viewer. Default: the navigator's own (assign, reload when only the fragment changes). */
  readonly navigate?: (href: string) => void;
}

/**
 * Starts following the hub when FHIRcast is on for the organization. Resolves null when it is off or
 * the settings can't be read, and then nothing in the viewer changes.
 */
export async function startOhifFhircast(options: StartOhifFhircastOptions): Promise<OhifFhircast | null> {
  try {
    const settings = await options.api.settings();
    if (!settings.enabled) {
      return null;
    }
  } catch {
    return null;
  }
  const href = options.href ?? (() => window.location.href);
  const controller = new LaunchContextController();
  const initial = readOhifLaunchContext(href());
  if (initial) {
    controller.setContext(initial, 'viewer');
  }
  const navigator = new OhifStudyNavigator({
    controller,
    href,
    ...(options.navigate ? { navigate: options.navigate } : {}),
  });
  const stopNavigator = navigator.start();
  const launch = readHubLaunch(href());
  const session = new FhircastSession({
    connect: () => resolveHubConnection({ api: options.api, launch }),
    controller,
  });
  void session.start();
  return {
    session,
    hubSession: session,
    controller,
    stop() {
      stopNavigator();
      void session.stop().catch(() => undefined);
    },
  };
}

/** The FHIRcast part of the Hartren API, with the signed-in user's token from the Assistant service. */
export function fhircastApiFor(servicesManager: unknown): Pick<FhircastApi, 'settings' | 'session' | 'proxy'> {
  return createReportingClient({
    baseUrl: () => resolveHartrenReportApiUrl((window as any).config),
    session: () => '',
    getAccessToken: accessTokenFor(servicesManager),
  }).fhircast;
}

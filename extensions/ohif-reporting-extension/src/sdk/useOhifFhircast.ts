import { useEffect, useState } from 'react';
import { fhircastApiFor, startOhifFhircast } from './ohifFhircast';
import { resolveHartrenConfig } from './hartrenConfig';
import type { OhifFhircastSession } from './ohifFhircast';
import { OhifViewerAdapter } from './OhifViewerAdapter';
import { startOhifContentSharing } from './ohifContentSharing';
import type { ContentSharingHost } from './ohifContentSharing';
import type ReportingDataService from '../reporting/service/ReportingDataService';

// Compile-time check: ReportingDataService still fits what content sharing uses, so drift is a type error.
type Assert<T extends true> = T;
export type HostFits = Assert<ReportingDataService extends ContentSharingHost ? true : false>;

/**
 * Follows the FHIRcast hub while the Reporting column is mounted. Null while starting, when
 * FHIRcast is off, or after unmount. Unmount stops the session and the navigator. While following,
 * content sharing runs too: hub measurements go into Report data and hub selections are shown.
 */
export function useOhifFhircast(servicesManager: unknown): OhifFhircastSession | null {
  const [session, setSession] = useState<OhifFhircastSession | null>(null);
  useEffect(() => {
    if (!resolveHartrenConfig().fhircast) {
      setSession(null);
      return;
    }
    let live = true;
    let started: { stop(): void } | null = null;
    let stopSharing: (() => void) | null = null;
    startOhifFhircast({ api: fhircastApiFor(servicesManager) })
      .then(fhircast => {
        if (!fhircast) {
          return;
        }
        if (!live) {
          fhircast.stop();
          return;
        }
        started = fhircast;
        const host = (servicesManager as { services?: { reportingDataService?: ContentSharingHost } })?.services?.reportingDataService;
        if (host) {
          try {
            stopSharing = startOhifContentSharing({
              session: fhircast.hubSession,
              host,
              adapter: new OhifViewerAdapter(servicesManager as ConstructorParameters<typeof OhifViewerAdapter>[0]),
            });
          } catch {
            // Following the hub works without content sharing.
          }
        }
        setSession(fhircast.session);
      })
      .catch(() => undefined);
    return () => {
      live = false;
      stopSharing?.();
      started?.stop();
      setSession(null);
    };
  }, [servicesManager]);
  return session;
}

import { useEffect, useState } from 'react';
import type ReportingDataService from '../service/ReportingDataService';

/**
 * Re-renders the component whenever one of the service's events fires. The component then reads
 * what it needs from the service. (Subscribing to the service is more reliable than mirroring its
 * state into effects.)
 */
export function useServiceVersion(service: ReportingDataService, events: readonly string[]): number {
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const subscriptions = events.map(event => service.subscribe(event, () => setVersion(value => value + 1)));
    return () => subscriptions.forEach(subscription => subscription.unsubscribe());
    // `events` is a constant list at every call site
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [service]);

  return version;
}

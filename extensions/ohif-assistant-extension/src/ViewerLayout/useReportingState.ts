import { useEffect, useState } from 'react';

/**
 * Subscribes to the Reporting state service (registered by the structured report extension).
 * Returns null when that extension is not loaded, so the layout renders without Reporting.
 */
export function useReportingState(service) {
  const [state, setState] = useState(() => service?.getState() ?? null);

  useEffect(() => {
    if (!service) {
      setState(null);
      return;
    }

    setState(service.getState());
    const { unsubscribe } = service.subscribe(service.EVENTS.STATE_CHANGED, next => setState(next));
    return unsubscribe;
  }, [service]);

  return state;
}

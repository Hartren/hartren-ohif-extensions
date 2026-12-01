import { useEffect, useState } from 'react';
import type { ReportingState } from '../services/ReportingStateService/reportingState';

/** Subscribes to the Reporting state service (PubSub, not polling). */
export function useReportingState(reportingStateService): ReportingState {
  const [state, setState] = useState<ReportingState>(() => reportingStateService.getState());

  useEffect(() => {
    setState(reportingStateService.getState());
    const { unsubscribe } = reportingStateService.subscribe(
      reportingStateService.EVENTS.STATE_CHANGED,
      (next: ReportingState) => setState(next)
    );
    return unsubscribe;
  }, [reportingStateService]);

  return state;
}

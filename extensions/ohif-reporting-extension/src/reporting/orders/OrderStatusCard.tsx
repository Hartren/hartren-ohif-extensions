import React from 'react';
import { REPORTING_EVENTS } from '../service/events';
import type ReportingDataService from '../service/ReportingDataService';
import { useServiceVersion } from '../ui/useServiceVersion';
import OrderStatusPanel from './OrderStatusPanel';

const EVENTS = [REPORTING_EVENTS.INIT_STATE_CHANGED, REPORTING_EVENTS.SESSION_CHANGED, REPORTING_EVENTS.LETTER_CHANGED] as const;

/** The order status in the panel's notice row, on every view. Shown once the report is ready. */
export default function OrderStatusCard({ service }: { service: ReportingDataService }) {
  useServiceVersion(service, EVENTS);
  if (service.getInitState() !== 'ready') {
    return null;
  }
  return (
    <OrderStatusPanel orders={service.getOrders()} reportId={service.getReportId()} signed={!!service.isLocked?.()} />
  );
}

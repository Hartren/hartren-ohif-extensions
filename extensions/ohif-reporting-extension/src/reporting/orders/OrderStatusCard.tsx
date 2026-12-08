import React from 'react';
import { REPORTING_EVENTS } from '../service/events';
import type ReportingDataService from '../service/ReportingDataService';
import { useServiceVersion } from '../ui/useServiceVersion';
import OrderStatusPanel from './OrderStatusPanel';

const EVENTS = [REPORTING_EVENTS.INIT_STATE_CHANGED, REPORTING_EVENTS.SESSION_CHANGED] as const;

/** The order status card at the top of the panel, above Template, on both views. Shown once the report is ready. */
export default function OrderStatusCard({ service }: { service: ReportingDataService }) {
  useServiceVersion(service, EVENTS);
  if (service.getInitState() !== 'ready') {
    return null;
  }
  return (
    <div className="rpt-order">
      <OrderStatusPanel orders={service.getOrders()} reportId={service.getReportId()} />
    </div>
  );
}

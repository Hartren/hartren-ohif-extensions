import React from 'react';
import { FhircastStatusBar, barView, useFhircast } from '@hartren/reporting-ui';
import { resolvePresentation } from '../sdk/hartrenConfig';
import { useOhifFhircast } from '../sdk/useOhifFhircast';
import { LinkIcon } from '../reporting/ui/panelIcons';
import { PanelNotice, PanelSlot } from '../reporting/ui/PanelNotices';
import { Popover, usePopoverState } from '../reporting/ui/Popover';
import './FhircastStatus.css';

/**
 * Owns the panel's one FHIRcast connection. Normal status is a small indicator in the header;
 * warnings and the hub-closed message go to the shared notice row. Nothing while following is off.
 */
export default function FhircastStatus({ servicesManager }: { servicesManager: unknown }) {
  const session = useOhifFhircast(servicesManager);
  const { status, stop, retry, dismissClosed } = useFhircast(session);
  const popover = usePopoverState();
  const view = session ? barView(status) : null;
  if (!session || !view) return null;

  const warning = view.tone === 'warning';
  const dismissible = view.action?.run === 'dismiss';
  if (warning || dismissible || resolvePresentation().fhircastStatus === 'notice') {
    const run = view.action ? { stop, retry, dismiss: dismissClosed }[view.action.run] : null;
    return (
      <PanelNotice
        id="fhircast"
        priority={warning ? 'fhircast' : 'info'}
        tone={warning ? 'warning' : 'info'}
        dataStatus={status.kind}
        live="status"
        dataCy="fhircast-status"
        content={view.text}
        detailsLabel="FHIRcast status"
        actions={view.action && run && !dismissible ? [{ label: view.action.label, onClick: run }] : undefined}
        onDismiss={dismissible ? dismissClosed : undefined}
      />
    );
  }
  const label = status.kind === 'connecting' ? 'FHIRcast: connecting' : 'FHIRcast: following';
  return (
    <PanelSlot name="header">
      <Popover
        open={popover.open}
        onOpenChange={popover.setOpen}
        label="FHIRcast status"
        align="end"
        panelClassName="rpt-fhircast-panel"
        trigger={props => (
          <button {...props} type="button" className="rpt-icon-button rpt-fhircast-indicator" data-status={status.kind} aria-label={label} title={label}>
            <LinkIcon />
            <i aria-hidden="true" />
          </button>
        )}
      >
        <FhircastStatusBar session={session} />
      </Popover>
    </PanelSlot>
  );
}

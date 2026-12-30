import React, { useEffect, useRef, useState } from 'react';
import { resolveSignedBannerText, resolveStartNewReportLabel } from '../../../../ohif-reporting-extension/src/sdk/hartrenConfig';
import { Popover, usePopoverState } from '../../../../ohif-reporting-extension/src/reporting/ui/Popover';
import { CloseIcon, LockGlyph } from '../../../../ohif-reporting-extension/src/reporting/ui/panelIcons';
import type { MicReplacement } from '../AssistantMic/AssistantMicCluster';
import './SignedReport.css';

/** The report cannot change any more: it is signed. */
export function readReportLocked(reportingStateService): boolean {
  return reportingStateService?.getState?.()?.status === 'signed';
}

/** Whether the open report is signed. `onSync` runs on mount and on every change of the report state. */
export function useReportLocked(reportingStateService, onSync?: (locked: boolean) => void): boolean {
  const [locked, setLocked] = useState(() => readReportLocked(reportingStateService));
  const latest = useRef(onSync);
  latest.current = onSync;
  useEffect(() => {
    const sync = () => {
      const next = readReportLocked(reportingStateService);
      setLocked(next);
      latest.current?.(next);
    };
    const event = reportingStateService?.EVENTS?.STATE_CHANGED ?? reportingStateService?.constructor?.EVENTS?.STATE_CHANGED;
    const sub = event && typeof reportingStateService?.subscribe === 'function' ? reportingStateService.subscribe(event, sync) : null;
    sync();
    return () => (typeof sub === 'function' ? sub() : sub?.unsubscribe?.());
  }, [reportingStateService]);
  return locked;
}

interface SignedProps {
  starting: boolean;
  onStartNew: () => void;
}

/** The signed message and Start new report, shared by the Assistant bar and the Assistant chat. */
export function SignedReportNotice({ starting, onStartNew, onClose }: SignedProps & { onClose?: () => void }) {
  return (
    <div className="htrn-signed-notice" data-testid="assistant-signed-notice">
      <p className="htrn-signed-text" role="status">
        <LockGlyph />
        <span>{resolveSignedBannerText()}</span>
      </p>
      <button type="button" className="htrn-signed-action" data-autofocus="true" onClick={onStartNew} disabled={starting}>
        {starting ? 'Starting…' : resolveStartNewReportLabel()}
      </button>
      {onClose && (
        <button type="button" className="htrn-signed-close" aria-label="Close" title="Close" onClick={onClose}>
          <CloseIcon />
        </button>
      )}
    </div>
  );
}

const stopDrag = (event: React.SyntheticEvent) => event.stopPropagation();

/** The lock that takes the microphone's place in the Assistant bar while the report is signed. */
export const signedMicReplacement = (props: SignedProps): MicReplacement => ({
  icon: <LockGlyph />,
  label: 'Report signed',
  title: resolveSignedBannerText(),
  render: trigger => <SignedLock trigger={trigger} {...props} />,
});

function SignedLock({ trigger, ...props }: SignedProps & { trigger: Parameters<MicReplacement['render']>[0] }) {
  const { open, setOpen } = usePopoverState();
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      label="Signed report"
      side="above"
      floating={{ anchor: el => el?.closest('.htrn-aw-dock') }}
      className="htrn-signed-lock"
      panelClassName="htrn-signed-popover"
      testId="assistant-signed-popover"
      trigger={trigger}
    >
      {close => (
        // React events from the overlay still reach the bar around the lock: keep presses here.
        <div onPointerDown={stopDrag}>
          <SignedReportNotice {...props} onClose={close} />
        </div>
      )}
    </Popover>
  );
}

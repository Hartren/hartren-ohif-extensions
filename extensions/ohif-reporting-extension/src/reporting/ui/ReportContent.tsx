import React, { useEffect } from 'react';
import type { CurrentImageSource } from '../currentImage';
import type { DetectedDicomSr } from '../dicomSr';
import type { CandidateViewportBridge } from '../../sdk/CandidateViewportBridge';
import type ReportingDataService from '../service/ReportingDataService';
import ReportDataView from './ReportDataView';
import ReportView from './ReportView';
import { REPORT_PREVIEW_LABEL } from './labels';

interface Props {
  service: ReportingDataService;
  /** Which view shows when there is room for one. */
  view: 'reporting' | 'data';
  /** Both views side by side. */
  expanded?: boolean;
  /** Called when the user focuses, presses or edits inside one of the views. */
  onViewUsed?: (view: 'reporting' | 'data') => void;
  /** Adds the active viewport's picture to Key images, the same path the Assistant uses. */
  currentImage?: CurrentImageSource;
  /** TID 1500 / TID 2000 DICOM SRs auto-detected on the open study or linked priors. */
  detectedDicomSrs?: DetectedDicomSr[];
  /** Bridges candidate item clicks to OHIF viewport navigation and overlays. */
  candidateBridge?: CandidateViewportBridge;
}

/**
 * Both views stay mounted and keep their size (hidden, not unmounted), so the editor keeps its
 * content, cursor and scroll when the panel switches views or is collapsed.
 */
export default function ReportContent({ service, view, expanded = false, onViewUsed, currentImage, detectedDicomSrs, candidateBridge }: Props) {
  useEffect(() => {
    // Loads the report, the templates and the user's data. Safe to repeat: one load at a time.
    service.initialize();
  }, [service]);

  const reportingActive = expanded || view === 'reporting';
  const dataActive = expanded || view === 'data';

  const pane = (name: 'reporting' | 'data', active: boolean, label: string) => {
    // Events from controls drawn elsewhere in the panel bubble here too; only the pane's own count.
    const used = (event: React.SyntheticEvent<HTMLDivElement>) => {
      if (onViewUsed && event.target instanceof Node && event.currentTarget.contains(event.target)) onViewUsed(name);
    };
    return {
      'data-active': String(active),
      'aria-hidden': !active,
      role: expanded ? 'region' : undefined,
      'aria-label': expanded ? label : undefined,
      onFocus: used,
      onPointerDown: used,
      onInput: used,
    };
  };

  return (
    <div className="rr-root" data-view={view} data-expanded={expanded ? 'true' : undefined}>
      <div className="rr-view rr-view--reporting" {...pane('reporting', reportingActive, REPORT_PREVIEW_LABEL)}>
        <ReportView service={service} active={reportingActive} />
      </div>
      <div className="rr-view rr-view--data" {...pane('data', dataActive, 'Report data')}>
        <ReportDataView service={service} currentImage={currentImage} detectedDicomSrs={detectedDicomSrs} candidateBridge={candidateBridge} />
      </div>
    </div>
  );
}

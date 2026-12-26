import React, { useEffect } from 'react';
import type { CurrentImageSource } from '../currentImage';
import type { DetectedDicomSr } from '../dicomSr';
import type { CandidateViewportBridge } from '../../sdk/CandidateViewportBridge';
import type ReportingDataService from '../service/ReportingDataService';
import ReportDataView from './ReportDataView';
import ReportView from './ReportView';

interface Props {
  service: ReportingDataService;
  /** Which view shows when there is room for one. */
  view: 'reporting' | 'data';
  /** Both views side by side. */
  expanded?: boolean;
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
export default function ReportContent({ service, view, expanded = false, currentImage, detectedDicomSrs, candidateBridge }: Props) {
  useEffect(() => {
    // Loads the report, the templates and the user's data. Safe to repeat: one load at a time.
    service.initialize();
  }, [service]);

  const reportingActive = expanded || view === 'reporting';
  const dataActive = expanded || view === 'data';

  return (
    <div className="rr-root" data-view={view} data-expanded={expanded ? 'true' : undefined}>
      <div className="rr-view rr-view--reporting" data-active={String(reportingActive)} aria-hidden={!reportingActive}>
        <ReportView service={service} />
      </div>
      <div className="rr-view rr-view--data" data-active={String(dataActive)} aria-hidden={!dataActive}>
        <ReportDataView service={service} currentImage={currentImage} detectedDicomSrs={detectedDicomSrs} candidateBridge={candidateBridge} />
      </div>
    </div>
  );
}

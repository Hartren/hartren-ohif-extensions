import React, { useEffect, useState } from 'react';
import { REPORTING_EVENTS } from '../service/events';
import type ReportingDataService from '../service/ReportingDataService';
import type { LetterFailed, LetterReplaced, RenderFinished } from '../service/ReportingDataService';
import type { RenderFailure, ReportItem } from '../types';
import ErrorDialog from './ErrorDialog';
import RichEditor from './RichEditor';
import { useServiceVersion } from './useServiceVersion';

/** Where a user creates report templates on www.hartren.com (sign-in first when signed out). */
import { resolvePresentation, resolveTemplateBuilderUrl } from '../../sdk/hartrenConfig';
import { PanelNotices, usePanelChrome, type NoticeSpec } from './PanelNotices';

export const TEMPLATE_BUILDER_URL = 'https://www.hartren.com/user/templateBuilder';

const EVENTS = [
  REPORTING_EVENTS.INIT_STATE_CHANGED,
  REPORTING_EVENTS.TEMPLATE_CHANGED,
  REPORTING_EVENTS.LETTER_CHANGED,
] as const;

interface Notice {
  /** Findings that fit no AI field. */
  findings: ReportItem[];
  /** They were added to the Other field (otherwise they are only listed here). */
  shown: boolean;
}

/** `Oct 14, 2026, 10:00 AM`, in the viewer's own time zone. */
export function formatLetterTime(iso: string | null): string {
  if (!iso) {
    return '';
  }
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function LockIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3.5" y="7" width="9" height="6.5" rx="1.5" />
      <path d="M5.5 7V5.5a2.5 2.5 0 0 1 5 0V7" />
    </svg>
  );
}

/** The Preview view: the report editor. The template picker sits above both views, in the panel. */
export default function ReportView({ service, active = true }: { service: ReportingDataService; active?: boolean }) {
  const chrome = usePanelChrome();
  useServiceVersion(service, EVENTS);
  const [failure, setFailure] = useState<RenderFailure | null>(null);
  const [canRegenerate, setCanRegenerate] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [draftNotice, setDraftNotice] = useState<LetterFailed | null>(null);
  const [conflict, setConflict] = useState<{ failure: RenderFailure; whileNewer: boolean } | null>(null);
  const [leftNotice, setLeftNotice] = useState<RenderFailure | null>(null);
  const [replaced, setReplaced] = useState<LetterReplaced | null>(null);

  useEffect(() => {
    const E = REPORTING_EVENTS;
    const subscriptions = [
      service.subscribe(E.RENDER_STARTED, () => {
        setFailure(null);
        setCanRegenerate(false);
        setNotice(null);
        setDraftNotice(null);
      }),
      service.subscribe(E.RENDER_FINISHED, (payload: any) => {
        const finished = payload as RenderFinished;
        setNotice(finished.unplacedFindings.length ? { findings: finished.unplacedFindings, shown: finished.unplacedShown } : null);
      }),
      service.subscribe(E.RENDER_FAILED, (payload: any) => {
        setFailure(payload as RenderFailure);
        setCanRegenerate(true);
      }),
      service.subscribe(E.LETTER_FAILED, (payload: any) => {
        const failed = payload as LetterFailed;
        // The letter saves itself (after Generate and after every change): a failure there must be
        // seen, but must not stop the user. It stays until a save succeeds or it is dismissed.
        if (failed.left) {
          // About the report that was just left: the open letter's saves must not clear it.
          setLeftNotice(failed.failure);
        } else if (failed.action === 'autosave') {
          setDraftNotice(failed);
        } else if (failed.conflict) {
          setConflict({ failure: failed.failure, whileNewer: !!service.getLetterState().newerElsewhere });
        } else {
          setFailure(failed.failure);
          setCanRegenerate(false);
        }
      }),
      service.subscribe(E.LETTER_CHANGED, (payload: any) => {
        if (payload?.autosave === 'saved') {
          setDraftNotice(null);
          setConflict(null);
        }
      }),
      service.subscribe(E.LETTER_REPLACED, (payload: any) => {
        // A newer letter from the server replaced a stale one: the failure of the stale one is moot.
        setReplaced(payload as LetterReplaced);
        setDraftNotice(null);
      }),
      service.subscribe(E.SESSION_CHANGED, () => {
        setFailure(null);
        setCanRegenerate(false);
        setNotice(null);
        setDraftNotice(null);
        setConflict(null);
        setReplaced(null);
      }),
    ];
    return () => subscriptions.forEach(subscription => subscription.unsubscribe());
  }, [service]);

  const state = service.getInitState();
  const templates = service.getTemplates();
  const initFailure = service.getInitFailure();
  const letter = service.getLetterState();

  let body: React.ReactNode;
  if (state === 'error') {
    body = (
      <div className="rr-state" role="alert">
        <p className="rr-state-title">{initFailure?.title ?? 'The report could not be loaded'}</p>
        {(initFailure?.messages ?? []).map((message, index) => (
          <p className="rr-state-text" key={index}>
            {message}
          </p>
        ))}
        <button type="button" className="rpt-outline-button" onClick={() => service.retryInitialize()}>
          Try again
        </button>
      </div>
    );
  } else if (state !== 'ready') {
    body = (
      <div className="rr-state" role="status" aria-live="polite">
        <p className="rr-state-text">Loading the report…</p>
      </div>
    );
  } else if (templates.length === 0) {
    body = (
      <div className="rr-state" role="status">
        <p className="rr-state-title">No report templates</p>
        <p className="rr-state-text">
          There is no report template for this account yet. Create one in{' '}
          <a href={resolveTemplateBuilderUrl()} target="_blank" rel="noopener noreferrer">
            <strong>Template Builder</strong>
          </a>{' '}
          at www.hartren.com, then pick it here.
        </p>
      </div>
    );
  } else {
    body = <RichEditor service={service} active={active && !chrome?.hidden} />;
  }

  const failureText = (f: RenderFailure) => f.messages.filter(Boolean).join(' ');
  const headerShowsFailure = !!chrome?.saveStatusInHeader && !!draftNotice && !draftNotice.final && !draftNotice.conflict;
  const headerDetail = headerShowsFailure && draftNotice ? `${draftNotice.failure.title}. ${failureText(draftNotice.failure)}`.trim() : null;
  const setSaveFailure = chrome?.setSaveFailure;
  useEffect(() => {
    setSaveFailure?.(headerDetail);
  }, [setSaveFailure, headerDetail]);
  useEffect(() => () => setSaveFailure?.(null), [setSaveFailure]);

  const conflictNotice = conflict && (!conflict.whileNewer || letter.newerElsewhere) ? conflict.failure : null;
  useEffect(() => {
    if (!letter.newerElsewhere) setConflict(current => (current?.whileNewer ? null : current));
  }, [letter.newerElsewhere]);
  const notices: NoticeSpec[] = [];
  if (letter.newerElsewhere) {
    notices.push({
      id: 'newer-letter',
      priority: 'save',
      tone: 'warning',
      live: 'alert',
      dataCy: 'newer-letter',
      title: conflictNotice ? `${conflictNotice.title}.` : 'This report was changed somewhere else.',
      text: 'Your changes here are not saved. Keep yours to replace the newer version, or show the newer one and drop your changes here.',
      actions: [
        { label: 'Keep mine', onClick: () => void service.keepMyLetter() },
        { label: 'Show newer', onClick: () => void service.showNewerLetter() },
      ],
    });
  } else if (conflictNotice) {
    notices.push({
      id: 'save-conflict',
      priority: 'save',
      tone: 'warning',
      live: 'alert',
      dataCy: 'save-conflict',
      title: `${conflictNotice.title}.`,
      text: failureText(conflictNotice),
    });
  }
  if (draftNotice && !headerShowsFailure) {
    const { failure: failed, final } = draftNotice;
    notices.push({
      id: 'autosave-failed',
      priority: 'save',
      tone: 'error',
      live: 'alert',
      dataCy: 'autosave-failed',
      title: `${failed.title}.`,
      text: final
        ? `${failureText(failed)} Your text is still here.`
        : `${failed.messages[0] ?? ''} Your text is still here; it is saved again with your next change, or now with Try again.`,
      actions: [{ label: 'Try again', onClick: () => { setDraftNotice(null); void service.retrySave(); } }],
    });
  }
  if (replaced) {
    notices.push({
      id: 'letter-replaced',
      priority: 'save',
      tone: replaced.lost ? 'warning' : 'info',
      live: 'status',
      dataCy: 'letter-replaced',
      text: replaced.signed
        ? `This report was signed somewhere else, so the signed version is shown.${replaced.lost ? ' Your changes here were not saved.' : ''}`
        : 'This report was changed somewhere else, so the newer version is shown.',
      onDismiss: () => setReplaced(null),
    });
  }
  if (letter.leftUnsaved) {
    notices.push({
      id: 'left-autosave-failed',
      priority: 'save',
      tone: 'warning',
      live: 'alert',
      dataCy: 'left-autosave-failed',
      title: 'Your last changes to the previous report are not saved yet.',
      text: 'They are kept here and tried again on their own, and when you open that report again.',
      actions: [{ label: 'Try again', onClick: () => void service.retrySave() }],
    });
  }
  if (leftNotice) {
    notices.push({
      id: 'left-autosave-lost',
      priority: 'save',
      tone: 'warning',
      live: 'alert',
      dataCy: 'left-autosave-lost',
      title: `${leftNotice.title}.`,
      text: leftNotice.messages[0],
      onDismiss: () => setLeftNotice(null),
    });
  }
  if (notice) {
    const one = notice.findings.length === 1;
    const count = `${notice.findings.length} finding${one ? '' : 's'} did not fit a field in this template`;
    const text = notice.shown
      ? `${count} and ${one ? 'was' : 'were'} added under Other.`
      : `${count}, and the template has no Other field to hold ${one ? 'it' : 'them'}:`;
    notices.push({
      id: 'unplaced-findings',
      priority: 'info',
      live: 'status',
      text,
      detailsLabel: 'Findings that did not fit',
      detailsAction: notice.shown ? undefined : 'Show',
      details: notice.shown ? undefined : (
        <div className="rpt-notice-full">
          <p>{text}</p>
          <ul>
            {notice.findings.map(finding => (
              <li key={String(finding.itemID)}>
                {finding.organ ? `${finding.organ}: ` : ''}
                {finding.itemText}
              </li>
            ))}
          </ul>
        </div>
      ),
      onDismiss: () => setNotice(null),
    });
  }

  return (
    <div className="rr-report">
      {letter.locked && (!chrome || resolvePresentation().signedPresentation === 'banner') && (
        <div className="rr-locked-banner" role="status">
          <LockIcon />
          <span>
            Signed{letter.updatedAt ? ` ${formatLetterTime(letter.updatedAt)}` : ''}. This report is final and cannot be changed.
          </span>
        </div>
      )}
      <div className="rr-report-body">
        {body}
        {failure && (
          <ErrorDialog
            failure={failure}
            onClose={() => {
              setFailure(null);
              setCanRegenerate(false);
            }}
            onRegenerate={
              canRegenerate
                ? () => {
                    setFailure(null);
                    setCanRegenerate(false);
                    void service.updateReport();
                  }
                : undefined
            }
          />
        )}
      </div>
      <PanelNotices notices={notices} />
    </div>
  );
}

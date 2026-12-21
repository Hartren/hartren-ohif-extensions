import React, { useEffect, useState } from 'react';
import { REPORTING_EVENTS } from '../service/events';
import type ReportingDataService from '../service/ReportingDataService';
import type { LetterFailed, LetterReplaced, RenderFinished } from '../service/ReportingDataService';
import type { RenderFailure, ReportItem } from '../types';
import ErrorDialog from './ErrorDialog';
import RichEditor from './RichEditor';
import { useServiceVersion } from './useServiceVersion';

/** Where a user creates report templates on www.hartren.com (sign-in first when signed out). */
import { resolveTemplateBuilderUrl } from '../../sdk/hartrenConfig';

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
export default function ReportView({ service }: { service: ReportingDataService }) {
  useServiceVersion(service, EVENTS);
  const [failure, setFailure] = useState<RenderFailure | null>(null);
  const [canRegenerate, setCanRegenerate] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [draftNotice, setDraftNotice] = useState<RenderFailure | null>(null);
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
          setDraftNotice(failed.failure);
        } else {
          setFailure(failed.failure);
          setCanRegenerate(false);
        }
      }),
      service.subscribe(E.LETTER_CHANGED, (payload: any) => {
        if (payload?.autosave === 'saved') {
          setDraftNotice(null);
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
    body = <RichEditor service={service} />;
  }

  return (
    <div className="rr-report">
      {letter.locked && (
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
      {draftNotice && (
        <div className="rr-notice rr-notice--warning" data-cy="autosave-failed">
          <div className="rr-notice-text">
            <strong>{draftNotice.title}.</strong> {draftNotice.messages[0]} Your text is still here; it is saved again
            with your next change, or now with Try again.
          </div>
          <button
            type="button"
            className="rpt-outline-button"
            onClick={() => {
              setDraftNotice(null);
              void service.retrySave();
            }}
          >
            Try again
          </button>
          <button type="button" className="rpt-icon-button" aria-label="Dismiss" onClick={() => setDraftNotice(null)}>
            ×
          </button>
        </div>
      )}
      {letter.newerElsewhere && (
        <div className="rr-notice rr-notice--warning" role="alert" data-cy="newer-letter">
          <div className="rr-notice-text">
            <strong>This report was changed somewhere else.</strong> Your changes here are not saved. Keep yours to
            replace the newer version, or show the newer one and drop your changes here.
          </div>
          <button type="button" className="rpt-outline-button" onClick={() => void service.keepMyLetter()}>
            Keep mine
          </button>
          <button type="button" className="rpt-outline-button" onClick={() => void service.showNewerLetter()}>
            Show newer
          </button>
        </div>
      )}
      {replaced && (
        <div className="rr-notice" role="status" data-cy="letter-replaced">
          <div className="rr-notice-text">
            {replaced.signed
              ? `This report was signed somewhere else, so the signed version is shown.${replaced.lost ? ' Your changes here were not saved.' : ''}`
              : 'This report was changed somewhere else, so the newer version is shown.'}
          </div>
          <button type="button" className="rpt-icon-button" aria-label="Dismiss" onClick={() => setReplaced(null)}>
            ×
          </button>
        </div>
      )}
      {letter.leftUnsaved && (
        <div className="rr-notice rr-notice--warning" role="alert" data-cy="left-autosave-failed">
          <div className="rr-notice-text">
            <strong>Your last changes to the previous report are not saved yet.</strong> They are kept here and
            tried again on their own, and when you open that report again.
          </div>
          <button type="button" className="rpt-outline-button" onClick={() => void service.retrySave()}>
            Try again
          </button>
        </div>
      )}
      {leftNotice && (
        <div className="rr-notice rr-notice--warning" role="alert" data-cy="left-autosave-lost">
          <div className="rr-notice-text">
            <strong>{leftNotice.title}.</strong> {leftNotice.messages[0]}
          </div>
          <button type="button" className="rpt-icon-button" aria-label="Dismiss" onClick={() => setLeftNotice(null)}>
            ×
          </button>
        </div>
      )}
      {notice && (
        <div className="rr-notice" role="status">
          <div className="rr-notice-text">
            {notice.shown
              ? `${notice.findings.length} finding${notice.findings.length === 1 ? '' : 's'} did not fit a field in this template and ${notice.findings.length === 1 ? 'was' : 'were'} added under Other.`
              : `${notice.findings.length} finding${notice.findings.length === 1 ? '' : 's'} did not fit a field in this template, and the template has no Other field to hold ${notice.findings.length === 1 ? 'it' : 'them'}:`}
            {!notice.shown && (
              <ul>
                {notice.findings.map(finding => (
                  <li key={String(finding.itemID)}>
                    {finding.organ ? `${finding.organ}: ` : ''}
                    {finding.itemText}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <button type="button" className="rpt-icon-button" aria-label="Dismiss" onClick={() => setNotice(null)}>
            ×
          </button>
        </div>
      )}
    </div>
  );
}

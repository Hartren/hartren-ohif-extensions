import React, { useEffect, useId, useRef, useState } from 'react';
import { resolvePresentation } from '../../sdk/hartrenConfig';
import { REPORT_CHECK_HEADING, jumpToCheckSection, reportCheckCategoryLabel, summarizeReportCheckCategories, type ReportCheckResult } from '../reportCheck';
import type ReportingDataService from '../service/ReportingDataService';
import { useServiceVersion } from './useServiceVersion';
import { REPORTING_EVENTS } from '../service/events';
import { CheckReportIcon, ChevronDownIcon, ChevronUpIcon, CloseIcon, HighlightIcon } from './panelIcons';
import { PanelSlot, usePanelChrome } from './PanelNotices';
import SplitButton from './SplitButton';

const EVENTS = [REPORTING_EVENTS.REPORT_CHECK_CHANGED, REPORTING_EVENTS.LETTER_CHANGED, REPORTING_EVENTS.SESSION_CHANGED] as const;

export const AUTO_CHECK_LABEL = 'Auto-check before Sign';

/** Check report, its results and the AI highlights toggle. */
export default function ReportCheckControls({
  service,
  checkEnabled,
  highlightEnabled,
  highlightsVisible,
  onToggleHighlights,
  documentRef,
  visible = true,
}: {
  service: ReportingDataService;
  checkEnabled: boolean;
  highlightEnabled: boolean;
  highlightsVisible: boolean;
  onToggleHighlights: () => void;
  documentRef: React.RefObject<HTMLElement>;
  visible?: boolean;
}) {
  useServiceVersion(service, EVENTS);
  const chrome = usePanelChrome();
  const presentation = resolvePresentation();
  const mode = presentation.reportCheckResults;
  const overlay = mode !== 'inline';
  const narrow = chrome?.narrow ?? false;
  const state = (checkEnabled && service.getReportCheckState?.()) || { result: null, loading: false, dismissed: false, error: '' };
  const result: ReportCheckResult | null = state.result && !state.dismissed ? state.result : null;
  const error = state.error || '';
  const current: ReportCheckResult | string | null = result ?? (error || null);
  // Collapsed only for the results it was collapsed on: new results open again.
  const [collapsedFor, setCollapsedFor] = useState<ReportCheckResult | string | null>(null);
  const [breakdownOpen, setBreakdownOpen] = useState(false);
  const collapsed = overlay && current !== null && collapsedFor === current;
  const open = current !== null && !collapsed;
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const breakdownId = useId();
  const [announcement, setAnnouncement] = useState('');

  useEffect(() => {
    setCollapsedFor(previous => (previous === current ? previous : null));
    setBreakdownOpen(false);
    setAnnouncement(result ? `${REPORT_CHECK_HEADING}: ${result.items.length === 0 ? 'no possible issues' : `${result.items.length} possible ${result.items.length === 1 ? 'issue' : 'issues'}`}` : '');
  }, [current, result]);

  if (!checkEnabled && !highlightEnabled) return null;
  if (!visible) return null;

  const count = result ? result.items.length : 0;
  const showCount = collapsed && !!result;
  const label = state.loading ? 'Checking…' : 'Check report';
  const name = showCount ? `${label} · ${count}` : label;
  const tip = showCount ? `${name}. Show the results again` : collapsed ? `${label}. Show the results again` : label;
  const collapse = (refocus: boolean) => {
    setCollapsedFor(current);
    if (refocus) buttonRef.current?.focus();
  };
  const dispatchViewerEvent = (detail: Record<string, unknown>) => {
    if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
      window.dispatchEvent(new CustomEvent('hartren:host-viewer-event', { detail }));
    }
  };
  const dismiss = () => {
    setCollapsedFor(null);
    service.dismissReportCheck?.();
    dispatchViewerEvent({ type: 'report.checkItemResolved', action: 'dismissed' });
    buttonRef.current?.focus();
  };
  const onCheck = () => {
    if (collapsed) {
      setCollapsedFor(null);
      return;
    }
    void service.checkReport?.({ background: false });
  };
  const jump = (section: string, itemId?: string, category?: string) => {
    if (overlay && narrow) collapse(false);
    jumpToCheckSection(documentRef.current, section);
    dispatchViewerEvent({ type: 'report.checkItemJumped', itemId, category });
  };
  const highlightTip = highlightsVisible ? 'Hide AI highlights' : 'Show AI highlights';

  const results = open ? (
    <div
      id={panelId}
      className="rr-check-panel"
      data-mode={mode}
      role="region"
      aria-label={REPORT_CHECK_HEADING}
      data-testid="report-check-panel"
      data-hartren-slot="reporting.check-drawer"
      style={{ '--rpt-check-max': `${presentation.reportCheckMaxHeight}%` } as React.CSSProperties}
      onKeyDown={event => {
        if (overlay && event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          collapse(true);
        }
      }}
    >
      <div className="rr-check-panel-head">
        <strong>{REPORT_CHECK_HEADING}</strong>
        {result && count > 0 && <span className="rr-check-total">{count}</span>}
        <span className="rr-check-head-gap" />
        {result && (
          <button
            type="button"
            className="rr-check-breakdown-toggle"
            data-testid="report-check-breakdown-toggle"
            aria-expanded={breakdownOpen}
            aria-controls={breakdownOpen ? breakdownId : undefined}
            onClick={() => setBreakdownOpen(open => !open)}
          >
            {breakdownOpen ? 'Hide categories' : 'Show categories'}
          </button>
        )}
        {error && !result && (
          <button
            type="button"
            className="rpt-notice-action rr-check-again"
            data-testid="check-report-again"
            disabled={state.loading}
            title="Run the check again"
            onClick={() => void service.checkReport?.({ background: false })}
          >
            Try again
          </button>
        )}
        {overlay && (
          <button type="button" className="rpt-icon-button" aria-label="Collapse report check" title="Collapse" onClick={() => collapse(true)}>
            {mode === 'drawer' ? <ChevronDownIcon /> : <ChevronUpIcon />}
          </button>
        )}
        <button type="button" className="rpt-icon-button" aria-label="Dismiss report check" title="Dismiss" onClick={dismiss}>
          <CloseIcon />
        </button>
      </div>
      <div className="rr-check-body" tabIndex={0} role="group" aria-label="Results">
        {error && !result ? (
          <p className="rr-check-error" role="alert" data-testid="report-check-error">{error}</p>
        ) : result && count === 0 ? (
          <p className="rr-check-empty">No possible issues flagged in the current draft.</p>
        ) : !breakdownOpen ? (
          <ul className="rr-check-list">
            {result?.items.map(item => (
              <li key={item.id} data-hartren-slot="reporting.check-item" className={`rr-check-item rr-check-item--${item.severity}`}>
                <div className="rr-check-item-main">
                  <span className="rr-check-cat">{reportCheckCategoryLabel(item.category)}</span>
                  {item.section ? (
                    <button type="button" className="rr-link rr-check-jump" onClick={() => jump(item.section, item.id, item.category)}>
                      {item.section}
                    </button>
                  ) : null}
                  <span className="rr-check-summary">{item.summary}</span>
                  {item.quote ? <em className="rr-check-quote">“{item.quote}”</em> : null}
                </div>
              </li>
            ))}
          </ul>
        ) : null}
        {result && breakdownOpen ? (
          <ul id={breakdownId} className="rr-check-breakdown" data-testid="report-check-breakdown">
            {summarizeReportCheckCategories(result).map(entry => (
              <li
                key={entry.category}
                className={`rr-check-cat-row rr-check-cat-row--${entry.status}`}
                data-testid={`report-check-category-${entry.category}`}
                data-status={entry.status}
              >
                <div className="rr-check-cat-row-head">
                  <span className={`rr-check-status-icon rr-check-status-icon--${entry.status}`} aria-hidden="true">
                    {entry.status === 'flagged' ? '!' : entry.status === 'clear' ? '✓' : '—'}
                  </span>
                  <span className="rr-check-cat-label">{entry.label}</span>
                  <span className="rr-check-cat-state">
                    {entry.status === 'flagged'
                      ? `${entry.count} flagged`
                      : entry.status === 'clear'
                        ? 'No issues flagged'
                        : 'Not applicable'}
                  </span>
                </div>
                {entry.items.length > 0 ? (
                  <ul className="rr-check-list rr-check-cat-items">
                    {entry.items.map(item => (
                      <li key={item.id} data-hartren-slot="reporting.check-item" className={`rr-check-item rr-check-item--${item.severity}`}>
                        <div className="rr-check-item-main">
                          {item.section ? (
                            <button type="button" className="rr-link rr-check-jump" onClick={() => jump(item.section, item.id, item.category)}>
                              {item.section}
                            </button>
                          ) : null}
                          <span className="rr-check-summary">{item.summary}</span>
                          {item.quote ? <em className="rr-check-quote">“{item.quote}”</em> : null}
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  ) : null;

  return (
    <>
      <PanelSlot name="controls">
        <div className="rr-review-bar" data-testid="rr-review-bar" data-narrow={narrow ? 'true' : undefined}>
          {checkEnabled && (
            <SplitButton
              menuLabel="Check report options"
              align="end"
              className="rr-check-split"
              options={[{
                label: AUTO_CHECK_LABEL,
                checked: service.isAutoCheckBeforeSign?.() ?? false,
                onChange: value => service.setAutoCheckBeforeSign?.(value),
                testId: 'auto-check-before-sign',
              }]}
            >
              <button
                ref={buttonRef}
                type="button"
                className="rr-review-btn"
                data-testid="check-report-btn"
                data-hartren-slot="reporting.check"
                disabled={state.loading}
                aria-label={name}
                title={tip}
                aria-expanded={overlay && current !== null ? open : undefined}
                aria-controls={open ? panelId : undefined}
                onClick={onCheck}
                onKeyDown={event => {
                  if (overlay && open && event.key === 'Escape') {
                    event.preventDefault();
                    event.stopPropagation();
                    collapse(true);
                  }
                }}
              >
                <CheckReportIcon />
                {!narrow && <span>{name}</span>}
                {narrow && showCount && <span className="rr-check-badge" aria-hidden="true">{count}</span>}
              </button>
            </SplitButton>
          )}
          {highlightEnabled && (
            <button
              type="button"
              className="rr-review-btn rr-review-btn--subtle rr-highlight-toggle"
              data-testid="toggle-ai-highlights"
              data-hartren-slot="reporting.ai-highlights"
              aria-pressed={highlightsVisible}
              aria-label="AI highlights"
              title={highlightTip}
              onClick={onToggleHighlights}
            >
              <HighlightIcon />
            </button>
          )}
          <span className="rpt-sr-only" role="status">{announcement}</span>
        </div>
      </PanelSlot>
      {overlay ? <PanelSlot name="overlay">{results}</PanelSlot> : results}
    </>
  );
}

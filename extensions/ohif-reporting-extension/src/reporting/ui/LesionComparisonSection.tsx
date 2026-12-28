import React, { useState } from 'react';
import {
  buildPriorLesionLinkRequest,
  changeCell,
  currentCell,
  isManuallyLinkedRow,
  lesionLabel,
  priorCell,
  priorLesionLabel,
  priorLinkErrorMessage,
  type PriorComparisonRow,
  type PriorLesionLinkRequest,
  type PriorLesionRef,
  type PriorLinkDecision,
} from '../priorComparison';

/** Records a reader's prior-link decision; resolves with the updated comparison response. */
export type PriorLinkHandler = (request: PriorLesionLinkRequest) => Promise<unknown>;

export interface LesionComparisonSectionProps {
  rows: PriorComparisonRow[];
  onJump: (row: PriorComparisonRow) => void;
  /** Current report id, sent with link decisions. */
  reportId?: string | null;
  /** Records a link decision. When omitted, or when locked, no link actions are shown. */
  onPriorLink?: PriorLinkHandler;
  /** Called with the link response after a decision is saved, so the rows can be updated. */
  onPriorLinkSaved?: (response: unknown, request: PriorLesionLinkRequest) => void;
  locked?: boolean;
}

const optionKey = (prior: PriorLesionRef, index: number) =>
  prior.priorCandidateId || prior.trackingUniqueIdentifier || prior.trackingId || String(index);

/** Prior lesion comparison table. Selecting a row asks the host to show that lesion in the viewer.
 * Unmatched rows show suggested prior matches and a manual "Link to prior..." picker when linking is available. */
export default function LesionComparisonSection({
  rows,
  onJump,
  reportId,
  onPriorLink,
  onPriorLinkSaved,
  locked = false,
}: LesionComparisonSectionProps) {
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [manualChoice, setManualChoice] = useState<Record<string, string>>({});
  if (rows.length === 0) return null;
  const canLink = typeof onPriorLink === 'function' && !locked && !!reportId;
  const stop = (event: React.SyntheticEvent) => event.stopPropagation();

  const decide = async (key: string, row: PriorComparisonRow, decision: PriorLinkDecision, prior?: PriorLesionRef | null) => {
    if (!onPriorLink || !reportId || pendingKey) return;
    const request = buildPriorLesionLinkRequest(reportId, row, decision, prior);
    setPendingKey(key);
    setErrors(prev => ({ ...prev, [key]: '' }));
    try {
      const response = await onPriorLink(request);
      onPriorLinkSaved?.(response, request);
    } catch (error) {
      setErrors(prev => ({ ...prev, [key]: priorLinkErrorMessage(error) }));
    } finally {
      setPendingKey(null);
    }
  };

  return (
    <section className="rr-group lesion-comparison" data-testid="lesion-comparison" aria-label="Prior lesion comparison">
      <h3 className="rr-group-title">
        Prior lesion comparison <span className="rr-group-hint">Matched by tracking ID</span>
      </h3>
      <table className="lesion-comparison-table" data-testid="lesion-comparison-table">
        <thead>
          <tr>
            <th scope="col">Lesion</th>
            <th scope="col">Prior</th>
            <th scope="col">Current</th>
            <th scope="col">Change</th>
            <th scope="col">Match status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => {
            const key = row.currentCandidateId || lesionLabel(row) || String(index);
            const matched = row.matchStatus === 'matched';
            const busy = pendingKey === key;
            const suggestions = !matched ? row.suggestedPriorMatches ?? [] : [];
            const options = !matched ? row.availablePriorLinks ?? [] : [];
            const showActions = canLink && !!row.currentCandidateId;
            const chosen = manualChoice[key] ?? '';
            const chosenOption = options.find((o, i) => optionKey(o, i) === chosen) ?? null;
            const error = errors[key];
            const showDetail = !matched && (suggestions.length > 0 || (showActions && options.length > 0) || !!error || busy);
            return (
              <React.Fragment key={key}>
                <tr
                  data-testid={'lesion-comparison-row-' + key}
                  data-match-status={row.matchStatus}
                  tabIndex={0}
                  role="button"
                  aria-label={'Show ' + lesionLabel(row) + ' in the viewer'}
                  onClick={() => onJump(row)}
                  onKeyDown={event => {
                    if (event.target !== event.currentTarget) return;
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      onJump(row);
                    }
                  }}
                >
                  <td>{lesionLabel(row)}</td>
                  <td>{priorCell(row)}</td>
                  <td>{currentCell(row)}</td>
                  <td>{changeCell(row)}</td>
                  <td data-testid="lesion-match-status">
                    {matched ? row.matchLabel || 'Matched' : row.matchLabel}
                    {showActions && isManuallyLinkedRow(row) ? (
                      <button
                        type="button"
                        className="lesion-link-button"
                        data-testid={'lesion-unlink-' + key}
                        disabled={pendingKey !== null}
                        onClick={event => {
                          stop(event);
                          void decide(key, row, 'unlink');
                        }}
                        onKeyDown={stop}
                      >
                        Unlink
                      </button>
                    ) : null}
                    {matched && error ? (
                      <span className="lesion-link-error" role="alert" data-testid={'lesion-link-error-' + key}>
                        {error}
                      </span>
                    ) : null}
                  </td>
                </tr>
                {showDetail ? (
                  <tr className="lesion-prior-suggestions" data-testid={'lesion-prior-suggestions-' + key}>
                    <td colSpan={5}>
                      {suggestions.length > 0 ? (
                        <div className="lesion-suggestion-list">
                          <span className="lesion-suggestion-heading">
                            Suggested prior {suggestions.length === 1 ? 'match' : 'matches'}
                            {row.suggestionAmbiguous ? ' (ambiguous, confirm)' : ''}
                          </span>
                          <ul>
                            {suggestions.map((s, i) => {
                              const sKey = optionKey(s, i);
                              const detail = [
                                s.location ?? '',
                                s.confidence + ' confidence',
                                s.reasons.join(', '),
                                s.ambiguous || s.contested ? 'ambiguous' : '',
                              ]
                                .filter(Boolean)
                                .join(' · ');
                              return (
                                <li key={sKey} data-testid={'lesion-suggestion-' + key + '-' + sKey}>
                                  <span className="lesion-suggestion-label">{priorLesionLabel(s)}</span>
                                  {detail ? <span className="lesion-suggestion-detail"> ({detail})</span> : null}
                                  {showActions ? (
                                    <>
                                      <button
                                        type="button"
                                        className="lesion-link-button"
                                        data-testid={'lesion-link-suggestion-' + key + '-' + sKey}
                                        disabled={pendingKey !== null}
                                        onClick={event => {
                                          stop(event);
                                          void decide(key, row, 'linked', s);
                                        }}
                                        onKeyDown={stop}
                                      >
                                        Link to prior
                                      </button>
                                      <button
                                        type="button"
                                        className="lesion-link-button"
                                        data-testid={'lesion-reject-suggestion-' + key + '-' + sKey}
                                        disabled={pendingKey !== null}
                                        onClick={event => {
                                          stop(event);
                                          void decide(key, row, 'notAMatch', s);
                                        }}
                                        onKeyDown={stop}
                                      >
                                        Not a match
                                      </button>
                                    </>
                                  ) : null}
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      ) : null}
                      {showActions && options.length > 0 ? (
                        <div className="lesion-manual-link">
                          <label>
                            Link to prior…{' '}
                            <select
                              data-testid={'lesion-manual-link-select-' + key}
                              value={chosen}
                              disabled={pendingKey !== null}
                              onClick={stop}
                              onKeyDown={stop}
                              onChange={event => {
                                const value = event.target.value;
                                setManualChoice(prev => ({ ...prev, [key]: value }));
                              }}
                            >
                              <option value="">Choose a prior lesion</option>
                              {options.map((o, i) => {
                                const oKey = optionKey(o, i);
                                const label = priorLesionLabel(o);
                                return (
                                  <option key={oKey} value={oKey}>
                                    {o.location ? label + ' (' + o.location + ')' : label}
                                  </option>
                                );
                              })}
                            </select>
                          </label>{' '}
                          <button
                            type="button"
                            className="lesion-link-button"
                            data-testid={'lesion-manual-link-' + key}
                            disabled={pendingKey !== null || !chosenOption}
                            onClick={event => {
                              stop(event);
                              if (chosenOption) void decide(key, row, 'linked', chosenOption);
                            }}
                            onKeyDown={stop}
                          >
                            Link
                          </button>
                        </div>
                      ) : null}
                      {busy ? (
                        <span className="lesion-link-status" role="status" data-testid={'lesion-link-pending-' + key}>
                          Saving prior link…
                        </span>
                      ) : null}
                      {error ? (
                        <span className="lesion-link-error" role="alert" data-testid={'lesion-link-error-' + key}>
                          {error}
                        </span>
                      ) : null}
                    </td>
                  </tr>
                ) : null}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

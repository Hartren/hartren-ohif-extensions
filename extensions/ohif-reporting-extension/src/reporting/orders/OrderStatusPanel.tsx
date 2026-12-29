import React, { useEffect, useRef, useState } from 'react';
import { resolvePresentation } from '../../sdk/hartrenConfig';
import { PanelNotice } from '../ui/PanelNotices';
import { allResultsSent, isActiveOrder, isAttachable, lockedLabel, preChecked, signedReportLinks } from './orderMatch';
import type { MatchStatus, OrderKey, OrderMatch, OrderSummary } from './orderMatch';
import { isDismissible } from './OrderStatus';
import type { OrderState, OrderStatus } from './OrderStatus';

/** The chip text for each status. */
export const STATUS_LABELS: Record<MatchStatus, string> = {
  matched: 'Order matched',
  ambiguous: 'Choose orders',
  noOrder: 'No order yet',
  missingIdentifiers: 'No order identifiers',
  cancelled: 'Order cancelled',
  mismatch: 'Order mismatch',
  disabled: '',
};

function statusText(match: OrderMatch): string | null {
  switch (match.status) {
    case 'matched':
      return null;
    case 'ambiguous':
      return 'This accession has more than one order. Choose the ones this report answers.';
    case 'noOrder':
      return 'No order has arrived for this study yet.';
    case 'missingIdentifiers':
      return 'The study has no accession number or Study Instance UID to match an order with.';
    case 'cancelled':
      return match.orders.some(isActiveOrder)
        ? 'The order this report answered was cancelled. Choose the orders this report answers.'
        : 'The order for this study was cancelled.';
    case 'mismatch':
      return 'The order with this accession belongs to a different study. Check the study before you sign.';
    case 'disabled':
      return null;
    default: {
      const exhaustive: never = match.status;
      return exhaustive;
    }
  }
}

// Placeholder copy; Strategist · CMO may reword it.
export const ALL_SENT_TEXT = 'Results were already sent for every order on this accession. To change the report, add an addendum to the signed report.';
export const ADDENDUM_UNAVAILABLE = "Addendum isn't available here yet.";

/** Greyed out: struck through when cancelled, dimmed when its result is already sent. */
const lockedClass = (locked: string | null): string => (locked === 'Cancelled' ? 'rr-orders-cancelled' : locked ? 'rr-orders-sent' : '');

/** States whose details open by themselves. */
const ATTENTION: readonly MatchStatus[] = ['ambiguous', 'cancelled', 'mismatch'];

const procedureOf = (order: OrderSummary): string => order.procedureText ?? order.procedureCode ?? '';

function OrderText({ order, locked }: { order: OrderSummary; locked: string | null }) {
  const procedure = procedureOf(order);
  const meta = [order.accession ? `Accession ${order.accession}` : null, order.orderingProviderName].filter(Boolean).join(' · ');
  return (
    <>
      <span className="rr-orders-body">
        <span className="rr-orders-procedure" title={procedure || undefined}>{procedure || meta}</span>
        {procedure && meta && <span className="rr-orders-meta">{meta}</span>}
      </span>
      {locked && <span className="rr-orders-locked">{locked}</span>}
    </>
  );
}

/** The short detail after the status on the one-line summary. */
function summaryOf(match: OrderMatch, shown: OrderSummary[]): string {
  if (shown.length === 1 && match.status !== 'ambiguous') return procedureOf(shown[0]);
  return shown.length > 0 ? `${shown.length} ${shown.length === 1 ? 'order' : 'orders'}` : '';
}

function sameKeys(a: Set<OrderKey>, b: Set<OrderKey>): boolean {
  return a.size === b.size && [...a].every(key => b.has(key));
}

function useOrderState(orders: OrderStatus): OrderState {
  const [state, setState] = useState<OrderState>(orders.getState());
  useEffect(() => {
    setState(orders.getState());
    return orders.subscribe(setState);
  }, [orders]);
  return state;
}

/**
 * The report's HL7 order in the Reporting panel: a status chip, the order, and, when one accession has several
 * orders, the pre-checked list the radiologist confirms. Shows nothing while HL7 is off for the tenant.
 */
export default function OrderStatusPanel({ orders, reportId, signed = false }: { orders: OrderStatus; reportId: string | null; signed?: boolean }) {
  const state = useOrderState(orders);
  const [checked, setChecked] = useState<Set<OrderKey>>(new Set());
  const match = state.kind === 'ready' ? state.match : null;

  useEffect(() => {
    void orders.check();
  }, [orders, reportId]);

  useEffect(() => {
    setChecked(match ? preChecked(match) : new Set());
  }, [match]);

  const [open, setOpen] = useState(false);
  // The order state last seen for this report: details open by themselves once per state.
  const seen = useRef<string | null>(null);
  const current = state.kind === 'ready' && state.reportId === reportId ? state.match : null;
  const stateKey = current ? `${reportId}:${current.status}` : null;
  const attention = !!current && ATTENTION.includes(current.status) && !current.frozen && !signed;
  useEffect(() => {
    if (!stateKey || seen.current === stateKey) return;
    seen.current = stateKey;
    setOpen(attention && resolvePresentation().autoOpenOrderDetails);
  }, [stateKey, attention]);

  const confirm = async (keys: OrderKey[]) => {
    await orders.confirm(keys);
    const after = orders.getState();
    if (after.kind === 'ready' && !after.confirmError) {
      seen.current = `${after.reportId}:${after.match.status}`;
      setOpen(false);
    } else {
      if (after.kind === 'ready') seen.current = `${after.reportId}:${after.match.status}`;
      setOpen(true);
    }
  };

  if (state.kind === 'idle' || state.kind === 'hidden') {
    return null;
  }
  if (state.kind === 'ready' && state.reportId !== reportId) {
    // An answer for another report is never shown.
    return null;
  }
  if (state.kind === 'checking') {
    return <PanelNotice id="orders" priority="info" live="status" dataCy="order-status" text="Checking the order…" />;
  }
  if (state.kind === 'unavailable') {
    return (
      <PanelNotice
        id="orders"
        priority="order"
        tone="warning"
        live="status"
        dataCy="order-status"
        text="Order status is unavailable."
        actions={[{ label: 'Try again', onClick: () => void orders.check() }]}
      />
    );
  }

  if (orders.isDismissed()) {
    // Closed for this study; it shows again when the answer changes (for example, an order arrives).
    return null;
  }

  const ready = state.match;
  // Every order already has its result: nothing is left to confirm, only an addendum to the signed report.
  const allSent = !ready.frozen && allResultsSent(ready);
  const showList = ready.canConfirm && !ready.frozen && !allSent && ready.orders.some(isAttachable);
  const initial = preChecked(ready);
  const needsConfirm = ready.status === 'ambiguous' || ready.status === 'cancelled';
  const canSubmit = checked.size > 0 && !state.confirming && (needsConfirm || !sameKeys(checked, initial));
  const text = allSent ? ALL_SENT_TEXT : statusText(ready);
  const signedLinks = allSent ? signedReportLinks(ready.orders) : [];
  const warn = ready.status !== 'matched';
  const title = ready.frozen ? 'Signed with orders' : STATUS_LABELS[ready.status];
  const listed = ready.orders.filter(order => order.confirmed || ready.status !== 'matched' || allSent);
  const summary = summaryOf(ready, listed.length ? listed : ready.orders);
  const needsAttention = !ready.frozen && (ATTENTION.includes(ready.status) || !!state.confirmError);
  const checkAgain = (ready.status === 'noOrder' || ready.status === 'mismatch') && !ready.frozen;
  const explanation = (
    <div className="rr-orders-explain">
      <h3 className="rr-orders-title">{title}</h3>
      {text && <p className="rr-orders-text">{text}</p>}
    </div>
  );

  const details = (
    <div className={`rr-orders${warn ? ' rr-orders--warning' : ''}`} data-cy="order-details" data-status={ready.status}>
      {!showList && (
        <div className="rr-orders-head">
          {explanation}
          {checkAgain && (
            <button type="button" className="rpt-outline-button" onClick={() => void orders.check()}>
              Check again
            </button>
          )}
        </div>
      )}

      {!showList && listed.length > 0 && (
        <ul className="rr-orders-list">
          {listed.map(order => {
            const locked = lockedLabel(order);
            return (
              <li key={order.orderKey} className={lockedClass(locked) || undefined} data-locked={locked ?? undefined}>
                <OrderText order={order} locked={locked} />
              </li>
            );
          })}
        </ul>
      )}

      {allSent && (
        <div className="rr-orders-confirm" data-cy="order-all-sent">
          {signedLinks.map(link => (
            <a key={link.url} href={link.url} target="_blank" rel="noopener noreferrer">
              {signedLinks.length > 1
                ? `Open the signed report (${link.orders.map(o => o.procedureText ?? o.procedureCode ?? 'order').join(', ')})`
                : 'Open the signed report'}
            </a>
          ))}
          {/* An addendum resends as a corrected result (status C) to these orders; the action is not built yet. */}
          <button type="button" className="rpt-outline-button" disabled aria-describedby="rr-addendum-why">
            Addendum
          </button>
          <span id="rr-addendum-why" className="rr-orders-text">
            {ADDENDUM_UNAVAILABLE}
          </span>
        </div>
      )}

      {showList && (
        <form
          className="rr-orders-confirm"
          onSubmit={event => {
            event.preventDefault();
            if (canSubmit) {
              void confirm(ready.orders.filter(order => isAttachable(order) && checked.has(order.orderKey)).map(order => order.orderKey));
            }
          }}
        >
          <div className="rr-orders-head">
            {explanation}
            {checkAgain && (
              <button type="button" className="rpt-outline-button" onClick={() => void orders.check()}>
                Check again
              </button>
            )}
            <button type="submit" className="rpt-outline-button" data-emphasis="true" disabled={!canSubmit}>
              {state.confirming ? 'Saving…' : needsConfirm ? 'Confirm' : 'Update'}
            </button>
          </div>
          <fieldset disabled={state.confirming} aria-label="Orders this report answers">
            {ready.orders.map(order => {
              // Result sent and Cancelled stay in the list, greyed out and never checked.
              const locked = lockedLabel(order);
              return (
                <label key={order.orderKey} className={`rr-orders-option ${lockedClass(locked)}`.trim()} data-locked={locked ?? undefined}>
                  <input
                    type="checkbox"
                    disabled={locked !== null}
                    checked={locked === null && checked.has(order.orderKey)}
                    onChange={event => {
                      const next = new Set(checked);
                      if (event.target.checked) {
                        next.add(order.orderKey);
                      } else {
                        next.delete(order.orderKey);
                      }
                      setChecked(next);
                    }}
                  />
                  <OrderText order={order} locked={locked} />
                </label>
              );
            })}
          </fieldset>
          {checked.size === 0 && <p className="rr-orders-text">Choose at least one order.</p>}
        </form>
      )}

      {state.confirmError && (
        <p className="rr-orders-text rr-orders-error" role="alert">
          {state.confirmError}
        </p>
      )}

      {ready.examReason && (
        <p className="rr-orders-reason">
          <span className="rr-orders-reason-label">Exam reason:</span> {ready.examReason}
        </p>
      )}
    </div>
  );

  return (
    <PanelNotice
      id="orders"
      priority={needsAttention ? 'order' : 'info'}
      tone={warn ? 'warning' : 'info'}
      live="status"
      dataCy="order-status"
      dataStatus={ready.status}
      title={title}
      text={summary ? `· ${summary}` : undefined}
      details={details}
      detailsLabel={title}
      detailsAction={needsAttention ? 'Review' : 'Details'}
      open={open}
      onOpenChange={setOpen}
      onDismiss={isDismissible(ready) ? () => orders.dismiss() : undefined}
      dismissLabel="Hide the order status for this study"
      dismissTitle="Hide for this study"
    />
  );
}

import React, { useSyncExternalStore } from 'react';
import type { OrderLookup } from './orderLookup';
import { badgeFor } from './orderQuery';
import type { OrderQueryStatus } from './orderQuery';

const TONE: Record<string, string> = {
  Ordered: 'border-sky-400/50 text-sky-200',
  Signed: 'border-white/30 text-white/80',
  'Result sent': 'border-emerald-400/50 text-emerald-200',
  'Result failed': 'border-red-400/60 text-red-200',
};

/** The badge for one study row: the accession's order status, or nothing. */
export function OrderBadge({ lookup, accession }: { lookup: OrderLookup; accession: string | null | undefined }) {
  // A string snapshot, so React sees the same value until the status really changes.
  const snapshot = useSyncExternalStore(
    lookup.subscribe,
    () => {
      if (!accession) return 'none';
      const state = lookup.get(accession);
      return state.kind === 'order' ? state.status : state.kind;
    },
    () => 'none'
  );
  const label = snapshot === 'none' || snapshot === 'pending' ? null : badgeFor(snapshot as OrderQueryStatus);
  if (!label) return null;
  return (
    <span
      data-cy="study-order-badge"
      className={`inline-flex items-center rounded border px-1.5 py-px text-[11px] leading-4 ${TONE[label] ?? ''}`}
    >
      {label}
    </span>
  );
}

type Column = { id?: string; cell?: unknown } & Record<string, unknown>;
type CellContext = { row: { original?: { accession?: string }; getValue?: (id: string) => unknown } };

/**
 * Adds the order badge to the study list's Accession cell (`workList.columns`), so a tenant without orders sees
 * no new column. Other columns, and a list without an Accession column, are left as they are.
 */
export function withOrderBadge(columns: unknown, lookup: OrderLookup): unknown {
  if (!Array.isArray(columns)) return columns;
  return columns.map((column: Column) => {
    if (!column || column.id !== 'accession') return column;
    return {
      ...column,
      cell: ({ row }: CellContext) => {
        const accession = row.original?.accession ?? (row.getValue?.('accession') as string | undefined) ?? '';
        return (
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate">{accession}</span>
            <OrderBadge lookup={lookup} accession={accession} />
          </div>
        );
      },
    };
  });
}

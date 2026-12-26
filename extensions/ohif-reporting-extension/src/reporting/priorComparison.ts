/**
 * Prior lesion comparison rows from POST /StructuredReport/prior-comparison.
 * Matching and deltas are computed by the server; this only reads and formats the rows.
 */

export interface PriorComparisonDelta {
  name: string;
  unit: string;
  priorValue?: number;
  currentValue: number;
  changeValue?: number;
  changePct?: number;
}

export interface PriorComparisonRow {
  currentCandidateId: string | null;
  label: string;
  trackingId: string | null;
  matchStatus: 'matched' | 'unmatched';
  matchLabel: string;
  measurements: PriorComparisonDelta[];
}

export const UNMATCHED_PRIOR_LABEL = 'No prior match, confirm';

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const pick = (r: Rec, a: string, b: string): unknown => (r[a] !== undefined ? r[a] : r[b]);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);

export function parsePriorComparisonRows(response: unknown): PriorComparisonRow[] {
  const raw = isRec(response) ? pick(response, 'rows', 'Rows') : response;
  if (!Array.isArray(raw)) return [];
  const rows: PriorComparisonRow[] = [];
  for (const r of raw) {
    if (!isRec(r)) continue;
    const matched = String(pick(r, 'matchStatus', 'MatchStatus') ?? '').toLowerCase() === 'matched';
    const ms = pick(r, 'measurements', 'Measurements');
    const measurements: PriorComparisonDelta[] = [];
    for (const m of Array.isArray(ms) ? ms : []) {
      if (!isRec(m)) continue;
      const currentValue = num(pick(m, 'currentValue', 'CurrentValue'));
      if (currentValue === undefined) continue;
      const unit = pick(m, 'unit', 'Unit');
      measurements.push({
        name: String(pick(m, 'name', 'Name') ?? ''),
        unit: typeof unit === 'string' ? unit : '',
        currentValue,
        ...(num(pick(m, 'priorValue', 'PriorValue')) !== undefined ? { priorValue: num(pick(m, 'priorValue', 'PriorValue')) } : {}),
        ...(num(pick(m, 'changeValue', 'ChangeValue')) !== undefined ? { changeValue: num(pick(m, 'changeValue', 'ChangeValue')) } : {}),
        ...(num(pick(m, 'changePct', 'ChangePct')) !== undefined ? { changePct: num(pick(m, 'changePct', 'ChangePct')) } : {}),
      });
    }
    rows.push({
      currentCandidateId: str(pick(r, 'currentCandidateId', 'CurrentCandidateId')),
      label: String(pick(r, 'label', 'Label') ?? ''),
      trackingId: str(pick(r, 'trackingId', 'TrackingId')),
      matchStatus: matched ? 'matched' : 'unmatched',
      matchLabel: matched ? 'Matched' : str(pick(r, 'matchLabel', 'MatchLabel')) ?? UNMATCHED_PRIOR_LABEL,
      measurements,
    });
  }
  return rows;
}

const signed = (v: number) => (v > 0 ? '+' + v : String(v));
const withUnit = (v: number, unit: string) => (unit.trim() ? v + ' ' + unit.trim() : String(v));

export function lesionLabel(row: PriorComparisonRow): string {
  return row.trackingId?.trim() || row.label?.trim() || row.currentCandidateId || '';
}

export function priorCell(row: PriorComparisonRow): string {
  if (row.matchStatus !== 'matched') return '\u2014';
  const parts = row.measurements
    .filter(d => d.priorValue !== undefined)
    .map(d => d.name + ': ' + withUnit(d.priorValue as number, d.unit));
  return parts.length ? parts.join('; ') : '\u2014';
}

export function currentCell(row: PriorComparisonRow): string {
  const parts = row.measurements.map(d => d.name + ': ' + withUnit(d.currentValue, d.unit));
  return parts.length ? parts.join('; ') : '\u2014';
}

function deltaText(d: PriorComparisonDelta): string {
  if (d.changeValue === undefined) return '\u2014';
  const unit = d.unit.trim();
  const abs = unit ? signed(d.changeValue) + ' ' + unit : signed(d.changeValue);
  return d.changePct !== undefined ? abs + ' (' + signed(d.changePct) + '%)' : abs;
}

export function changeCell(row: PriorComparisonRow): string {
  if (row.matchStatus !== 'matched') return '\u2014';
  const parts = row.measurements
    .filter(d => d.changeValue !== undefined)
    .map(d => (row.measurements.length > 1 ? d.name + ': ' + deltaText(d) : deltaText(d)));
  return parts.length ? parts.join('; ') : '\u2014';
}

/** Draft facts for Generate, one line per current lesion. */
export function comparisonFactsForRows(rows: readonly PriorComparisonRow[]): string[] {
  return rows.map(row => {
    const lesion = lesionLabel(row);
    if (row.matchStatus === 'unmatched') {
      const current = currentCell(row);
      return current !== '\u2014' ? lesion + ': ' + current + ' (' + UNMATCHED_PRIOR_LABEL + ').' : lesion + ': ' + UNMATCHED_PRIOR_LABEL + '.';
    }
    const parts = row.measurements.map(d => {
      const current = withUnit(d.currentValue, d.unit);
      if (d.priorValue === undefined) return d.name + ' ' + current;
      const prior = withUnit(d.priorValue, d.unit);
      const change = deltaText(d);
      return change !== '\u2014' ? d.name + ' ' + current + ' (prior ' + prior + ', ' + change + ')' : d.name + ' ' + current + ' (prior ' + prior + ')';
    });
    return parts.length ? lesion + ': ' + parts.join('; ') + '.' : lesion + ': matched to prior.';
  });
}

type ItemLike = Record<string, unknown>;

function rec(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : null;
}

function timepointOf(i: ItemLike): string {
  const t = rec(i.tracking ?? i.Tracking);
  return String(t?.timepoint ?? t?.Timepoint ?? '').toLowerCase();
}

/** True when the report has a prior to compare: a PriorReport item or a prior-timepoint candidate. */
export function hasPriorForComparison(items: readonly unknown[]): boolean {
  return items.some(i => i != null && (i.itemType === 'PriorReport' || timepointOf(i) === 'prior'));
}

/** True when the report has a reviewed (accepted or edited) current candidate. */
export function hasReviewedCurrentCandidate(items: readonly unknown[]): boolean {
  return items.some(raw => {
    const i = rec(raw) as ItemLike;
    if (i == null) return false;
    const source = String(i.source ?? i.Source ?? '').toLowerCase();
    if ((source !== 'dicomsr' && source !== 'externalai') || i.itemType === 'PriorReport') return false;
    if (timepointOf(i) === 'prior') return false;
    const review = rec(i.review ?? i.Review ?? i.reviewDecision ?? i.ReviewDecision);
    const state = String(review?.state ?? review?.State ?? 'pending').toLowerCase();
    return state === 'accepted' || state === 'edited';
  });
}

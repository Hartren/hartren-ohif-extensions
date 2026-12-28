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
  /** How a matched row was paired, for example trackingUniqueIdentifier, trackingId or manualLink. */
  matchedBy?: string | null;
  matchLabel: string;
  measurements: PriorComparisonDelta[];
  /** Ranked suggestions for an unmatched current lesion. Absent on matched rows. */
  suggestedPriorMatches?: SuggestedPriorMatch[];
  suggestionAmbiguous?: boolean;
  rejectedPriorCandidateIds?: string[];
  /** Prior lesions offered for manual linking. Absent on matched rows. */
  availablePriorLinks?: PriorLinkOption[];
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
    const rawSuggestions = pick(r, 'suggestedPriorMatches', 'SuggestedPriorMatches');
    const suggestions = !matched && Array.isArray(rawSuggestions)
      ? rawSuggestions.map(parseSuggestion).filter((x): x is SuggestedPriorMatch => x !== null)
      : [];
    const rawOptions = pick(r, 'availablePriorLinks', 'AvailablePriorLinks');
    const options = !matched && Array.isArray(rawOptions)
      ? rawOptions.map(parseLinkOption).filter((x): x is PriorLinkOption => x !== null)
      : [];
    const rejected = strings(pick(r, 'rejectedPriorCandidateIds', 'RejectedPriorCandidateIds'));
    const ambiguous = pick(r, 'suggestionAmbiguous', 'SuggestionAmbiguous');
    const matchLabel = str(pick(r, 'matchLabel', 'MatchLabel'));
    rows.push({
      currentCandidateId: str(pick(r, 'currentCandidateId', 'CurrentCandidateId')),
      label: String(pick(r, 'label', 'Label') ?? ''),
      trackingId: str(pick(r, 'trackingId', 'TrackingId')),
      matchStatus: matched ? 'matched' : 'unmatched',
      matchedBy: str(pick(r, 'matchedBy', 'MatchedBy')),
      matchLabel: matched ? matchLabel ?? 'Matched' : matchLabel ?? UNMATCHED_PRIOR_LABEL,
      measurements,
      ...(suggestions.length ? { suggestedPriorMatches: suggestions } : {}),
      ...(typeof ambiguous === 'boolean' && !matched ? { suggestionAmbiguous: ambiguous } : {}),
      ...(rejected.length ? { rejectedPriorCandidateIds: rejected } : {}),
      ...(options.length ? { availablePriorLinks: options } : {}),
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

/** Structured coded concept of an anatomical finding site: scheme + code, for example SCT 41224006. */
export interface FindingSiteCode {
  scheme: string;
  code: string;
  meaning?: string;
}

export type PriorMatchConfidence = 'high' | 'medium' | 'low';

/** One non-binding suggested prior lesion for an unmatched current lesion. */
export interface SuggestedPriorMatch {
  priorCandidateId: string | null;
  label: string;
  trackingId: string | null;
  trackingUniqueIdentifier: string | null;
  location: string | null;
  /** 1 for the best suggestion. */
  rank: number;
  score?: number;
  confidence: PriorMatchConfidence;
  reasons: string[];
  contested: boolean;
  ambiguous: boolean;
}

/** One prior lesion offered for a manual "Link to prior...". */
export interface PriorLinkOption {
  priorCandidateId: string | null;
  label: string;
  trackingId: string | null;
  trackingUniqueIdentifier: string | null;
  location: string | null;
}

/** Decisions a reader can record for a current lesion's prior link. */
export type PriorLinkDecision = 'linked' | 'notAMatch' | 'unlink';

/** Body of POST /StructuredReport/prior-comparison/link. */
export interface PriorLesionLinkRequest {
  reportId: string;
  /** Item id of the current lesion on the report. */
  currentItemId: string;
  decision: PriorLinkDecision;
  priorCandidateId?: string;
  priorTrackingId?: string;
  priorTrackingUniqueIdentifier?: string;
}

export interface PriorLesionRef {
  priorCandidateId?: string | null;
  trackingId?: string | null;
  trackingUniqueIdentifier?: string | null;
}

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '') : [];

function parseSuggestion(raw: unknown, index: number): SuggestedPriorMatch | null {
  if (!isRec(raw)) return null;
  const priorCandidateId = str(pick(raw, 'priorCandidateId', 'PriorCandidateId'));
  const trackingId = str(pick(raw, 'trackingId', 'TrackingId'));
  const trackingUniqueIdentifier = str(pick(raw, 'trackingUniqueIdentifier', 'TrackingUniqueIdentifier'));
  if (!priorCandidateId && !trackingId && !trackingUniqueIdentifier) return null;
  const confidence = String(pick(raw, 'confidence', 'Confidence') ?? '').toLowerCase();
  const score = num(pick(raw, 'score', 'Score'));
  return {
    priorCandidateId,
    label: String(pick(raw, 'label', 'Label') ?? ''),
    trackingId,
    trackingUniqueIdentifier,
    location: str(pick(raw, 'location', 'Location')),
    rank: num(pick(raw, 'rank', 'Rank')) ?? index + 1,
    ...(score !== undefined ? { score } : {}),
    confidence: confidence === 'high' || confidence === 'medium' ? confidence : 'low',
    reasons: strings(pick(raw, 'reasons', 'Reasons')),
    contested: pick(raw, 'contested', 'Contested') === true,
    ambiguous: pick(raw, 'ambiguous', 'Ambiguous') === true,
  };
}

function parseLinkOption(raw: unknown): PriorLinkOption | null {
  if (!isRec(raw)) return null;
  const priorCandidateId = str(pick(raw, 'priorCandidateId', 'PriorCandidateId'));
  const trackingId = str(pick(raw, 'trackingId', 'TrackingId'));
  const trackingUniqueIdentifier = str(pick(raw, 'trackingUniqueIdentifier', 'TrackingUniqueIdentifier'));
  if (!priorCandidateId && !trackingId && !trackingUniqueIdentifier) return null;
  return {
    priorCandidateId,
    label: String(pick(raw, 'label', 'Label') ?? ''),
    trackingId,
    trackingUniqueIdentifier,
    location: str(pick(raw, 'location', 'Location')),
  };
}

/** Display name of a suggested or available prior lesion. */
export function priorLesionLabel(prior: PriorLesionRef & { label?: string }): string {
  return prior.label?.trim() || prior.trackingId?.trim() || prior.trackingUniqueIdentifier?.trim() || prior.priorCandidateId || '';
}

/** True when the row was matched by a reader's confirmed link (so it can be unlinked). */
export function isManuallyLinkedRow(row: PriorComparisonRow): boolean {
  return row.matchStatus === 'matched' && String(row.matchedBy ?? '').toLowerCase() === 'manuallink';
}

/** Builds the link request body for one decision. */
export function buildPriorLesionLinkRequest(
  reportId: string,
  row: PriorComparisonRow,
  decision: PriorLinkDecision,
  prior?: PriorLesionRef | null
): PriorLesionLinkRequest {
  const useUid = !prior?.priorCandidateId && !!prior?.trackingUniqueIdentifier;
  const useTid = !prior?.priorCandidateId && !prior?.trackingUniqueIdentifier && !!prior?.trackingId;
  return {
    reportId,
    currentItemId: row.currentCandidateId ?? '',
    decision,
    ...(decision !== 'unlink' && prior?.priorCandidateId ? { priorCandidateId: prior.priorCandidateId } : {}),
    ...(decision !== 'unlink' && useUid ? { priorTrackingUniqueIdentifier: prior?.trackingUniqueIdentifier as string } : {}),
    ...(decision !== 'unlink' && useTid ? { priorTrackingId: prior?.trackingId as string } : {}),
  };
}

/** Reader-facing message for a failed link request. */
export function priorLinkErrorMessage(error: unknown): string {
  const e = isRec(error) ? error : null;
  const status = typeof e?.status === 'number' ? e.status : undefined;
  const messages = Array.isArray(e?.messages) ? (e?.messages as unknown[]).filter((m): m is string => typeof m === 'string' && !!m.trim()) : [];
  const detail = messages[0]?.trim() || (error instanceof Error ? error.message.trim() : '');
  if (status === 409) return detail || 'This report can no longer be changed, or it changed while saving. Reload and try again.';
  if (status === 404) return 'The report or lesion was not found. Reload and try again.';
  if (status === 400 && detail) return detail;
  return 'The prior link could not be saved. Try again.';
}

function jsonObject(text: unknown): Rec | null {
  if (typeof text !== 'string' || !text.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return isRec(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Reads a structured finding site code ({ scheme, code, meaning? }) from a value; null when it has no code. */
export function parseFindingSiteCode(value: unknown): FindingSiteCode | null {
  if (!isRec(value)) return null;
  const code = str(pick(value, 'code', 'Code'));
  if (!code) return null;
  const scheme = pick(value, 'scheme', 'Scheme');
  const meaning = str(pick(value, 'meaning', 'Meaning'));
  return {
    scheme: typeof scheme === 'string' ? scheme.trim() : '',
    code: code.trim(),
    ...(meaning ? { meaning } : {}),
  };
}

/**
 * The structured finding site code a report item carries: on the item itself, on its location, or in its
 * measurement JSON (findingSiteCode). Read from structured fields only.
 */
export function findingSiteCodeOfItem(item: unknown): FindingSiteCode | null {
  if (!isRec(item)) return null;
  const direct = parseFindingSiteCode(pick(item, 'findingSiteCode', 'FindingSiteCode'));
  if (direct) return direct;
  const location = pick(item, 'location', 'Location');
  if (isRec(location)) {
    const onLocation = parseFindingSiteCode(pick(location, 'findingSiteCode', 'FindingSiteCode'));
    if (onLocation) return onLocation;
  }
  const payload = jsonObject(pick(item, 'itemText', 'ItemText'));
  if (!payload) return null;
  const inPayload = parseFindingSiteCode(pick(payload, 'findingSiteCode', 'FindingSiteCode'));
  if (inPayload) return inPayload;
  const payloadLocation = pick(payload, 'location', 'Location');
  return isRec(payloadLocation) ? parseFindingSiteCode(pick(payloadLocation, 'findingSiteCode', 'FindingSiteCode')) : null;
}

/** One candidate lesion for POST /StructuredReport/prior-comparison when callers send candidates directly. */
export interface PriorComparisonCandidateInput {
  candidateId?: string;
  itemId?: string;
  tracking?: { trackingId?: string; trackingUniqueIdentifier?: string; timepoint?: string };
  location?: string;
  findingSite?: string;
  findingSiteCode?: FindingSiteCode;
  laterality?: string;
  findingType?: string;
  modality?: string;
}

function firstString(sources: readonly (Rec | null)[], ...keys: string[]): string | undefined {
  for (const source of sources) {
    if (!source) continue;
    const value = str(pick(source, keys[0], keys[1] ?? keys[0])) ?? (keys[2] ? str(source[keys[2]]) : null);
    if (value) return value.trim();
  }
  return undefined;
}

/**
 * Builds a prior-comparison candidate from a report item, forwarding the structured finding site code and the
 * site, laterality, finding type and modality the item carries.
 */
export function priorComparisonCandidateFromItem(item: unknown): PriorComparisonCandidateInput | null {
  if (!isRec(item)) return null;
  const payload = jsonObject(pick(item, 'itemText', 'ItemText'));
  const locationValue = pick(item, 'location', 'Location');
  const payloadLocation = payload ? pick(payload, 'location', 'Location') : undefined;
  const sources: (Rec | null)[] = [
    item,
    isRec(locationValue) ? locationValue : null,
    payload,
    isRec(payloadLocation) ? payloadLocation : null,
  ];
  const itemId = str(item.itemID ?? item.itemId ?? item.ItemID ?? item.ItemId);
  const trackingValue = pick(item, 'tracking', 'Tracking');
  const tracking = isRec(trackingValue) ? trackingValue : null;
  const trackingId = firstString([tracking, payload], 'trackingId', 'TrackingId');
  const trackingUid = firstString([tracking, payload], 'trackingUniqueIdentifier', 'TrackingUniqueIdentifier', 'trackingUid');
  const timepoint = firstString([tracking], 'timepoint', 'Timepoint');
  const location =
    typeof locationValue === 'string' && locationValue.trim()
      ? locationValue.trim()
      : typeof payloadLocation === 'string' && payloadLocation.trim()
        ? payloadLocation.trim()
        : undefined;
  const findingSite = firstString(sources, 'findingSite', 'FindingSite');
  const laterality = firstString(sources, 'laterality', 'Laterality');
  const findingType = firstString(sources, 'findingType', 'FindingType');
  const modality = firstString(sources, 'modality', 'Modality');
  const findingSiteCode = findingSiteCodeOfItem(item);
  return {
    ...(itemId ? { candidateId: itemId, itemId } : {}),
    ...(trackingId || trackingUid || timepoint
      ? {
          tracking: {
            ...(trackingId ? { trackingId } : {}),
            ...(trackingUid ? { trackingUniqueIdentifier: trackingUid } : {}),
            ...(timepoint ? { timepoint } : {}),
          },
        }
      : {}),
    ...(location ? { location } : {}),
    ...(findingSite ? { findingSite } : {}),
    ...(findingSiteCode ? { findingSiteCode } : {}),
    ...(laterality ? { laterality } : {}),
    ...(findingType ? { findingType } : {}),
    ...(modality ? { modality } : {}),
  };
}

/** Builds prior-comparison candidates from report items. */
export function priorComparisonCandidatesFromItems(items: readonly unknown[]): PriorComparisonCandidateInput[] {
  const out: PriorComparisonCandidateInput[] = [];
  for (const item of items) {
    const candidate = priorComparisonCandidateFromItem(item);
    if (candidate) out.push(candidate);
  }
  return out;
}

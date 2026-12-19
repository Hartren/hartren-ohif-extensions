import { measurementLocationText, parseMeasurement } from './itemGroups';
import type { EvidenceLink, ReportItem } from './types';

/** DICOM UID, same rule the server uses for a report StudyID. */
const DICOM_UID = /^[0-9]+(?:\.[0-9]+)+$/;

/** The report's StudyID when it is a DICOM UID; otherwise unknown (manual links are refused). */
export function reportStudyOf(studyId: unknown): string | null {
  const id = String(studyId ?? '').trim();
  return id && DICOM_UID.test(id) ? id : null;
}

/** A measurement the server would accept as a manual link (else 409). */
export function canLinkMeasurement(
  item: Pick<ReportItem, 'itemType' | 'itemText'>,
  reportStudy: string | null
): boolean {
  if (item.itemType !== 'Measurement' || !reportStudy) {
    return false;
  }
  const studyUid = String(parseMeasurement(String(item.itemText ?? '')).studyUid ?? '').trim();
  return !!studyUid && studyUid === reportStudy;
}

function unitOf(unit: string | undefined | null): 'mm' | 'cm' | null {
  const u = String(unit ?? '')
    .trim()
    .toLowerCase();
  if (u === 'mm' || u.startsWith('millimet')) {
    return 'mm';
  }
  if (u === 'cm' || u.startsWith('centimet')) {
    return 'cm';
  }
  return null;
}

function partsOf(value: string | undefined | null): string[] {
  return String(value ?? '')
    .split(/[xX×]/)
    .map(part => part.trim())
    .filter(Boolean);
}

function numbersOf(value: string | undefined | null): number[] {
  return partsOf(value)
    .map(part => Number(part.replace(',', '.')))
    .filter(n => Number.isFinite(n));
}

function decimalsOf(part: string): number {
  const t = part.trim().replace(',', '.');
  const dot = t.indexOf('.');
  return dot < 0 ? 0 : t.length - dot - 1;
}

function toMm(n: number, unit: 'mm' | 'cm'): number {
  return unit === 'cm' ? n * 10 : n;
}

function hasAmount(value: string | undefined | null, unit: string | undefined | null): boolean {
  return unitOf(unit) != null && numbersOf(value).length > 0;
}

/**
 * Same amount once units are in mm, within half of the coarser displayed place.
 * 8.2 mm and 0.82 cm match; a missing or unreadable amount does not.
 */
type Amount = { value?: string | null; unit?: string | null };

export function sameMeasurementAmount(snap: Amount | null | undefined, now: Amount | null | undefined): boolean {
  const snapUnit = unitOf(snap?.unit);
  const nowUnit = unitOf(now?.unit);
  const snapVals = numbersOf(snap?.value);
  const nowVals = numbersOf(now?.value);
  if (!snapUnit || !nowUnit || snapVals.length === 0 || snapVals.length !== nowVals.length) {
    return false;
  }
  const snapParts = partsOf(snap?.value);
  const nowParts = partsOf(now?.value);
  return snapVals.every((snapVal, i) => {
    const snapPlace = 0.5 * Math.pow(10, -decimalsOf(snapParts[i] ?? '')) * (snapUnit === 'cm' ? 10 : 1);
    const nowPlace = 0.5 * Math.pow(10, -decimalsOf(nowParts[i] ?? '')) * (nowUnit === 'cm' ? 10 : 1);
    return Math.abs(toMm(snapVal, snapUnit) - toMm(nowVals[i], nowUnit)) <= Math.max(snapPlace, nowPlace) + 1e-9;
  });
}

/**
 * Whether the chip should say the measurement changed. The server's flag wins when it is present.
 * A missing snapshot is unknown, not changed.
 */
export function linkMeasurementChanged(link: EvidenceLink, items: ReportItem[]): boolean {
  if (typeof link.measurementChanged === 'boolean') {
    return link.measurementChanged;
  }
  if (!hasAmount(link.snapshot?.value, link.snapshot?.unit)) {
    return false;
  }
  const row = items.find(each => each.itemID === link.measurementItemId && each.itemType === 'Measurement');
  if (!row) {
    return false;
  }
  const now = parseMeasurement(String(row.itemText ?? ''));
  if (!hasAmount(now.value, now.unit)) {
    return false;
  }
  return !sameMeasurementAmount(link.snapshot, now);
}

const filled = (part: unknown): boolean => part != null && String(part).trim() !== '';

/**
 * The words on a link chip: the measurement's name, amount and place, e.g. "Length 33.1 mm · series 3, image 38".
 * They come from the live measurement row, so an edit in the viewer shows on the chip at once. The snapshot taken
 * when the link was made is used, as a whole, only when the measurement item is gone.
 */
export function linkLabel(link: EvidenceLink, items: ReportItem[]): string {
  const snap = link.snapshot ?? {};
  const row = items.find(each => each.itemID === link.measurementItemId && each.itemType === 'Measurement');
  const now = row ? parseMeasurement(String(row.itemText ?? '')) : null;
  // The saved snapshot is used, as a whole, only when the measurement item is gone.
  const shown = now
    ? { name: now.name, amount: [now.value, now.unit].filter(filled).join(' '), place: now.location?.trim() || measurementLocationText(now) }
    : { name: snap.label, amount: [snap.value, snap.unit].filter(filled).join(' '), place: snap.location };
  const core = [shown.name, shown.amount].filter(filled).join(' ');
  return [core || 'Measurement', shown.place].filter(Boolean).join(' · ');
}

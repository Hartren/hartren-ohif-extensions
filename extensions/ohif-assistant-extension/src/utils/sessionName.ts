/**
 * The name a viewer session gets, so it is recognisable when the report is opened in the standalone
 * report editor: patient, study description and study date, e.g. `DOE, JANE · CT CHEST W CONTRAST · 2026-03-02`.
 * Whatever the study does not carry is left out; an empty string means there is nothing to name it by.
 */

const MAX_LENGTH = 120;

function text(value: unknown): string {
  if (typeof value === 'string') {
    return value.trim();
  }
  if (value && typeof value === 'object' && typeof (value as { Alphabetic?: unknown }).Alphabetic === 'string') {
    return ((value as { Alphabetic: string }).Alphabetic || '').trim();
  }
  if (Array.isArray(value) && value.length) {
    return text(value[0]);
  }
  return '';
}

/** `DOE^JANE^^` -> `DOE, JANE`. */
function personName(raw: string): string {
  return raw
    .split('^')
    .map(part => part.trim())
    .filter(Boolean)
    .join(', ');
}

/** `20260302` -> `2026-03-02`; anything else as it is. */
function studyDate(raw: string): string {
  const match = /^(\d{4})(\d{2})(\d{2})$/.exec(raw);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : raw;
}

export function sessionNameOf(instance: unknown): string {
  if (!instance || typeof instance !== 'object') {
    return '';
  }
  const record = instance as Record<string, unknown>;
  const name = personName(text(record.PatientName));
  const description = text(record.StudyDescription).replace(/\s+/g, ' ');
  const date = studyDate(text(record.StudyDate));
  const line = [name, description, date].filter(Boolean).join(' · ');
  return line.length > MAX_LENGTH ? `${line.slice(0, MAX_LENGTH - 1).trimEnd()}…` : line;
}

import type { ReportTemplate } from '../types';

/**
 * The organ a finding typed by hand is saved with.
 *
 * A dictated finding gets its organ from the Assistant (`recordFinding`, an `organ` the model read
 * from the dictation). A finding typed into Report data has no model to read it, so it gets the organ
 * of the template field it names: each AI findings field carries its organ in `data-organ` (the
 * value the report generator places findings by). The finding takes that value as written. When no
 * field fits, or the template has no organ fields, it is **Other**, the field that holds findings
 * that fit nowhere else.
 */
export const OTHER_ORGAN = 'Other';

/** `data-organ` values the generator reserves: not an organ a finding can name. */
const RESERVED = ['other', 'any'];

interface Candidate {
  organ: string;
  terms: string[][];
}

/** Lower-case words, a plural `s` dropped, so "Kidneys" and "kidney" are the same word. */
function words(text: unknown): string[] {
  return String(text ?? '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(word => (word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word));
}

/** A label that is the catch-all ("Findings", "Additional findings") names no organ. */
const isFindingsLabel = (label: string) => /\bfindings?\b/i.test(label);

/** Organ fields of the template, in template order, with the phrases that name each one. */
function candidates(template: ReportTemplate | undefined): Candidate[] {
  if (!template || typeof DOMParser === 'undefined') {
    return [];
  }
  const parser = new DOMParser();
  const out: Candidate[] = [];
  for (const section of template.sections ?? []) {
    for (const field of section.fields ?? []) {
      const doc = parser.parseFromString(`<div>${field.template ?? ''}</div>`, 'text/html');
      doc.querySelectorAll('[data-field-type="GENERATIVE"][data-organ]').forEach(node => {
        const contentType = (node.getAttribute('data-content-type') ?? '').toLowerCase();
        if (contentType && contentType !== 'finding') {
          return;
        }
        const labels = [node.getAttribute('data-field-verbal-trigger'), field.displayName]
          .map(label => String(label ?? '').trim())
          .filter(label => label && !isFindingsLabel(label));
        for (const organ of (node.getAttribute('data-organ') ?? '').split(',').map(value => value.trim())) {
          if (!organ || RESERVED.includes(organ.toLowerCase())) {
            continue;
          }
          const terms = [organ, ...labels].map(words).filter(term => term.length);
          if (terms.length) {
            out.push({ organ, terms });
          }
        }
      });
    }
  }
  return out;
}

/** Where `term` starts in `text` (both as words), or -1. */
function indexOf(text: string[], term: string[]): number {
  for (let start = 0; start + term.length <= text.length; start++) {
    if (term.every((word, offset) => text[start + offset] === word)) {
      return start;
    }
  }
  return -1;
}

/**
 * The organ for a finding typed by hand: the `data-organ` of the template's findings field whose
 * organ (or label) the text names first, else {@link OTHER_ORGAN}. Never empty.
 */
export function organForFinding(text: string, template: ReportTemplate | undefined): string {
  const finding = words(text);
  let best: { organ: string; at: number; length: number } | null = null;
  for (const candidate of candidates(template)) {
    for (const term of candidate.terms) {
      const at = indexOf(finding, term);
      if (at < 0) {
        continue;
      }
      // The organ named first wins; at the same place the longer name ("left kidney" over "kidney").
      if (!best || at < best.at || (at === best.at && term.length > best.length)) {
        best = { organ: candidate.organ, at, length: term.length };
      }
    }
  }
  return best?.organ ?? OTHER_ORGAN;
}

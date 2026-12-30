import { stripAiHighlightSpans } from './aiHighlight';
/**
 * The saved letter: the report text the radiologist works on, stored on the server with a status.
 * Draft -> Preliminary -> Signed. A Signed letter is final: the server refuses every later change.
 */

export type LetterStatus = 'Draft' | 'Preliminary' | 'Signed';

/** The three save endpoints under `/api/StructuredReport/`. */
export type LetterAction = 'SaveDraft' | 'Prelim' | 'Sign';

export const STATUS_AFTER: Record<LetterAction, LetterStatus> = {
  SaveDraft: 'Draft',
  Prelim: 'Preliminary',
  Sign: 'Signed',
};

/** Reads a status the server sent. Unknown or empty values are `null` (no letter has been saved). */
export function normaliseLetterStatus(raw: unknown): LetterStatus | null {
  const value = String(raw ?? '').trim().toLowerCase();
  if (value === 'draft') {
    return 'Draft';
  }
  if (value === 'preliminary' || value === 'prelim') {
    return 'Preliminary';
  }
  if (value === 'signed') {
    return 'Signed';
  }
  return null;
}

const SIGNATURE_LINE = /^Electronically signed by\b[\s\S]*\bUTC\.?$/i;

/** True for the paragraphs the server appends to a Preliminary or Signed letter. */
export function isStatusLine(text: string): boolean {
  const trimmed = text.replace(/\s+/g, ' ').trim();
  return trimmed === 'PRELIMINARY' || SIGNATURE_LINE.test(trimmed);
}

/**
 * Removes the status paragraphs the server added to the end of the letter ("PRELIMINARY",
 * "Electronically signed by ... UTC."). The server writes them itself on every save, so sending
 * them back would stack a new one on top of the old one. Only trailing top-level paragraphs are
 * removed: the same words inside the report text are left alone.
 */
export function stripStatusLines(html: string): string {
  if (!html) {
    return '';
  }
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const body = doc.body;

  let node: ChildNode | null = body.lastChild;
  while (node) {
    const previous: ChildNode | null = node.previousSibling;
    if (node.nodeType === 3 && (node.textContent ?? '').trim() === '') {
      body.removeChild(node);
    } else if (node.nodeType === 1 && (node as Element).tagName === 'P' && isStatusLine(node.textContent ?? '')) {
      body.removeChild(node);
    } else {
      break;
    }
    node = previous;
  }
  stripAiHighlightSpans(body);
  return body.innerHTML;
}

/** Guide nodes that belong to the template, not the signed letter. */
const HIDDEN_LETTER_SELECTORS = [
  '[data-personalize]',
  '[data-template]',
  '[data-measurments]',
  '[data-measurements]',
].join(', ');

/**
 * Removes the hidden template-guide nodes (AI instructions, original field templates,
 * measurement helpers) from letter HTML. They stay in the live editor and in the
 * template sent to the API; they must not appear in print, PDF, or a saved letter.
 */
export function stripHiddenLetterNodes(html: string): string {
  if (!html) {
    return '';
  }
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  doc.body.querySelectorAll(HIDDEN_LETTER_SELECTORS).forEach(node => node.remove());
  return doc.body.innerHTML;
}

/** True when there is anything on the letter worth saving or signing. */
export function hasLetterContent(html: string): boolean {
  if (!html) {
    return false;
  }
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  return (doc.body.textContent ?? '').trim() !== '' || doc.body.querySelector('img, input, select, textarea') !== null;
}

/** Thrown when something would change a signed report. The server refuses it as well. */
export class ReportLockedError extends Error {
  constructor(message = 'This report is signed and cannot be changed.') {
    super(message);
    this.name = 'ReportLockedError';
  }
}

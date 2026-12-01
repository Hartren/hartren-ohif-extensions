/**
 * Prior reports: a PDF or text file turned into the plain text the draft reads.
 *
 * A PDF goes through `POST /api/Document/ExtractText` (nothing is stored or logged by the server);
 * a .txt file is read in the browser. Messages are written for the radiologist and never contain
 * the file name or any of its text, both of which can carry patient data.
 */

export const PRIOR_MAX_BYTES = 10 * 1024 * 1024;
export const PRIOR_MAX_TEXT_CHARS = 200000;
export const PRIOR_ACCEPT = '.pdf,.txt,application/pdf,text/plain';

export type PriorReportErrorCode =
  | 'not_pdf'
  | 'encrypted'
  | 'invalid_pdf'
  | 'no_text_layer'
  | 'too_large'
  | 'too_many_pages'
  | 'timeout'
  | 'busy'
  | 'unsupported'
  | 'empty'
  | 'too_long_text'
  | '';

const MESSAGES: Record<Exclude<PriorReportErrorCode, ''>, string> = {
  not_pdf: 'That file is not a PDF. Upload a PDF or a .txt file.',
  encrypted: 'This PDF is password protected. Remove the password or paste the text.',
  invalid_pdf: 'This PDF could not be read. Try exporting it again, or paste the text.',
  no_text_layer: 'This PDF is a scanned image. Paste the text or upload a text PDF.',
  too_large: 'The file is too large. The limit is 10 MB.',
  too_many_pages: 'The PDF has too many pages. The limit is 50.',
  timeout: 'Reading the PDF took too long. Try a smaller file or paste the text.',
  busy: 'The server is busy reading other files. Try again in a moment.',
  unsupported: 'Only PDF and .txt priors are supported. Save Word or RTF files as PDF first.',
  empty: 'The file has no text.',
  too_long_text: 'The text file is too long. The limit is 200,000 characters. Trim it or paste the relevant part.',
};

const FALLBACK_MESSAGE = 'The prior report could not be read.';

export class PriorReportError extends Error {
  readonly code: PriorReportErrorCode;
  readonly status?: number;

  constructor(code: PriorReportErrorCode, status?: number) {
    super(code ? MESSAGES[code] : FALLBACK_MESSAGE);
    this.name = 'PriorReportError';
    this.code = code;
    this.status = status;
  }
}

/** The file as this module needs it (a `File` in the browser). */
export interface PriorFileLike {
  name?: string;
  type?: string;
  size: number;
  text(): Promise<string>;
}

export interface ExtractedText {
  text?: string;
  pageCount?: number;
  /** The server stopped reading before the end of the document. */
  truncated?: boolean;
}

export function priorReportKind(file: Pick<PriorFileLike, 'name' | 'type'>): 'pdf' | 'txt' | '' {
  const name = String(file?.name || '').toLowerCase();
  const type = String(file?.type || '').toLowerCase();
  if (name.endsWith('.pdf') || type === 'application/pdf') {
    return 'pdf';
  }
  if (name.endsWith('.txt') || type === 'text/plain') {
    return 'txt';
  }
  return '';
}

/** The error for a failed `ExtractText` call: the server's code wins, then the status decides. */
export function priorReportErrorFor(status?: number, code?: string): PriorReportError {
  if (code && code in MESSAGES) {
    return new PriorReportError(code as PriorReportErrorCode, status);
  }
  if (status === 413) {
    return new PriorReportError('too_large', status);
  }
  if (status === 422) {
    return new PriorReportError('invalid_pdf', status);
  }
  if (status === 429) {
    return new PriorReportError('busy', status);
  }
  if (status === 504) {
    return new PriorReportError('timeout', status);
  }
  return new PriorReportError('', status);
}

export interface PriorReportText {
  text: string;
  /** Only the first part of a long PDF was read. */
  truncated: boolean;
}

/**
 * Reads a prior report into plain text. Throws a {@link PriorReportError} whose message is safe to
 * show. `extractPdf` is only called for a PDF.
 */
export async function readPriorReportText(
  file: PriorFileLike,
  extractPdf: (file: PriorFileLike) => Promise<ExtractedText>
): Promise<PriorReportText> {
  const kind = priorReportKind(file);
  if (!kind) {
    throw new PriorReportError('unsupported');
  }
  if (file.size > PRIOR_MAX_BYTES) {
    throw new PriorReportError('too_large', 413);
  }

  let raw: string;
  let truncated = false;
  if (kind === 'pdf') {
    const extracted = await extractPdf(file);
    raw = String(extracted?.text || '');
    truncated = extracted?.truncated === true;
  } else {
    raw = await file.text();
  }

  const text = raw.replace(/\r\n?/g, '\n').trim();
  if (!text) {
    throw new PriorReportError(kind === 'pdf' ? 'no_text_layer' : 'empty');
  }
  if (kind === 'txt' && text.length > PRIOR_MAX_TEXT_CHARS) {
    throw new PriorReportError('too_long_text', 413);
  }
  return { text, truncated };
}

/** A neutral row label: "Prior report N" and a character count, never the file name or its text. */
export function priorReportLabel(index: number, text: string): { title: string; detail: string } {
  const count = String(text || '').length.toLocaleString('en-US');
  return { title: `Prior report ${index + 1}`, detail: `${count} characters` };
}

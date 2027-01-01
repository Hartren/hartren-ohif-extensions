/**
 * Prior reports: a PDF or text file turned into the plain text the draft reads.
 *
 * A PDF goes through `POST /api/Document/ExtractText` (nothing is stored or logged by the server);
 * a .txt file is read in the browser. Messages are written for the radiologist and never contain
 * the file name or any of its text, both of which can carry patient data.
 */
import { priorSummaryDisplayFromData, renderPriorSummary, type PriorSummary } from './measurementDisplay';

export const PRIOR_MAX_BYTES = 10 * 1024 * 1024;
export const PRIOR_MAX_TEXT_CHARS = 200000;
import { parseDicomSrBuffer, DicomSrError } from './dicomSr';

export const PRIOR_ACCEPT = '.pdf,.txt,.html,.htm,.dcm,application/pdf,text/plain,text/html,application/dicom';

export type PriorReportErrorCode =
  | 'not_pdf'
  | 'encrypted'
  | 'invalid_pdf'
  | 'invalid_html'
  | 'empty_html'
  | 'no_text_layer'
  | 'too_large'
  | 'too_many_pages'
  | 'timeout'
  | 'busy'
  | 'unsupported'
  | 'empty'
  | 'too_long_text'
  | 'invalid_dicom_sr'
  | '';

const MESSAGES: Record<Exclude<PriorReportErrorCode, ''>, string> = {
  not_pdf: 'That file is not a PDF. Upload a PDF or a .txt file.',
  encrypted: 'This PDF is password protected. Remove the password or paste the text.',
  invalid_pdf: 'This PDF could not be read. Try exporting it again, or paste the text.',
  invalid_html: 'This HTML file could not be read. Try exporting it again, or paste the text.',
  empty_html: 'This HTML file has no readable text. Paste the text or upload another file.',
  no_text_layer: 'This PDF is a scanned image. Paste the text or upload a text PDF.',
  too_large: 'The file is too large. The limit is 10 MB.',
  too_many_pages: 'The PDF has too many pages. The limit is 50.',
  timeout: 'Reading the PDF took too long. Try a smaller file or paste the text.',
  busy: 'The server is busy reading other files. Try again in a moment.',
  unsupported: 'Only PDF, HTML (.html, .htm), .txt, and DICOM SR (.dcm) priors are supported. Save Word or RTF files as PDF first.',
  invalid_dicom_sr: 'That DICOM file could not be read as a TID 1500 or TID 2000 Structured Report.',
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
  arrayBuffer?: () => Promise<ArrayBuffer>;
}

export interface ExtractedText {
  text?: string;
  pageCount?: number;
  /** The server stopped reading before the end of the document. */
  truncated?: boolean;
}

export function priorReportKind(file: Pick<PriorFileLike, 'name' | 'type'>): 'pdf' | 'txt' | 'html' | 'dcm' | '' {
  const name = String(file?.name || '').toLowerCase();
  const type = String(file?.type || '').toLowerCase();
  if (name.endsWith('.pdf') || type === 'application/pdf') {
    return 'pdf';
  }
  if (name.endsWith('.txt') || type === 'text/plain') {
    return 'txt';
  }
  if (name.endsWith('.html') || name.endsWith('.htm') || type === 'text/html' || type === 'application/xhtml+xml') {
    return 'html';
  }
  if (name.endsWith('.dcm') || type === 'application/dicom') {
    return 'dcm';
  }
  return '';
}

/** The error for a failed `ExtractText` call: the server's code wins, then the status decides. */
export function priorReportErrorFor(status?: number, code?: string, kind?: 'pdf' | 'txt' | 'html' | 'dcm' | ''): PriorReportError {
  if (kind === 'html') {
    if (code === 'no_text_layer') {
      return new PriorReportError('empty_html', status);
    }
    if (code && code in MESSAGES) {
      return new PriorReportError(code as PriorReportErrorCode, status);
    }
    if (status === 413) {
      return new PriorReportError('too_large', status);
    }
    if (status === 422) {
      return new PriorReportError('invalid_html', status);
    }
    if (status === 429) {
      return new PriorReportError('busy', status);
    }
    if (status === 504) {
      return new PriorReportError('timeout', status);
    }
    return new PriorReportError('', status);
  }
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
  if (kind === 'dcm') {
    if (typeof file.arrayBuffer !== 'function') {
      throw new PriorReportError('invalid_dicom_sr', 422);
    }
    let srText = '';
    try {
      const parsed = parseDicomSrBuffer(await file.arrayBuffer());
      srText = parsed.priorText.replace(/\r\n?/g, '\n').trim();
    } catch (error) {
      if (error instanceof DicomSrError) {
        const err = new PriorReportError('invalid_dicom_sr', 422);
        err.message = error.message;
        throw err;
      }
      throw new PriorReportError('invalid_dicom_sr', 422);
    }
    if (!srText) {
      throw new PriorReportError('empty');
    }
    const truncated = srText.length > PRIOR_MAX_TEXT_CHARS;
    return { text: truncated ? srText.slice(0, PRIOR_MAX_TEXT_CHARS).trimEnd() : srText, truncated };
  }
  if (kind === 'pdf' || kind === 'html') {
    try {
      const extracted = await extractPdf(file);
      raw = String(extracted?.text || '');
      truncated = extracted?.truncated === true;
    } catch (error) {
      if (kind === 'html' && error instanceof PriorReportError) {
        if (error.code === 'no_text_layer') {
          throw new PriorReportError('empty_html', error.status);
        }
        if (error.code === 'invalid_pdf') {
          throw new PriorReportError('invalid_html', error.status);
        }
      }
      throw error;
    }
  } else {
    raw = await file.text();
  }

  const text = raw.replace(/\r\n?/g, '\n').trim();
  if (!text) {
    throw new PriorReportError(kind === 'pdf' ? 'no_text_layer' : kind === 'html' ? 'empty_html' : 'empty');
  }
  if (kind === 'txt' && text.length > PRIOR_MAX_TEXT_CHARS) {
    throw new PriorReportError('too_long_text', 413);
  }
  return { text, truncated };
}

/** A neutral row label: "Prior report N" and a character count, never the file name or its text. */
export interface PriorReportLabelOptions {
  readonly source?: string | null;
  readonly examName?: string | null;
  readonly examMetadata?: { readonly examName?: string | null } | null;
  readonly summary?: { readonly text: string; readonly examName?: string } | PriorSummary | string | null;
}

/**
 * Extracts the deterministic Summary header line written by formatDicomSrPriorText
 * for a TID 1500 DICOM SR prior. Pure exact-prefix check, no free-text parsing.
 */
function extractPriorSummary(text: string | null | undefined, display: boolean): string {
  const raw = String(text || "");
  const lines = raw.split(/\r?\n/);
  if (!lines[0] || !lines[0].startsWith("DICOM SR Prior (TID 1500")) {
    return "";
  }
  let summary = "";
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line === "") break;
    if (line.startsWith("Summary: ")) {
      summary = line.slice("Summary: ".length).trim();
    } else if (display && line.startsWith("Summary data: ")) {
      const rendered = priorSummaryDisplayFromData(line.slice("Summary data: ".length));
      if (rendered) return rendered;
    }
  }
  return summary;
}

/** Returns the persisted summary without rounding. */
export function extractDicomSrPriorSummary(text: string | null | undefined): string {
  return extractPriorSummary(text, false);
}

function extractPriorExamName(text: string | null | undefined, options: PriorReportLabelOptions): string {
  const fromSummary = typeof options.summary === 'object' && options.summary ? options.summary.examName : undefined;
  const explicit = String(options.examName ?? options.examMetadata?.examName ?? fromSummary ?? '').trim();
  if (explicit) return explicit;
  const raw = String(text || '');
  const lines = raw.split(/\r?\n/);
  if (!lines[0] || !lines[0].startsWith('DICOM SR Prior (')) return '';
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line === '') break;
    if (line.startsWith('Exam: ')) return line.slice('Exam: '.length).trim();
  }
  return '';
}

export function priorReportLabel(
  index: number,
  text: string | null | undefined,
  options: PriorReportLabelOptions = {},
): { title: string; detail: string } {
  const examName = extractPriorExamName(text, options);
  const title = examName ? `Prior report ${index + 1} · ${examName}` : `Prior report ${index + 1}`;
  const explicit =
    typeof options.summary === 'string'
      ? options.summary.trim()
      : typeof options.summary?.text === 'string'
        ? options.summary.text.trim()
        : '';
  if (options.summary && typeof options.summary === "object" && "lesions" in options.summary && Array.isArray(options.summary.lesions)) {
    return { title, detail: renderPriorSummary(options.summary, "display") };
  }
  if (explicit) {
    return { title, detail: explicit };
  }
  const source = String(options.source ?? '').trim().toLowerCase();
  if (source === 'dicomsr' || String(text || '').startsWith('DICOM SR Prior (TID 1500')) {
    const srSummary = extractPriorSummary(text, true);
    if (srSummary) {
      return { title, detail: srSummary };
    }
  }
  const count = String(text || '').length.toLocaleString('en-US');
  return { title, detail: `${count} characters` };
}

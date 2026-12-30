import { stripAiHighlightSpans } from '../aiHighlight';
import { stripAiHighlightHtml } from '../aiHighlight';
import { markMismatchesForExport } from '../letterFindingLinks';
import { blobToDataUrl, isStoredImageSrc, itemIdOfStoredSrc } from '../editor/images';
import { sanitizeHtml } from '../editor/sanitizeHtml';
import { stripHiddenLetterNodes } from '../letter';
import { CONTENT_WIDTH_PX } from './exportPdf';
import { saveBlob } from './saveAndPrint';
import { OTHER_FIELD_WRAPPER_CLASS } from './normaliseTemplates';
import { omitEmptyOptionalFields } from './omitEmptyOptional';

/**
 * The report as a standalone HTML file, and the same document for printing: optional fields left empty
 * are left out, form controls become plain text, editor-only markup is removed, headings become `<header>` elements, and every picture
 * is inside the file.
 */

/** Attributes that exist only for the editor or for the AI suggestion UI. */
const EDITOR_ONLY_ATTRIBUTES = [
  'contenteditable',
  'data-field-name',
  'data-checkbox-label',
  'data-checked',
  'data-aiselected',
  'data-selected-value',
  'data-data-options',
  'data-element-type',
  'data-options',
  'data-values',
  'data-rr-unplaced',
  'data-report-item',
  'data-image-src',
  // The report items a field was written from: editor only, never in an export.
  'data-source-items',
  'spellcheck',
];

const EDITOR_ONLY_CLASSES = ['rr-ai-applied', 'rr-section-focus', 'rr-placed-image', 'skeleton'];

/** How the file looks when opened on its own and when printed. */
const DOCUMENT_STYLE = `
  body { margin: 18mm; color: #1c2430; font-family: "Palatino Linotype", Palatino, Georgia, serif; font-size: 16.5px; line-height: 1.45; }
  header { margin: 18px 0 6px; font-family: Roboto, "Segoe UI", Helvetica, Arial, sans-serif; font-size: 11px; font-weight: 600; letter-spacing: .14em; text-transform: uppercase; color: #8c7350; }
  header.hartren-export-header { font-weight: normal; letter-spacing: normal; text-transform: none; }
  section { margin: 0 0 22px; }
  p { margin: 0 0 10px; }
  ul, ol { margin: 6px 0 12px; padding-left: 22px; }
  img { max-width: 100%; height: auto; border-radius: 4px; }
  @page { size: A4; margin: 18mm; }
  @media print { body { margin: 0; } }
`;

function textSpan(doc: Document, text: string): HTMLSpanElement {
  const span = doc.createElement('span');
  span.textContent = text;
  return span;
}

/** Replaces inputs, selects and textareas by their value as text, and checked boxes by their label. */
function flattenControls(doc: Document): void {
  doc.querySelectorAll('input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"])').forEach(input => {
    input.replaceWith(textSpan(doc, (input as HTMLInputElement).getAttribute('value') ?? ''));
  });
  doc.querySelectorAll('input[type="hidden"]').forEach(input => input.remove());

  doc.querySelectorAll('textarea').forEach(textarea => {
    textarea.replaceWith(textSpan(doc, textarea.textContent ?? ''));
  });

  doc.querySelectorAll('select').forEach(select => {
    const selected = select.querySelector('option[selected]') ?? select.querySelector('option');
    select.replaceWith(textSpan(doc, selected?.textContent?.trim() ?? ''));
  });

  const flattenChoice = (input: Element) => {
    const holder = input.closest('div[data-input]') ?? input.closest('label') ?? input;
    const label = holder.querySelector('label') ?? input.closest('label');
    const text = (label?.textContent ?? '').trim();
    if (input.hasAttribute('checked') && text) {
      const span = textSpan(doc, text);
      span.setAttribute('style', 'display:block;width:100%');
      holder.replaceWith(span);
    } else {
      holder.remove();
    }
  };
  doc.querySelectorAll('input[type="checkbox"], input[type="radio"]').forEach(flattenChoice);
}

/** Builds the exported document from the editor's HTML. Never throws; empty input gives an empty body. */
export function buildExportHtml(editorHtml: string): string {
  const clean = sanitizeHtml(stripHiddenLetterNodes(editorHtml), 'document');
  const doc = new DOMParser().parseFromString(
    `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=${CONTENT_WIDTH_PX}, initial-scale=1"><title>Report</title><style>${DOCUMENT_STYLE}</style></head><body>${clean}</body></html>`,
    'text/html'
  );

  // Optional fields with no value, and sections left with no fields, are left out of print, PDF, HTML and Copy
  // report, by the same rule as the standalone report editor (omitEmptyOptional.js, byte-identical). Required
  // fields stay even when empty. Runs before the controls become text, while their values can still be read.
  stripAiHighlightSpans(doc.body);
  omitEmptyOptionalFields(doc.body);

  // Unresolved merge tokens never appear in printed, exported, or copied reports.
  doc.body.querySelectorAll('.hr-unresolved-merge-token, [data-merge-token]').forEach(node => node.remove());
  const textWalker = doc.createTreeWalker(doc.body, 4); // NodeFilter.SHOW_TEXT
  let textNode: Node | null;
  while ((textNode = textWalker.nextNode())) {
    if (textNode.nodeValue && textNode.nodeValue.includes('{{')) {
      textNode.nodeValue = textNode.nodeValue.replace(/\{\{[^{}]+\}\}/g, '');
    }
  }

  flattenControls(doc);

  // The added Other field's "Other findings" label is left out while Other has nothing in it.
  doc.querySelectorAll(`.${OTHER_FIELD_WRAPPER_CLASS}`).forEach(wrapper => {
    const other = wrapper.querySelector('#Other');
    if (other && !(other.textContent ?? '').trim() && !other.querySelector('img')) {
      wrapper.remove();
    }
  });

  doc.querySelectorAll('h4').forEach(heading => {
    const header = doc.createElement('header');
    Array.from(heading.attributes).forEach(attribute => header.setAttribute(attribute.name, attribute.value));
    header.removeAttribute('style');
    header.innerHTML = heading.innerHTML;
    heading.replaceWith(header);
  });

  doc.querySelectorAll('div.form-section').forEach(div => {
    const section = doc.createElement('section');
    Array.from(div.attributes).forEach(attribute => section.setAttribute(attribute.name, attribute.value));
    section.innerHTML = div.innerHTML;
    div.replaceWith(section);
  });

  doc.querySelectorAll('[style]').forEach(element => {
    const style = (element.getAttribute('style') ?? '').replace(/\s+/g, '').toLowerCase();
    if (style.includes('display:none')) {
      element.remove();
    }
  });

  doc.querySelectorAll('*').forEach(element => {
    EDITOR_ONLY_ATTRIBUTES.forEach(attribute => element.removeAttribute(attribute));
    EDITOR_ONLY_CLASSES.forEach(name => element.classList.remove(name));
    if (element.getAttribute('class') === '') {
      element.removeAttribute('class');
    }
  });
  // Finding links stay in the exported report; a flagged link says so in words.
  markMismatchesForExport(doc);

  return `<!DOCTYPE html>\n${doc.documentElement.outerHTML}`;
}

/**
 * Puts every picture inside the document as a `data:` URL, so the file shows them without the server
 * and without a token. `load` returns the bytes of a stored image. A picture that cannot be loaded is
 * replaced by a note, so a missing image is noticed rather than left as a broken box.
 */
export async function embedImages(
  html: string,
  load: (storedSrc: string, itemId: string | null) => Promise<Blob | null>
): Promise<string> {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const pictures = Array.from(doc.querySelectorAll('img')).filter(image => isStoredImageSrc(image.getAttribute('src')));
  if (pictures.length === 0) {
    return html;
  }

  await Promise.all(
    pictures.map(async image => {
      const src = image.getAttribute('src') as string;
      let blob: Blob | null = null;
      try {
        blob = await load(src, itemIdOfStoredSrc(src));
      } catch {
        blob = null;
      }
      if (blob) {
        image.setAttribute('src', await blobToDataUrl(blob));
      } else {
        const note = doc.createElement('em');
        note.textContent = '[Image unavailable]';
        image.replaceWith(note);
      }
    })
  );
  return `<!DOCTYPE html>\n${doc.documentElement.outerHTML}`;
}

const pad = (value: number) => String(value).padStart(2, '0');

/** `Report-2026-10-14-1530.html`: dated, so files can be told apart, and free of patient data. */
export function exportFileName(
  now: Date = new Date(),
  extension: 'html' | 'pdf' | 'json' | 'csv' = 'html'
): string {
  return (
    `Report-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}.${extension}`
  );
}

export {
  isIOSDevice,
  isAndroidDevice,
  isPhoneOrTablet,
  hasCoarsePointerTouch,
  saveBlob,
  presentSaveReadyButton,
  SAVE_BLOB_REVOKE_MS,
  PRINT_DESKTOP_CLEANUP_MS,
  PRINT_FALLBACK_MS,
  PRINT_FOCUS_GRACE_MS,
  printHtml,
  isIOSStandalone,
} from './saveAndPrint';
export type { SaveOutcome, PrintCleanupOptions, PrintOptions } from './saveAndPrint';

export async function downloadHtml(html: string, fileName: string = exportFileName()): Promise<import('./saveAndPrint').SaveOutcome> {
  return saveBlob(new Blob([html], { type: 'text/html;charset=utf-8' }), fileName);
}

export async function downloadPdf(pdf: Uint8Array, fileName: string = exportFileName(new Date(), 'pdf')): Promise<import('./saveAndPrint').SaveOutcome> {
  return saveBlob(new Blob([pdf], { type: 'application/pdf' }), fileName);
}

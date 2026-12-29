import { stripAiHighlightHtml } from '../aiHighlight';
import type { ReportTemplate, TemplateField } from '../types';

/**
 * The template is the state: what the radiologist typed or picked in the editor, and the text the
 * model wrote, is copied back into the working template. The next Generate sends that template, so
 * each AI field's current text reaches the server as the field's existing content and "Update report"
 * extends it instead of starting from scratch.
 */

const GENERATIVE_TYPES = ['GENERATIVE', 'HTML', 'MERGE'];

const attributeSelector = (name: string, value: string) => `[${name}="${value.replace(/["\\]/g, '\\$&')}"]`;

/** True for markup with no visible content (empty, only whitespace, `<br>`, `&nbsp;`) and no image. */
export function isBlankHtml(html: string): boolean {
  if (/<img\b/i.test(html)) {
    return false;
  }
  const text = html
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .trim();
  return text === '';
}

/** The text of an AI field in the editor: the `data-generative` child when there is one. */
function readGenerativeHtml(container: Element): string {
  const generative = container.querySelector(':scope > [data-generative]');
  const html = stripAiHighlightHtml((generative ?? container).innerHTML);
  // A cleared contentEditable keeps a stray <br>; that is no text.
  return isBlankHtml(html) ? '' : html;
}

const IMAGE_ITEM_SELECTOR = 'img[data-report-item]';

function cssAttr(value: string): string {
  return String(value).replace(/\\/g, "\\\\").replace(/"/g, "\\\"");
}

function placedImagesOf(node: Element): HTMLImageElement[] {
  return Array.from(node.querySelectorAll(IMAGE_ITEM_SELECTOR)).map(img => img.cloneNode(true) as HTMLImageElement);
}

/** Puts kept key images back after Generate rewrites a field, including their width. */
function restorePlacedImages(target: Element, images: HTMLImageElement[]): void {
  images.forEach(kept => {
    const id = kept.getAttribute('data-report-item');
    const copy = kept.cloneNode(true) as HTMLImageElement;
    if (!id) {
      target.appendChild(copy);
      return;
    }
    const existing = target.querySelector(`${IMAGE_ITEM_SELECTOR}[data-report-item="${cssAttr(id)}"]`);
    if (existing) existing.replaceWith(copy);
    else target.appendChild(copy);
  });
}

/** Writes text into an AI field in the editor, keeping the `data-generative` child when there is one. */
export function writeGenerativeHtml(container: Element, html: string): void {
  const target = container.querySelector(':scope > [data-generative]') ?? container;
  const kept = placedImagesOf(target);
  target.innerHTML = html;
  // Generated-mode sanitization strips data-* and unsafe src (including blob:), so a model echo
  // cannot be matched by id. Drop the model's <img> tags and put the kept copies back.
  target.querySelectorAll('img').forEach(img => img.remove());
  restorePlacedImages(target, kept);
}

function syncControl(doc: Document, control: Element): void {
  const tag = control.tagName.toLowerCase();

  if (tag === 'input') {
    const input = control as HTMLInputElement;
    const type = (input.type || 'text').toLowerCase();
    if (type === 'checkbox' || type === 'radio') {
      const counterpart = doc.querySelector(`input${attributeSelector('value', input.value)}`);
      if (!counterpart) {
        return;
      }
      if (type === 'radio') {
        const name = input.getAttribute('name');
        if (input.checked && name) {
          doc.querySelectorAll(`input[type="radio"]${attributeSelector('name', name)}`).forEach(other => {
            other.removeAttribute('checked');
          });
        }
      }
      if (input.checked) {
        counterpart.setAttribute('checked', 'checked');
      } else {
        counterpart.removeAttribute('checked');
      }
      return;
    }
    const counterpart = input.id ? doc.querySelector(`input${attributeSelector('id', input.id)}`) : doc.querySelector('input');
    // Only write what differs, so an untouched field is not turned into an edited one.
    if (counterpart && (counterpart.getAttribute('value') ?? '') !== input.value) {
      counterpart.setAttribute('value', input.value);
    }
    return;
  }

  if (tag === 'textarea') {
    const textarea = control as HTMLTextAreaElement;
    const counterpart = textarea.id
      ? doc.querySelector(`textarea${attributeSelector('id', textarea.id)}`)
      : doc.querySelector('textarea');
    if (counterpart && (counterpart.textContent ?? '') !== textarea.value) {
      counterpart.textContent = textarea.value;
    }
    return;
  }

  if (tag === 'select') {
    const select = control as HTMLSelectElement;
    const counterpart = select.id
      ? doc.querySelector(`select${attributeSelector('id', select.id)}`)
      : doc.querySelector('select');
    if (!counterpart) {
      return;
    }
    const options = Array.from(counterpart.querySelectorAll('option'));
    const optionValue = (option: Element) => option.getAttribute('value') ?? option.textContent ?? '';
    // A select with no `selected` option shows its first one: that is its state, not a change.
    const current = options.find(option => option.hasAttribute('selected')) ?? options[0];
    const chosen = select.selectedIndex >= 0 ? select.value : undefined;
    if (chosen === undefined || (current && optionValue(current) === chosen)) {
      return;
    }
    options.forEach(option => {
      if (optionValue(option) === chosen) {
        option.setAttribute('selected', 'selected');
      } else {
        option.removeAttribute('selected');
      }
    });
    return;
  }

  // AI / HTML / merge containers
  const type = control.getAttribute('data-field-type') ?? '';
  if (!GENERATIVE_TYPES.includes(type)) {
    return;
  }
  const counterpart = control.id
    ? doc.querySelector(`[data-field-type]${attributeSelector('id', control.id)}`)
    : doc.querySelector('[data-field-type]');
  if (!counterpart) {
    return;
  }
  const html = readGenerativeHtml(control);
  if (type === 'GENERATIVE') {
    let generative = counterpart.querySelector(':scope > [data-generative]');
    if (!generative) {
      generative = doc.createElement('div');
      generative.setAttribute('data-generative', '');
      counterpart.insertBefore(generative, counterpart.firstChild);
    }
    generative.innerHTML = html;
  } else {
    counterpart.innerHTML = html;
  }
}

/** Copies one field's current state from the editor into the field's template. Returns true when it changed. */
function syncField(field: TemplateField, root: ParentNode): boolean {
  const controls = Array.from(root.querySelectorAll(attributeSelector('data-field-name', field.name)));
  if (!controls.length || !field.template) {
    return false;
  }

  const parse = (html: string) => new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const doc = parse(field.template);
  const before = doc.body.innerHTML;

  controls.forEach(control => syncControl(doc, control));

  const after = doc.body.innerHTML;
  if (after === before) {
    return false;
  }
  field.template = after;
  field.edited = true;
  return true;
}

/** Copies every field of the template from the editor. Returns the number of fields that changed. */
export function syncTemplateFromDom(template: ReportTemplate, root: ParentNode): number {
  let changed = 0;
  for (const section of template.sections ?? []) {
    for (const field of section.fields ?? []) {
      if (syncField(field, root)) {
        changed += 1;
      }
    }
  }
  return changed;
}

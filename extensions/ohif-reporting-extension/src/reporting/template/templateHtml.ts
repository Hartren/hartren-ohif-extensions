import { escapeHtml, sanitizeHtml } from '../editor/sanitizeHtml';
import type { ReportItem, ReportTemplate, TemplateField, TemplateSection } from '../types';

/**
 * Builds the HTML shown in the editor from a template.
 *
 * Each AI field and form control is tagged with `data-field-name` so the editor can tell which field
 * an edit belongs to. The `data-template` and `data-personalize` helper divs are not shown (they stay
 * in the template that is sent to the API).
 */

const FIELD_TYPES_WITH_NAME = ['GENERATIVE', 'HTML', 'MERGE'];

/** One field of a section, ready for the editor. */
export function renderField(field: TemplateField): string {
  if (!field.template) {
    return field.displayName
      ? `<div class="field-row"><label class="field-label">${escapeHtml(field.displayName)}</label></div>`
      : '';
  }

  const doc = new DOMParser().parseFromString(`<body>${field.template}</body>`, 'text/html');
  const fieldName = field.name;

  doc.body.querySelectorAll('input, textarea, select').forEach(control => {
    control.setAttribute('data-field-name', fieldName);
  });
  doc.body.querySelectorAll('[data-field-type]').forEach(element => {
    const type = element.getAttribute('data-field-type') ?? '';
    const tag = element.tagName.toLowerCase();
    if ((tag === 'div' || tag === 'span') && FIELD_TYPES_WITH_NAME.includes(type)) {
      if (!element.hasAttribute('data-field-name')) {
        element.setAttribute('data-field-name', fieldName);
      }
    }
  });
  doc.body.querySelectorAll('div[data-template], div[data-personalize]').forEach(helper => helper.remove());

  return doc.body.innerHTML;
}

const isSingleLineStyle = (section: TemplateSection) => parseInt(String(section.sectionType), 10) === 0;

function renderSection(section: TemplateSection): string {
  const name = escapeHtml(section.sectionName);
  const singleLineClass = section.sectionType === 0 ? ' single-line' : '';
  const style = isSingleLineStyle(section) ? ' style="display:flex;align-items:center"' : '';
  const title = escapeHtml(section.displayName || section.sectionName);
  const colon = isSingleLineStyle(section) ? ' :' : '';

  return (
    `<section id="${name}" data-section-name="${name}" class="form-section${singleLineClass}"${style}>` +
    `<h4 style="margin-top: 0.5rem;margin-bottom: 0.5rem;">${title}${colon}</h4>` +
    (section.fields ?? []).map(renderField).join('') +
    `</section>`
  );
}

/** Sources an image may have: a web address, an inline picture, or the address of a stored image. */
const SAFE_IMAGE_SOURCE =
  /^(?:https?:\/\/|data:image\/(?:png|jpe?g|gif|webp|bmp);base64,|\/api\/StructuredReport\/Image\?)/i;

/**
 * The thumbnails of the report's `Image` items. The editor puts them in the template's own images
 * block (`.image-section-body`), or in a "Key images" block it adds before the signature when the
 * template has none (`EditorController.setKeyImages`).
 */
export function renderKeyImages(items: ReportItem[]): string {
  const images = items.filter(item => item.itemType === 'Image');
  const cells = images
    .map(item => {
      const source = typeof item.itemText === 'string' ? item.itemText.trim() : '';
      if (!SAFE_IMAGE_SOURCE.test(source)) {
        return '';
      }
      return (
        `<div id="image${escapeHtml(item.itemID)}" class="key-image__item">` +
        `<img class="key-image-img" data-report-item="${escapeHtml(item.itemID)}" src="${escapeHtml(source)}" ` +
        `width="217" height="144" alt="Key image ${escapeHtml(item.itemID)}" style="object-fit: cover;" />` +
        `</div>`
      );
    })
    .join('');
  return `<div class="image-section-body"><div class="sc-image-container">${cells}</div></div>`;
}

/**
 * The whole document for a template: its sections, nothing above them. Patient details appear only
 * through the template's own fields (e.g. `{{D:PatientID}}`) when the template defines them.
 */
export function buildEditorHtml(template: ReportTemplate): string {
  const sections = template.sections ?? [];
  const html =
    `<div class="panel panel-default document-preview"><div class="panel-body">` +
    sections.map(renderSection).join('') +
    `</div></div>`;

  return sanitizeHtml(html, 'document');
}

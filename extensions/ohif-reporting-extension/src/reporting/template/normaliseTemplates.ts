import type { ReportTemplate, TemplateField } from '../types';
import { OWN_OTHER_ATTRIBUTE, ownOtherElement } from './otherField';

/** The synthetic field that receives findings which fit no other field. */
export const OTHER_FIELD_NAME = 'Other';

/** The visible label of the added Other field. A template's own Other field keeps its label. */
export const OTHER_FIELD_LABEL = 'Other findings';
/** Wraps the added Other field with its label; exports leave the wrapper out while Other is empty. */
export const OTHER_FIELD_WRAPPER_CLASS = 'rr-other-findings';

const OTHER_FIELD_TEMPLATE = `
<div class="${OTHER_FIELD_WRAPPER_CLASS}"><label class="field-label">${OTHER_FIELD_LABEL}</label>
<div data-field-name="Other" id="Other" data-field-type="GENERATIVE">
  <div data-generative></div>
  <div data-template></div>
  <div data-personalize></div>
</div>
</div>
`;

const isFindingsSection = (sectionName: unknown) =>
  typeof sectionName === 'string' && sectionName.toLowerCase() === 'findings';

const hasAddedOtherField = (fields: TemplateField[]) =>
  fields.some(field => field.name === OTHER_FIELD_NAME || /\sid=["']Other["']/.test(field.template ?? ''));

const GENERATIVE_OPEN_TAG = /<[a-zA-Z][\w-]*\b[^>]*\bdata-field-type\s*=\s*(["'])GENERATIVE\1[^>]*>/gi;

/**
 * `template` with the mark added to `element`'s opening tag and every other byte unchanged. Falls back to
 * re-serializing the parsed markup only when the opening tags cannot be matched one to one.
 */
function withOwnOtherMark(template: string, root: Element, element: Element): string {
  const generative = Array.from(root.querySelectorAll('[data-field-type="GENERATIVE"]'));
  const index = generative.indexOf(element);
  const tags = Array.from(template.matchAll(GENERATIVE_OPEN_TAG));
  if (index >= 0 && tags.length === generative.length) {
    const tag = tags[index];
    const end = (tag.index ?? 0) + tag[0].length - (tag[0].endsWith('/>') ? 2 : 1);
    return `${template.slice(0, end)} ${OWN_OTHER_ATTRIBUTE}${template.slice(end)}`;
  }
  element.setAttribute(OWN_OTHER_ATTRIBUTE, '');
  return root.innerHTML;
}

/**
 * The template's own catch-all field ("Other", "Other findings", "Additional findings",
 * by id, organ, verbal trigger or label), with its AI element marked so unplaced findings go there.
 * Returns the fields with that one marked, or null when the section has none.
 */
function markOwnOtherField(fields: TemplateField[]): TemplateField[] | null {
  if (typeof DOMParser === 'undefined') return null;
  const parser = new DOMParser();
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i];
    if (!field.template?.includes('GENERATIVE')) continue;
    const doc = parser.parseFromString(`<div id="rr-root">${field.template}</div>`, 'text/html');
    const root = doc.getElementById('rr-root');
    const label = field.displayName ?? doc.querySelector('label')?.textContent;
    const element = root && ownOtherElement(root, label);
    if (!element || !root) continue;
    if (element.hasAttribute(OWN_OTHER_ATTRIBUTE)) return fields;
    const marked = [...fields];
    marked[i] = { ...field, template: withOwnOtherMark(field.template, root, element) };
    return marked;
  }
  return null;
}

/**
 * Prepares the templates returned by the API for the editor.
 *
 *  - Every field gets a name that is unique inside its template and stable across page loads
 *    (`s<section>f<field>`). The editor tags each control with it (`data-field-name`) so an edit
 *    can be written back to the right field, and a restored draft still matches.
 *  - The Findings section gets the **Other** field, unless it already has its own catch-all field
 *    (Other, Other findings, Additional findings: see otherField.ts), which then takes the findings
 *    that fit no field.
 *
 * Returns a deep copy; the input is not changed.
 */
export function normaliseTemplates(raw: ReportTemplate[]): ReportTemplate[] {
  return (raw ?? []).map(template => {
    const sections = (template.sections ?? []).map((section, sectionIndex) => {
      let fields: TemplateField[] = (section.fields ?? []).map((field, fieldIndex) => ({
        ...field,
        name: `s${sectionIndex}f${fieldIndex}`,
      }));

      // A template's own Other / Additional findings field takes the unplaced findings.
      const ownOther = !hasAddedOtherField(fields) && isFindingsSection(section.sectionName) ? markOwnOtherField(fields) : null;
      if (ownOther) {
        fields = ownOther;
      } else if (isFindingsSection(section.sectionName) && !hasAddedOtherField(fields)) {
        fields = [
          ...fields,
          { name: OTHER_FIELD_NAME, displayName: OTHER_FIELD_LABEL, template: OTHER_FIELD_TEMPLATE, mergeField: false },
        ];
      }
      return { ...section, fields };
    });
    return { ...template, sections };
  });
}

/**
 * Makes sure every AI field has the three containers the API reads (`data-generative`,
 * `data-template`, `data-personalize`) and that stray content sits inside `data-generative`.
 * Works on a deep copy, which is what is sent to the API; the working template is not changed.
 */
export function withGenerativeContainers(template: ReportTemplate): ReportTemplate {
  const copy: ReportTemplate = JSON.parse(JSON.stringify(template));
  const parser = new DOMParser();

  for (const section of copy.sections ?? []) {
    for (const field of section.fields ?? []) {
      if (!field.template?.includes('data-field-type="GENERATIVE"')) {
        continue;
      }
      const doc = parser.parseFromString(`<div id="root">${field.template}</div>`, 'text/html');

      doc.querySelectorAll('[data-field-type="GENERATIVE"]').forEach(generative => {
        let generativeNode = generative.querySelector(':scope > [data-generative]');
        let templateNode = generative.querySelector(':scope > [data-template]');
        let personalizeNode = generative.querySelector(':scope > [data-personalize]');

        if (!generativeNode) {
          generativeNode = doc.createElement('div');
          generativeNode.setAttribute('data-generative', '');
        }
        if (!templateNode) {
          templateNode = doc.createElement('div');
          templateNode.setAttribute('data-template', '');
        }
        if (!personalizeNode) {
          personalizeNode = doc.createElement('div');
          personalizeNode.setAttribute('data-personalize', '');
        }

        const stray: ChildNode[] = [];
        generative.childNodes.forEach(child => {
          if (child === generativeNode || child === templateNode || child === personalizeNode) {
            return;
          }
          if (child.nodeType === 3 && (child.textContent ?? '').trim() === '') {
            return;
          }
          stray.push(child);
        });
        stray.forEach(node => generativeNode!.appendChild(node));

        generative.innerHTML = '';
        generative.appendChild(generativeNode);
        generative.appendChild(templateNode);
        generative.appendChild(personalizeNode);
      });

      const root = doc.getElementById('root');
      field.template = root ? root.innerHTML : doc.body.innerHTML;
    }
  }
  return copy;
}

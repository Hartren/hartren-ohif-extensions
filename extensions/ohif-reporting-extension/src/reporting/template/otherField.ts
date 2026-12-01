/**
 * A template's own catch-all field ("Other", "Other findings", "Additional findings"), where findings
 * that fit no other field go. Same rule as the Hartren server's catch-all check and
 * the standalone report editor's:
 *
 *  - the AI field's `data-field-id` or `id` is `other` or `additional-findings`, or
 *  - its `data-organ` is `other`, or
 *  - its verbal trigger, or the field's label, is Other, Other findings, Additional or Additional findings
 *    (case-insensitive, a trailing colon ignored).
 *
 * When a template has one, we use it and do not add our own "Other findings" field.
 */

/** Marks the AI field of a template's own catch-all field in the editor, so unplaced findings go there. */
export const OWN_OTHER_ATTRIBUTE = 'data-rr-other';

const CATCH_ALL_IDS = new Set(['other', 'additional-findings']);
const CATCH_ALL_NAMES = new Set(['other', 'other findings', 'additional', 'additional findings']);

/** True for a label or verbal trigger that names the catch-all field. */
export function isCatchAllName(text: unknown): boolean {
  if (typeof text !== 'string') return false;
  const name = text.trim().replace(/:+$/, '').trim().toLowerCase();
  return CATCH_ALL_NAMES.has(name);
}

/** True for an AI field element that is a catch-all by its own attributes. */
export function isCatchAllElement(element: Element): boolean {
  const id = (element.getAttribute('data-field-id') || element.id || '').trim().toLowerCase();
  if (CATCH_ALL_IDS.has(id)) return true;
  if ((element.getAttribute('data-organ') || '').trim().toLowerCase() === 'other') return true;
  return isCatchAllName(element.getAttribute('data-field-verbal-trigger'));
}

/**
 * The AI field element of a template field's own catch-all, or null. `label` is the field's label
 * (displayName), which counts like a verbal trigger.
 */
export function ownOtherElement(root: ParentNode, label?: unknown): Element | null {
  const generative = Array.from(root.querySelectorAll('[data-field-type="GENERATIVE"]'));
  const byAttributes = generative.find(isCatchAllElement);
  if (byAttributes) return byAttributes;
  return isCatchAllName(label) && generative.length ? generative[0] : null;
}

/**
 * Where findings that fit no field go in the editor: our added Other field, else the template's own
 * catch-all (marked when the template was prepared, or recognised by its attributes in an older letter).
 */
export function findOtherTarget(root: HTMLElement): Element | null {
  // Only the Findings section is searched (the whole letter only when it has no Findings section),
  // so a catch-all-looking field elsewhere (e.g. in the Impression) never takes findings.
  const findings = Array.from(root.querySelectorAll<HTMLElement>('section[data-section-name]')).filter(section =>
    /^findings?$/i.test(section.getAttribute('data-section-name') || '')
  );
  for (const scope of findings.length ? findings : [root]) {
    const target =
      scope.querySelector('div#Other') ?? scope.querySelector(`[${OWN_OTHER_ATTRIBUTE}]`) ?? ownOtherElement(scope);
    if (target) return target;
  }
  return null;
}

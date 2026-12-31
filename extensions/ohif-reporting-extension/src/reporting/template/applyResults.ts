import { escapeHtml, sanitizeHtml } from '../editor/sanitizeHtml';
import type { ApplyOutcome, GenerateReportResult, ReportItem } from '../types';
import { writeGenerativeHtml } from './syncFromDom';
import { findOtherTarget } from './otherField';
import { isProtectedFromWrites } from '../editor/sectionTitles';

/** Class added to every element the model filled. */
export const APPLIED_CLASS = 'rr-ai-applied';
/** Marks the block listing findings that fit no AI field, so it can be replaced on the next render. */
const UNPLACED_ATTRIBUTE = 'data-rr-unplaced';


/** Drops a trailing attribute or text() step: the editor resolves elements, not attribute nodes. */
export function cleanXPath(xpath: string): string {
  if (!xpath || xpath.trim() === '') {
    return xpath;
  }
  const attribute = xpath.match(/\/@([\w-]+)$/);
  if (attribute) {
    return xpath.slice(0, xpath.length - attribute[0].length);
  }
  if (xpath.endsWith('/text()')) {
    return xpath.slice(0, -'/text()'.length);
  }
  return xpath;
}

/** Keeps a document-wide `//...` path inside the editor: the host page may reuse the same ids. */
function scopeXPath(xpath: string): string {
  return xpath.startsWith('//') ? `.${xpath}` : xpath;
}

export function findTarget(root: HTMLElement, xpath: string | null | undefined): Element | null {
  if (!xpath || xpath.trim() === '') {
    return null;
  }
  try {
    const doc = root.ownerDocument;
    const result = doc.evaluate(
      scopeXPath(cleanXPath(xpath)),
      root,
      null,
      XPathResult.FIRST_ORDERED_NODE_TYPE,
      null
    );
    let node = result.singleNodeValue as Node | null;
    if (node && node.nodeType === Node.ATTRIBUTE_NODE) {
      node = (node as Attr).ownerElement;
    }
    // never act on an element outside the editor, even if the path was absolute
    return node && node.nodeType === Node.ELEMENT_NODE && root.contains(node) ? (node as Element) : null;
  } catch {
    // an XPath the browser cannot evaluate is treated as "no such element"
    return null;
  }
}

interface CheckboxGroup {
  type: 'checkbox-group';
  items: Array<{ element: HTMLInputElement; checked: boolean }>;
}

type Suggestion = GenerateReportResult | CheckboxGroup;

/**
 * Checkbox suggestions for the same parent are handled together. Everything else is returned in order.
 */
function groupCheckboxes(root: HTMLElement, results: GenerateReportResult[]): Suggestion[] {
  const groups = new Map<Element, CheckboxGroup>();
  const grouped = new Set<GenerateReportResult>();

  for (const result of results) {
    if (!result?.xpath || !result.xpath.includes('/@checked')) {
      continue;
    }
    const node = findTarget(root, result.xpath) as HTMLInputElement | null;
    if (!node || node.tagName.toLowerCase() !== 'input' || node.type !== 'checkbox') {
      continue;
    }
    const parent = node.closest('p,div,label,fieldset') ?? node.parentElement;
    if (!parent) {
      continue;
    }
    if (!groups.has(parent)) {
      groups.set(parent, { type: 'checkbox-group', items: [] });
    }
    groups.get(parent)!.items.push({ element: node, checked: result.value === 'true' });
    grouped.add(result);
  }

  return [...groups.values(), ...results.filter(result => !grouped.has(result))];
}

function setChecked(input: HTMLInputElement, checked: boolean): void {
  input.checked = checked;
  if (checked) {
    input.setAttribute('checked', 'checked');
  } else {
    input.removeAttribute('checked');
  }
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function plainText(html: string): string {
  const holder = document.createElement('div');
  holder.innerHTML = sanitizeHtml(html, 'generated');
  return holder.textContent ?? '';
}

/** Writes one value into one element, the way that kind of element needs. Returns false if nothing was written. */
function writeValue(target: Element, value: string): boolean {
  const tag = target.tagName.toLowerCase();

  if (tag === 'input') {
    const input = target as HTMLInputElement;
    const type = (input.type || 'text').toLowerCase();
    if (type === 'checkbox' || type === 'radio') {
      setChecked(input, value === 'true' || value === 'checked');
      return true;
    }
    const text = plainText(value);
    input.value = text;
    input.setAttribute('value', text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }

  if (tag === 'textarea') {
    const textarea = target as HTMLTextAreaElement;
    const text = plainText(value);
    textarea.value = text;
    textarea.textContent = text;
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }

  if (tag === 'option') {
    const option = target as HTMLOptionElement;
    const select = option.parentElement as HTMLSelectElement | null;
    const chosen = value === 'true';
    option.selected = chosen;
    select?.querySelectorAll('option').forEach(each => {
      if (each === option && chosen) {
        each.setAttribute('selected', 'selected');
      } else {
        each.removeAttribute('selected');
      }
    });
    select?.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  if (tag === 'select') {
    const select = target as HTMLSelectElement;
    const match = Array.from(select.options).find(each => each.value === value || each.text === value);
    if (!match) {
      return false;
    }
    select.value = match.value;
    select.querySelectorAll('option').forEach(each => {
      if (each === match) {
        each.setAttribute('selected', 'selected');
      } else {
        each.removeAttribute('selected');
      }
    });
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  // AI / HTML / merge field, or any other container
  writeGenerativeHtml(target, sanitizeHtml(value, 'generated'));
  return true;
}

const ATTRIBUTE_STEP = /\/@[\w-]+$/;

/**
 * True when a Generate result's xpath names a Findings-type AI field in the letter: the node it
 * selects is a GENERATIVE field whose data-content-type names a finding (any case; templates use
 * "FINDING" and "finding"). Attribute xpaths (/@value, /@checked, /@selected) never count. The type
 * comes from the letter, not from the result: batch results carry no contentType.
 */
function isFindingsFieldResult(root: HTMLElement, result: GenerateReportResult): boolean {
  const selector = result?.xpath;
  if (!selector || ATTRIBUTE_STEP.test(selector)) {
    return false;
  }
  const node = findTarget(root, selector);
  if (!node?.getAttribute || node.getAttribute('data-field-type') !== 'GENERATIVE') {
    return false;
  }
  return /finding/i.test(node.getAttribute('data-content-type') || '');
}

/**
 * True when a Generate result writes into a legacy MRRT Findings textarea: the node it selects is a
 * <textarea> outside every GENERATIVE field whose own data-content-type names a finding. Only this
 * explicit typed metadata marks a legacy textarea as a Findings field; names, labels and text are
 * not used. Attribute xpaths never count.
 */
function isLegacyFindingsTextAreaResult(root: HTMLElement, result: GenerateReportResult): boolean {
  const selector = result?.xpath;
  if (!selector || ATTRIBUTE_STEP.test(selector)) {
    return false;
  }
  const node = findTarget(root, selector);
  if (!node?.getAttribute || node.tagName.toLowerCase() !== 'textarea') {
    return false;
  }
  if (node.closest('[data-field-type="GENERATIVE" i], [data-generative]')) {
    return false;
  }
  return /finding/i.test(node.getAttribute('data-content-type') || '');
}

/** True when a result value carries visible text once markup is removed. */
function hasWrittenText(value: string | null | undefined): boolean {
  return typeof value === 'string' && plainText(value).trim() !== '';
}

export const SOURCE_ITEMS_ATTRIBUTE = 'data-source-items';
const SOURCE_ITEM_ID = /^[\w-]{1,64}$/;

/**
 * Records which report items a written field came from, unioned with what an earlier write recorded. Ids that do not
 * look like item ids are dropped. Editor only: exports and copies strip it, and the server keeps only existing ids.
 */
function setSourceItems(target: Element, itemIds: unknown): void {
  if (!Array.isArray(itemIds)) {
    return; // the API said nothing about sources: keep what the field had
  }
  const previous = (target.getAttribute(SOURCE_ITEMS_ATTRIBUTE) ?? '').split(/\s+/);
  const ids = [...new Set([...previous, ...itemIds.map(id => String(id ?? '').trim())].filter(id => SOURCE_ITEM_ID.test(id)))];
  if (ids.length === 0) {
    target.removeAttribute(SOURCE_ITEMS_ATTRIBUTE);
  } else {
    target.setAttribute(SOURCE_ITEMS_ATTRIBUTE, ids.join(' '));
  }
}

/** Takes a deleted item's id out of every field's sources, at once. */
export function removeSourceItem(root: ParentNode, itemId: string): void {
  root.querySelectorAll(`[${SOURCE_ITEMS_ATTRIBUTE}]`).forEach(element => {
    const ids = (element.getAttribute(SOURCE_ITEMS_ATTRIBUTE) ?? '').split(/\s+/).filter(id => id && id !== itemId);
    if (ids.length === 0) {
      element.removeAttribute(SOURCE_ITEMS_ATTRIBUTE);
    } else {
      element.setAttribute(SOURCE_ITEMS_ATTRIBUTE, ids.join(' '));
    }
  });
}

/**
 * Writes the suggestions into the editor.
 *
 *  - A suggestion without a value is skipped: it must not wipe what is already there.
 *  - An entry without an XPath is the API's "findings that fit no field" marker. It carries no text;
 *    only its item ids are used (see {@link renderUnplacedFindings}). Extra properties on that
 *    entry (for example a future `reason`) are ignored and do not hide the finding from Other.
 *  - Model text is sanitised before it is written.
 */
export function applyResults(root: HTMLElement, results: GenerateReportResult[]): ApplyOutcome {
  const outcome: ApplyOutcome = { applied: 0, missing: 0, unplacedItemIds: [] };
  const list = Array.isArray(results) ? results.filter(Boolean) : [];

  const noTarget = list.filter(result => !result.xpath);
  const placed = list.filter(result => !!result.xpath);

  // Results whose write was accepted: target found, non-empty value, not protected, written.
  const written = new Set<GenerateReportResult>();

  for (const suggestion of groupCheckboxes(root, placed)) {
    if ('type' in suggestion && suggestion.type === 'checkbox-group') {
      for (const item of suggestion.items) {
        setChecked(item.element, item.checked);
        item.element.classList.add(APPLIED_CLASS);
        outcome.applied += 1;
      }
      continue;
    }

    const result = suggestion as GenerateReportResult;
    const target = findTarget(root, result.xpath);
    if (!target) {
      outcome.missing += 1;
      continue;
    }
    if (result.value === null || result.value === undefined || result.value === '') {
      continue;
    }
    // Generate fills fields; it never rewrites a section title, or a section holding one.
    const writes = /^(input|textarea|select|option)$/i.test(target.tagName)
      ? target
      : target.querySelector(':scope > [data-generative]') ?? target;
    if (isProtectedFromWrites(writes)) {
      continue;
    }
    if (writeValue(target, result.value)) {
      target.classList.add(APPLIED_CLASS);
      setSourceItems(target, result.itemIds);
      outcome.applied += 1;
      written.add(result);
    }
  }

  // Findings the API listed under "no target", minus the findings a Findings-type field cited,
  // minus the findings written (non-empty, accepted) into a legacy MRRT Findings textarea.
  // A finding cited only by the Impression, a Recommendation or another MRRT control is still
  // listed: citing it there does not put it in the Findings text.
  const cited = new Set(
    placed
      .filter(
        result =>
          isFindingsFieldResult(root, result) ||
          (written.has(result) && hasWrittenText(result.value) && isLegacyFindingsTextAreaResult(root, result))
      )
      .flatMap(result => result.itemIds ?? [])
      .map(id => String(id).toLowerCase())
  );
  const unplaced = new Set<string>();
  for (const result of noTarget) {
    for (const id of result.itemIds ?? []) {
      if (!cited.has(String(id).toLowerCase())) {
        unplaced.add(String(id));
      }
    }
  }
  outcome.unplacedItemIds = [...unplaced];
  return outcome;
}

/**
 * Lists findings that fit no AI field in the **Other** field, in a block that is replaced on every
 * render (so repeated renders never stack copies). With no findings the block is removed.
 *
 * Returns true when the list is now in the document, false when there is nowhere to put it (the
 * template has no Findings section, so no **Other** field).
 */
export function renderUnplacedFindings(root: HTMLElement, findings: ReportItem[]): boolean {
  // Our added Other field, or the template's own Other / Additional findings field.
  const other = findOtherTarget(root);
  root.querySelectorAll(`[${UNPLACED_ATTRIBUTE}]`).forEach(block => block.remove());

  if (!findings.length) {
    return true;
  }
  if (!other) {
    return false;
  }

  const block = root.ownerDocument.createElement('div');
  block.setAttribute(UNPLACED_ATTRIBUTE, '');
  const list = findings
    .map(finding => {
      // A finding saved under Other (it named no field) is already in Other: no "Other: " prefix.
      const name = typeof finding.organ === 'string' ? finding.organ.trim() : '';
      const organ = name && name.toLowerCase() !== 'other' ? `${escapeHtml(name)}: ` : '';
      // data-report-item names the finding, so a linked finding listed here can carry its link; exports strip it.
      return `<li data-report-item="${escapeHtml(String(finding.itemID ?? (finding as any).itemId ?? ''))}">${organ}${escapeHtml(finding.itemText)}</li>`;
    })
    .join('');
  block.innerHTML = `<ul>${list}</ul>`;

  const generative = other.querySelector(':scope > [data-generative]') ?? other;
  generative.appendChild(block);
  other.classList.add(APPLIED_CLASS);
  return true;
}

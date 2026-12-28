/**
 * Section titles and field labels are not editable. The standalone report editor and the viewer have the same
 * file: keep the two copies byte-identical.
 *
 * A section title is the h3, h4 or header that titles a `section[data-section-name]`: the standalone editor's <h3>,
 * Template Builder's <header>, the viewer's <h4> and the "Key images" heading.
 * A field label is a <label> in the letter: the field header before or after a field control (Technique,
 * Indication) or field body (the added Other findings field). A label that wraps its own control is that
 * control's text, not a field header, and is left alone.
 * Titles and field labels get contenteditable="false" on screen (never saved), and an edit that would type over,
 * delete, merge or paste over one is refused. Generate and the Assistant never write into a title.
 */

export const SECTION_TITLE_SELECTOR = ["h3", "h4", "header"].map((tag) => `section[data-section-name] > ${tag}`).join(", ");

/** A field label: a <label> that does not wrap its own control. */
export const FIELD_LABEL_SELECTOR = "label";
const LABEL_CONTROL_SELECTOR = "input, select, textarea, button";

const elementOf = (node) => (node && node.nodeType === 1 ? node : (node && node.parentElement) || null);

/** The section titles of `root`. */
export function sectionTitlesOf(root) {
  return root && root.querySelectorAll ? Array.from(root.querySelectorAll(SECTION_TITLE_SELECTOR)) : [];
}

/** The section title `node` is in (or is), or null. */
export function sectionTitleOf(node) {
  const element = elementOf(node);
  return element && element.closest ? element.closest(SECTION_TITLE_SELECTOR) : null;
}

/** Whether Generate or the Assistant must not write into `node`: a title, inside one, or a section holding one. */
export function isProtectedFromWrites(node) {
  const element = elementOf(node);
  if (!element) return false;
  if (sectionTitleOf(element)) return true;
  return Boolean(element.matches && element.matches("section[data-section-name]") && element.querySelector(SECTION_TITLE_SELECTOR));
}

/** The field labels of `root`. */
export function fieldLabelsOf(root) {
  if (!root || !root.querySelectorAll) return [];
  return Array.from(root.querySelectorAll(FIELD_LABEL_SELECTOR)).filter((label) => !label.querySelector(LABEL_CONTROL_SELECTOR));
}

/** The field label `node` is in (or is), or null. */
export function fieldLabelOf(node) {
  const element = elementOf(node);
  const label = element && element.closest ? element.closest(FIELD_LABEL_SELECTOR) : null;
  return label && !label.querySelector(LABEL_CONTROL_SELECTOR) ? label : null;
}

/** The section titles and field labels of `root`, in document order. */
function lockedNodesOf(root) {
  const nodes = [...sectionTitlesOf(root), ...fieldLabelsOf(root)];
  return nodes.sort((a, b) => (a === b ? 0 : a.compareDocumentPosition(b) & 4 ? -1 : 1));
}

const inLockedNode = (node) => Boolean(sectionTitleOf(node) || fieldLabelOf(node));

/** Marks every section title and field label of the letter on screen not editable. */
export function lockSectionTitles(root) {
  lockedNodesOf(root).forEach((node) => node.setAttribute("contenteditable", "false"));
  return root;
}

/** Removes the screen-only lock from a copy of the letter that is about to be saved or printed. */
export function unlockSectionTitles(root) {
  lockedNodesOf(root).forEach((node) => {
    if (node.getAttribute("contenteditable") === "false") node.removeAttribute("contenteditable");
  });
  return root;
}

const blank = (text) => String(text || "").replace(/[\s\u00a0\u200b]/g, "") === "";

function nothingBetween(doc, from, to) {
  const between = doc.createRange();
  try {
    between.setStart(from.node, from.offset);
    between.setEnd(to.node, to.offset);
  } catch (error) {
    return false;
  }
  if (between.collapsed && !(from.node === to.node && from.offset === to.offset)) return false;
  const holds = between.cloneContents();
  return blank(holds.textContent) && !(holds.querySelector && holds.querySelector("img, table, hr, input, select, textarea"));
}

const after = (node) => ({ node: node.parentNode, offset: Array.prototype.indexOf.call(node.parentNode.childNodes, node) + 1 });
const before = (node) => ({ node: node.parentNode, offset: Array.prototype.indexOf.call(node.parentNode.childNodes, node) });

/**
 * Whether an edit of `range` would change a section title or a field label. `direction` is "backward"
 * (Backspace), "forward" (Delete) or "replace" (typing or pasting over the selection). A selection that touches
 * a title or label is refused; a Backspace with only blank space back to the title or label above, or a Delete
 * with only blank space up to the next title or label, would merge it and is refused too.
 */
export function editTouchesSectionTitle(root, range, direction = "replace") {
  if (!root || !range) return false;
  const locked = lockedNodesOf(root);
  if (!locked.length) return false;
  if (inLockedNode(range.startContainer) || inLockedNode(range.endContainer)) return true;
  if (!range.collapsed) return locked.some((node) => range.intersectsNode(node));
  const doc = root.ownerDocument;
  const caret = { node: range.startContainer, offset: range.startOffset };
  const position = (node) => {
    const point = doc.createRange();
    point.setStart(caret.node, caret.offset);
    return point.comparePoint(node, 0);
  };
  if (direction === "backward") {
    const above = locked.filter((node) => position(node) < 0).pop();
    return Boolean(above) && nothingBetween(doc, after(above), caret);
  }
  if (direction === "forward") {
    const below = locked.find((node) => position(node) > 0);
    return Boolean(below) && nothingBetween(doc, caret, before(below));
  }
  return false;
}

const directionOfInput = (inputType) => {
  const type = String(inputType || "");
  if (/^delete.*Backward$/.test(type)) return "backward";
  if (/^delete.*Forward$/.test(type)) return "forward";
  return "replace";
};

/**
 * Refuses (preventDefault) a keydown (Backspace, Delete, typing over a selection), beforeinput, paste or cut that would
 * change a section title or a field label. Returns true when it refused the edit.
 */
export function guardSectionTitles(root, event) {
  if (!root || !event) return false;
  const doc = root.ownerDocument;
  const selection = doc && doc.getSelection ? doc.getSelection() : null;
  const range = selection && selection.rangeCount ? selection.getRangeAt(0) : null;
  if (!range || !root.contains(range.commonAncestorContainer)) return false;
  let direction = null;
  if (event.type === "keydown") {
    if (event.key === "Backspace") direction = range.collapsed ? "backward" : "replace";
    else if (event.key === "Delete") direction = range.collapsed ? "forward" : "replace";
    else if (event.key === "Enter" || (event.key && event.key.length === 1 && !event.ctrlKey && !event.metaKey)) direction = range.collapsed ? null : "replace";
  } else if (event.type === "beforeinput") {
    direction = range.collapsed ? directionOfInput(event.inputType) : "replace";
    if (range.collapsed && direction === "replace") direction = inLockedNode(range.startContainer) ? "replace" : null;
  } else if (event.type === "paste" || event.type === "cut") {
    direction = range.collapsed && event.type !== "cut" ? (inLockedNode(range.startContainer) ? "replace" : null) : "replace";
  }
  if (!direction || !editTouchesSectionTitle(root, range, direction)) return false;
  event.preventDefault();
  return true;
}

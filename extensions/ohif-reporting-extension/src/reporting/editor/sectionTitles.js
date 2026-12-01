/**
 * Section titles are not editable. The standalone report editor and the viewer have the same file:
 * keep the two copies byte-identical.
 *
 * A section title is the h3, h4 or header that titles a `section[data-section-name]`: the standalone editor's <h3>,
 * Template Builder's <header>, the viewer's <h4> and the "Key images" heading. Field labels are not titles.
 * Titles get contenteditable="false" on screen (never saved), and an edit that would type over, delete, merge or
 * paste over a title is refused. Generate and the Assistant never write into a title.
 */

export const SECTION_TITLE_SELECTOR = ["h3", "h4", "header"].map((tag) => `section[data-section-name] > ${tag}`).join(", ");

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

/** Marks every section title of the letter on screen not editable. */
export function lockSectionTitles(root) {
  sectionTitlesOf(root).forEach((title) => title.setAttribute("contenteditable", "false"));
  return root;
}

/** Removes the screen-only lock from a copy of the letter that is about to be saved or printed. */
export function unlockSectionTitles(root) {
  sectionTitlesOf(root).forEach((title) => {
    if (title.getAttribute("contenteditable") === "false") title.removeAttribute("contenteditable");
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
 * Whether an edit of `range` would change a section title. `direction` is "backward" (Backspace), "forward"
 * (Delete) or "replace" (typing or pasting over the selection). A selection that touches a title is refused; a
 * Backspace with only blank space back to the title above, or a Delete with only blank space up to the next
 * title, would merge the title and is refused too.
 */
export function editTouchesSectionTitle(root, range, direction = "replace") {
  if (!root || !range) return false;
  const titles = sectionTitlesOf(root);
  if (!titles.length) return false;
  if (sectionTitleOf(range.startContainer) || sectionTitleOf(range.endContainer)) return true;
  if (!range.collapsed) return titles.some((title) => range.intersectsNode(title));
  const doc = root.ownerDocument;
  const caret = { node: range.startContainer, offset: range.startOffset };
  const position = (title) => {
    const point = doc.createRange();
    point.setStart(caret.node, caret.offset);
    return point.comparePoint(title, 0);
  };
  if (direction === "backward") {
    const above = titles.filter((title) => position(title) < 0).pop();
    return Boolean(above) && nothingBetween(doc, after(above), caret);
  }
  if (direction === "forward") {
    const below = titles.find((title) => position(title) > 0);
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
 * change a section title. Returns true when it refused the edit.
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
    if (range.collapsed && direction === "replace") direction = sectionTitleOf(range.startContainer) ? "replace" : null;
  } else if (event.type === "paste" || event.type === "cut") {
    direction = range.collapsed && event.type !== "cut" ? (sectionTitleOf(range.startContainer) ? "replace" : null) : "replace";
  }
  if (!direction || !editTouchesSectionTitle(root, range, direction)) return false;
  event.preventDefault();
  return true;
}

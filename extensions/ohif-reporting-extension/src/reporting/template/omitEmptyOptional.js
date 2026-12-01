// Print and Download PDF leave out optional fields with no value, and a section whose fields were all left out.
// Required fields always print, so a missing required value stays visible. The editor and preview are not
// touched: this runs on the print clone only. The same "empty" rule decides which required fields Prelim and
// Sign list.
//
// The standalone report editor and the viewer have the same file: keep the two copies byte-identical.
// The Hartren API follows the same rule.

const CONTAINER_TYPES = new Set(["INLINEFIELD"]);
const HIDDEN_PARTS = "[data-template], [data-personalize], select[name='quick-responses']";
// An unfilled merge or template placeholder, e.g. {{PatientAge}} or [Indication].
const PLACEHOLDER = /^(\{\{[^{}]*\}\}|\[[^[\]]*\])$/;

const isContainer = (node) => node.tagName === "SECTION" || CONTAINER_TYPES.has(node.getAttribute("data-field-type") || "");

/** The field elements of a letter: one per field (a radio or checkbox group counts once, by its container). */
function fieldsOf(root) {
  return Array.from(root.querySelectorAll("[data-field-type]")).filter((node) => {
    if (isContainer(node)) return false;
    const outer = node.parentElement?.closest("[data-field-type]");
    return !outer || isContainer(outer);
  });
}

function isRequired(field) {
  const marked = (node) => String(node.getAttribute("data-field-required") || "").toLowerCase() === "true";
  return marked(field) || Array.from(field.querySelectorAll("[data-field-required]")).some(marked);
}

function isBlankText(text) {
  const value = String(text ?? "").replace(/\u00a0/g, " ").trim();
  return value === "" || PLACEHOLDER.test(value);
}

/** Whether a field has nothing to print. `liveOf` maps a cloned control to the one on screen. */
function isEmptyField(field, liveOf) {
  const controls = field.matches("input, select, textarea") ? [field] : Array.from(field.querySelectorAll("input, select, textarea"));
  const values = controls.filter((node) => !node.matches(HIDDEN_PARTS)).map((node) => liveOf(node) || node);
  if (values.length) {
    return values.every((node) => {
      if (node.tagName === "SELECT") return isBlankText(node.value);
      const type = String(node.type || "").toLowerCase();
      if (type === "checkbox" || type === "radio") return !node.checked;
      return isBlankText(node.value);
    });
  }
  const box = Array.from(field.children).find((child) => child.hasAttribute("data-generative"));
  const content = (box || field).cloneNode(true);
  content.querySelectorAll(HIDDEN_PARTS).forEach((node) => node.remove());
  if (content.querySelector("img, table, hr")) return false;
  return isBlankText(content.textContent);
}

/** The element that holds the field with its labels (the template's <p>/<div>), or the field itself. */
function wrapperOf(field, fields) {
  const parent = field.parentElement;
  if (!parent || isContainer(parent) || parent.hasAttribute("data-field-type") || !/^(P|DIV|LI)$/.test(parent.tagName)) return field;
  const others = fields.some((other) => other !== field && parent.contains(other));
  return others ? field : parent;
}

/**
 * Removes optional, empty fields from `root` (a clone of the letter) and then any section left with no fields.
 * Sections that had no fields to begin with (static text) and required sections stay.
 */
export function omitEmptyOptionalFields(root, liveOf = () => null) {
  if (!root?.querySelectorAll) return root;
  const fields = fieldsOf(root);
  const touched = new Set();
  fields.forEach((field) => {
    if (isRequired(field) || !isEmptyField(field, liveOf)) return;
    const wrapper = wrapperOf(field, fields);
    if (wrapper === field) {
      const id = field.getAttribute("id");
      if (id) root.querySelectorAll("label[for]").forEach((label) => { if (label.getAttribute("for") === id) label.remove(); });
    }
    for (let node = wrapper.parentElement; node && node !== root; node = node.parentElement) if (isContainer(node)) touched.add(node);
    wrapper.remove();
  });
  // Deepest first, so an emptied subsection is gone before its parent is checked.
  Array.from(touched).reverse().forEach((section) => {
    if (!section.isConnected && !root.contains(section)) return;
    if (String(section.getAttribute("data-section-required") || "").toLowerCase() === "true") return;
    if (fieldsOf(section).length) return;
    section.remove();
  });
  return root;
}

function labelOf(field, root) {
  const id = field.getAttribute("id");
  const byFor = id ? Array.from(root.querySelectorAll("label[for]")).find((label) => label.getAttribute("for") === id) : null;
  const wrapper = field.parentElement;
  const inWrapper = wrapper && !isContainer(wrapper) ? Array.from(wrapper.children).find((child) => child.tagName === "LABEL") : null;
  const section = field.closest("section");
  const heading = section ? section.querySelector(":scope > h3, :scope > h4, :scope > header") : null;
  const text = (node) => String(node?.textContent || "").replace(/\s+/g, " ").trim();
  return text(byFor) || text(inWrapper) || String(field.getAttribute("data-field-verbal-trigger") || "").trim() || text(heading) || id || "Untitled field";
}

/**
 * What Prelim and Sign do about required fields that are still empty. One switch per action, the same in the standalone report editor, the viewer and the API:
 *   "block": the action cannot complete; the dialog lists the empty fields.
 *   "warn":  the dialog lists them and the action can still complete.
 *   "off":   no check.
 * Product, Nov 26: Sign blocks (no "sign anyway"); Prelim warns and can still be issued.
 */
export const REQUIRED_FIELD_POLICY = Object.freeze({ sign: "block", prelim: "warn" });

/**
 * The required fields that are still empty in the letter on screen, each with its label and its element (to jump
 * to it). One entry per label. Typed text such as "Not provided" or "None" is a value; a leftover placeholder is not.
 */
export function emptyRequiredFieldList(root) {
  if (!root?.querySelectorAll) return [];
  const seen = new Set();
  const list = [];
  fieldsOf(root).forEach((field) => {
    if (!isRequired(field) || !isEmptyField(field, () => null)) return;
    const label = labelOf(field, root);
    if (seen.has(label)) return;
    seen.add(label);
    list.push({ label, field });
  });
  return list;
}

/** The labels of required fields that are still empty in the letter on screen. */
export function emptyRequiredFields(root) {
  return emptyRequiredFieldList(root).map((entry) => entry.label);
}

/**
 * The required-field check for `action` ("sign" or "prelim"): its mode, the empty required fields, and whether the
 * action is blocked. `policy` defaults to REQUIRED_FIELD_POLICY.
 */
export function requiredFieldCheck(root, action, policy = REQUIRED_FIELD_POLICY) {
  const configured = policy && policy[action];
  const mode = configured === "block" || configured === "warn" ? configured : "off";
  const missing = mode === "off" ? [] : emptyRequiredFieldList(root);
  return { mode, missing, blocked: mode === "block" && missing.length > 0 };
}

/** The dialog's words for a check with empty required fields, or "" when there are none. */
export function requiredFieldMessage(check, action) {
  const count = check?.missing?.length || 0;
  if (!count) return "";
  const lead = count === 1 ? "This required field is empty." : "These required fields are empty.";
  const doing = action === "sign" ? "signing" : "issuing the preliminary";
  if (check.mode === "block") return `${lead} Fill ${count === 1 ? "it" : "them"} in before ${doing}.`;
  return `${lead} You can still ${action === "sign" ? "sign" : "issue the preliminary"}.`;
}

/** Scrolls to a field of the letter and puts the cursor in it (its control, or the start of its AI box). */
export function jumpToField(field) {
  if (!field) return false;
  const target = field.matches?.("input, select, textarea, [data-generative]")
    ? field
    : field.querySelector?.("[data-generative], input:not([type='hidden']), select, textarea") || field;
  target.scrollIntoView?.({ behavior: "smooth", block: "center" });
  if (target.matches?.("input, select, textarea")) {
    target.focus?.({ preventScroll: true });
    return true;
  }
  const host = target.closest?.("[contenteditable='true']");
  if (host) {
    host.focus?.({ preventScroll: true });
    const doc = target.ownerDocument;
    const selection = doc?.getSelection?.();
    if (selection && doc.createRange) {
      const range = doc.createRange();
      range.selectNodeContents(target);
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
    }
  }
  return true;
}

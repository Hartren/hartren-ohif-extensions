// Keeps viewer keyboard shortcuts from firing while the user types in the Reporting panel.
//
// The viewer binds its shortcuts with Mousetrap on the document (bubble phase). Mousetrap skips a
// key when the event target is an input, select, textarea or contenteditable element. It looks
// through open shadow roots with composedPath(), but a key whose target is a non-editable node
// inside the report document (for example a section title marked contenteditable="false"), or a
// target inside a closed shadow root, is treated as a viewport key, so letters such as "r" or "c"
// run viewport commands and are cancelled instead of being typed.
//
// This guard looks at the whole composed path of the key event. When the key starts in the report
// document (.rr-doc), or in any editable element inside the Reporting panel, it pauses the viewer's
// shortcuts in the window capture phase, before the event reaches the document, and turns them back
// on in the window bubble phase, after the document handlers ran. The event itself is not stopped
// or cancelled, so the editor, React handlers, Enter, Tab and Ctrl/Cmd shortcuts keep working, and
// shortcuts work again as soon as a key is pressed outside editable areas.

export interface HotkeysManagerLike {
  disable?: () => void;
  enable?: () => void;
}

const EDITABLE_SELECTOR =
  'input, textarea, select, [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]';
const REPORT_DOCUMENT_SELECTOR = '.rr-doc';
const PANEL_SELECTOR = '.rpt-content, .ohif-reporting, [data-reporting-panel]';
const KEY_EVENTS = ['keydown', 'keypress', 'keyup'] as const;

function elementsOf(event: Event): Element[] {
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
  const elements = path.filter((node): node is Element => node instanceof Element);
  if (elements.length === 0 && event.target instanceof Element) {
    elements.push(event.target);
  }
  return elements;
}

function isTextControl(element: Element): boolean {
  const tag = element.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag !== 'INPUT') return false;
  const type = (element.getAttribute('type') || 'text').toLowerCase();
  return !['button', 'checkbox', 'radio', 'submit', 'reset', 'range', 'color', 'file', 'image'].includes(type);
}

function isEditable(element: Element): boolean {
  if (isTextControl(element)) return true;
  if (element instanceof HTMLElement && element.isContentEditable) return true;
  return element.matches?.(EDITABLE_SELECTOR) ?? false;
}

function closestAcrossShadows(element: Element, selector: string): Element | null {
  let current: Element | null = element;
  while (current) {
    const found = current.closest?.(selector);
    if (found) return found;
    const root = current.getRootNode?.();
    current = root instanceof ShadowRoot ? root.host : null;
  }
  return null;
}

/** True when the key event starts in the report document or in an editable field of the Reporting panel. */
export function isReportingEditableKey(event: Event): boolean {
  const elements = elementsOf(event);
  for (const element of elements) {
    if (closestAcrossShadows(element, REPORT_DOCUMENT_SELECTOR)) return true;
  }
  for (const element of elements) {
    if (isEditable(element) && closestAcrossShadows(element, PANEL_SELECTOR)) return true;
  }
  // A closed shadow root hides its inner target: the event is retargeted to the host, and the
  // host becomes document.activeElement. Treat keys retargeted to such a host in the panel as typing.
  const target = event.target;
  if (target instanceof Element && target.shadowRoot === null && !target.matches('button, a, input, textarea, select, [role=button]')) {
    const active = target.ownerDocument?.activeElement;
    if (active === target && (closestAcrossShadows(target, PANEL_SELECTOR) || target.tagName.toLowerCase() === 'hartren-reporting')) {
      return true;
    }
  }
  // Editable elements inside a shadow root hosted by the Reporting panel.
  for (const element of elements) {
    if (element instanceof ShadowRoot) continue;
    const root = element.getRootNode?.();
    if (root instanceof ShadowRoot && isEditable(element)) {
      const host = root.host;
      if (closestAcrossShadows(host, PANEL_SELECTOR) || host.tagName.toLowerCase() === 'hartren-reporting') return true;
    }
  }
  return false;
}

/**
 * Installs the guard. Returns a function that removes it and restores shortcuts if the guard paused them.
 */
export function installEditableHotkeyGuard(
  getHotkeysManager: () => HotkeysManagerLike | undefined,
  win: Window = window
): () => void {
  let pausedByGuard = false;

  const pause = (event: Event) => {
    if (pausedByGuard || !isReportingEditableKey(event)) return;
    const manager = getHotkeysManager();
    if (typeof manager?.disable !== 'function') return;
    manager.disable();
    pausedByGuard = true;
  };

  const resume = () => {
    if (!pausedByGuard) return;
    pausedByGuard = false;
    getHotkeysManager()?.enable?.();
  };

  // Capture on window runs before the document bubble handlers (Mousetrap).
  KEY_EVENTS.forEach(type => win.addEventListener(type, pause, true));
  // Bubble on window runs after the document bubble handlers.
  KEY_EVENTS.forEach(type => win.addEventListener(type, resume, false));

  return () => {
    KEY_EVENTS.forEach(type => win.removeEventListener(type, pause, true));
    KEY_EVENTS.forEach(type => win.removeEventListener(type, resume, false));
    resume();
  };
}

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { EditorController } from '../editor/EditorController';
import { placeFloating, type Box, type Placement } from './Popover';

const NON_TEXT = 'input, select, textarea, button, img, [contenteditable="false"]';
const TOOLS = 'select:not(:disabled), button:not(:disabled), input:not(:disabled)';

const elementOf = (node: Node | null | undefined): Element | null =>
  !node ? null : node.nodeType === 1 ? (node as Element) : node.parentElement;

/** A formattable rich-text field: an AI field, or the data-generative part of one. */
const RICH_TEXT_FIELD = '[data-field-type="GENERATIVE"], [data-generative]';

/**
 * The formattable rich-text field holding `node` in the report. Null for anything else: controls,
 * locked titles, field labels, pictures, and the empty space of a section or heading row, which take
 * no formatting.
 */
export function editableFieldOf(root: HTMLElement, node: Node | null | undefined): HTMLElement | null {
  const element = elementOf(node);
  if (!element || !root.contains(element)) return null;
  const blocked = element.closest(NON_TEXT);
  if (blocked && blocked !== root && root.contains(blocked)) return null;
  const field = element.closest<HTMLElement>(RICH_TEXT_FIELD);
  return field && field !== root && root.contains(field) ? field : null;
}

/** The node at the caret. A caret between children points at the child beside it. */
function caretNode(range: Range): Node {
  const node = range.startContainer;
  if (node.nodeType === 1 && node.childNodes.length > 0) {
    return node.childNodes[Math.min(range.startOffset, node.childNodes.length - 1)];
  }
  return node;
}

const toBox = (r: DOMRect | Box): Box => ({ top: r.top, left: r.left, right: r.right, bottom: r.bottom });

/**
 * Where the floating toolbar goes: above the field, below it when there is no room, and around the
 * caret or selection when the field itself fills the visible area.
 */
export function placeToolbar({ field, caret, size, bounds }: { field: Box; caret: Box | null; size: { width: number; height: number }; bounds: Box }): Placement {
  const gap = 4;
  const margin = 4;
  const room = (box: Box) => box.top - gap - size.height >= bounds.top + margin || box.bottom + gap + size.height <= bounds.bottom - margin;
  const anchor = room(field) || !caret ? field : { ...caret, left: field.left, right: field.right };
  return placeFloating({ anchor, size, bounds, prefer: 'above', align: 'start', gap, margin });
}

const TABBABLE = 'a[href], button, input, select, textarea, [tabindex], [contenteditable="true"]';

/** The last element in tab order before the toolbar, skipping the toolbar itself and anything not tabbable. */
function tabbableBefore(bar: HTMLElement | null): HTMLElement | null {
  if (!bar) return null;
  const all = Array.from(document.querySelectorAll<HTMLElement>(TABBABLE)).filter(
    el => !bar.contains(el) && el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[hidden], [inert]')
  );
  const before = all.filter(el => bar.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING);
  return before.length ? before[before.length - 1] : null;
}

const isColorInput = (element: Element | null): element is HTMLInputElement =>
  element instanceof HTMLInputElement && element.type === 'color';

/**
 * The Font or Size select or the colour input that `target` belongs to. With `appearance: base-select`,
 * Chromium moves focus into the open list, so keys pressed there target an `<option>`.
 */
function pickerOf(target: EventTarget | null): HTMLElement | null {
  const element = elementOf(target instanceof Node ? target : null);
  if (!element) return null;
  if (element instanceof HTMLSelectElement || isColorInput(element)) return element;
  return element.closest('select');
}

function pickerIsOpen(element: HTMLElement): boolean {
  try {
    return element.matches(':open');
  } catch {
    return false;
  }
}

/**
 * Shows one formatting toolbar beside the field being edited. The toolbar stays while its own
 * controls and pickers are used.
 */
export function useContextualToolbar({
  enabled,
  controller,
  hostRef,
  barRef,
}: {
  enabled: boolean;
  controller: EditorController | null;
  hostRef: React.RefObject<HTMLElement>;
  barRef: React.RefObject<HTMLElement>;
}) {
  const [field, setField] = useState<HTMLElement | null>(null);
  const [placement, setPlacement] = useState<Placement | null>(null);
  const fieldRef = useRef<HTMLElement | null>(null);
  const dismissed = useRef<HTMLElement | null>(null);
  const picker = useRef<HTMLElement | null>(null);
  // The native colour picker takes the Escape that closes it, so the page sees only that key's keyup.
  const colorPicker = useRef(false);
  const pressing = useRef(false);

  const show = useCallback((next: HTMLElement | null) => {
    fieldRef.current = next;
    setField(next);
    if (!next) {
      picker.current = null;
      colorPicker.current = false;
      setPlacement(null);
    }
  }, []);

  useEffect(() => {
    if (!enabled || !controller) {
      show(null);
      dismissed.current = null;
      return undefined;
    }
    const root = controller.getRoot();
    const doc = root.ownerDocument;
    const inBar = (target: EventTarget | null) => target instanceof Node && !!barRef.current?.contains(target);
    const inRoot = (target: EventTarget | null) => target instanceof Node && root.contains(target);

    const caretField = () => {
      const selection = doc.getSelection?.();
      if (!selection || selection.rangeCount === 0 || !root.contains(selection.anchorNode)) return null;
      return editableFieldOf(root, caretNode(selection.getRangeAt(0)));
    };
    const activate = (next: HTMLElement | null, explicit = false) => {
      if (!next) return;
      if (explicit || next !== dismissed.current) {
        dismissed.current = null;
        show(next);
      }
    };

    const onFocusIn = (event: FocusEvent) => {
      if (inBar(event.target)) return;
      if (!inRoot(event.target)) {
        dismissed.current = null;
        show(null);
        return;
      }
      if (event.target !== root) {
        show(null); // a form control inside the report
        return;
      }
      if (inBar(event.relatedTarget) && fieldRef.current) return;
      const caret = caretField();
      if (caret) {
        activate(caret);
      } else {
        show(null); // focus or the caret is not in a formattable rich-text field
      }
    };
    const onFocusOut = (event: FocusEvent) => {
      if (!inRoot(event.target) && !inBar(event.target)) return;
      if (inRoot(event.target)) controller.keepSelection();
      const next = event.relatedTarget;
      if (inRoot(next) || inBar(next)) return;
      if (next) {
        show(null);
        return;
      }
      // Focus went nowhere: a native picker opening, or a press on the toolbar's own surface.
      if (picker.current || pressing.current) return;
      window.setTimeout(() => {
        const active = doc.activeElement;
        if (!inRoot(active) && !inBar(active) && !picker.current && !pressing.current && doc.hasFocus()) show(null);
      }, 0);
    };
    const onPointerDown = (event: Event) => {
      pressing.current = inBar(event.target);
      if (pressing.current) {
        controller.keepSelection();
        const pressed = pickerOf(event.target) ?? (event.target as Element).closest?.('label')?.querySelector('input') ?? null;
        picker.current = pressed;
        colorPicker.current = isColorInput(pressed);
        return;
      }
      picker.current = null;
      colorPicker.current = false;
      if (!inRoot(event.target)) {
        dismissed.current = null;
        show(null);
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && colorPicker.current && isColorInput(pickerOf(event.target))) {
        colorPicker.current = false;
      }
    };
    const onPointerUp = () => {
      pressing.current = false;
    };
    const onClick = (event: Event) => {
      if (!inRoot(event.target)) return;
      const clicked = editableFieldOf(root, event.target as Node);
      if (!clicked) {
        show(null);
        return;
      }
      activate(clicked, true);
    };
    const onSelection = () => {
      if (doc.activeElement !== root || pressing.current) return;
      const caret = caretField();
      if (caret) {
        activate(caret);
      } else {
        show(null); // the caret moved to a heading, a label or other space that takes no formatting
      }
    };

    doc.addEventListener('focusin', onFocusIn);
    doc.addEventListener('focusout', onFocusOut);
    doc.addEventListener('pointerdown', onPointerDown, true);
    doc.addEventListener('mousedown', onPointerDown, true);
    doc.addEventListener('pointerup', onPointerUp, true);
    doc.addEventListener('mouseup', onPointerUp, true);
    doc.addEventListener('keyup', onKeyUp, true);
    doc.addEventListener('selectionchange', onSelection);
    root.addEventListener('click', onClick);
    return () => {
      doc.removeEventListener('focusin', onFocusIn);
      doc.removeEventListener('focusout', onFocusOut);
      doc.removeEventListener('pointerdown', onPointerDown, true);
      doc.removeEventListener('mousedown', onPointerDown, true);
      doc.removeEventListener('pointerup', onPointerUp, true);
      doc.removeEventListener('mouseup', onPointerUp, true);
      doc.removeEventListener('keyup', onKeyUp, true);
      doc.removeEventListener('selectionchange', onSelection);
      root.removeEventListener('click', onClick);
    };
  }, [enabled, controller, barRef, show]);

  const place = useCallback(() => {
    const host = hostRef.current;
    const bar = barRef.current;
    let current = fieldRef.current;
    if (!host || !bar || !current || !controller) return;
    const root = controller.getRoot();
    const range = controller.getSelectionRange();
    if (!root.contains(current)) {
      // Undo or a redraw replaced the markup: follow the caret, or stay in the report.
      current = (range && editableFieldOf(root, caretNode(range))) || (root.firstElementChild as HTMLElement | null) || root;
      show(current);
    }
    const bounds = toBox(host.getBoundingClientRect());
    const rect = typeof range?.getBoundingClientRect === 'function' ? range.getBoundingClientRect() : null;
    const caret = rect && (rect.height > 0 || rect.width > 0) ? toBox(rect) : null;
    const next = placeToolbar({ field: toBox(current.getBoundingClientRect()), caret, size: { width: bar.offsetWidth, height: bar.offsetHeight }, bounds });
    const local = { ...next, top: Math.round(next.top - bounds.top), left: Math.round(next.left - bounds.left) };
    setPlacement(prev => (prev && prev.top === local.top && prev.left === local.left && prev.side === local.side ? prev : local));
  }, [controller, hostRef, barRef, show]);

  useLayoutEffect(() => {
    if (field) place();
  });

  useEffect(() => {
    if (!field) return undefined;
    const host = hostRef.current;
    host?.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      host?.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [field, hostRef, place]);

  const consume = (event: React.KeyboardEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };

  /** Alt+F10 or Shift+Tab moves from the field into the toolbar; Escape dismisses it. */
  const onFieldKeyDown = (event: React.KeyboardEvent) => {
    if (!field || !controller) return;
    if (event.key === 'Escape') {
      consume(event);
      dismissed.current = field;
      show(null);
      return;
    }
    if ((event.altKey && event.key === 'F10') || (event.key === 'Tab' && event.shiftKey)) {
      const first = barRef.current?.querySelector<HTMLElement>(TOOLS);
      if (first) {
        consume(event);
        controller.keepSelection();
        first.focus();
      }
    }
  };

  const onBarKeyDown = (event: React.KeyboardEvent) => {
    if (!field || !controller) return;
    const target = event.target;
    const pickerControl = pickerOf(target);
    if (event.key === 'Escape') {
      const closesPicker = !!pickerControl && (
        isColorInput(pickerControl)
          ? colorPicker.current
          : pickerIsOpen(pickerControl) || picker.current === pickerControl
      );
      if (closesPicker) {
        // The first Escape closes the picker only.
        picker.current = null;
        colorPicker.current = false;
        event.stopPropagation();
        window.setTimeout(() => controller.focusSelection(), 0);
        return;
      }
      consume(event);
      controller.focusSelection();
      dismissed.current = fieldRef.current;
      show(null);
      return;
    }
    if (pickerControl && (event.key === 'Enter' || event.key === ' ' || (event.altKey && event.key === 'ArrowDown'))) {
      picker.current = pickerControl;
      colorPicker.current = isColorInput(pickerControl);
      return;
    }
    const tools = Array.from(barRef.current?.querySelectorAll<HTMLElement>(TOOLS) ?? []);
    const index = tools.indexOf(target as HTMLElement);
    if (event.key === 'Tab') {
      if (!event.shiftKey && index === tools.length - 1) {
        consume(event);
        controller.focusSelection();
      } else if (event.shiftKey && index === 0) {
        // Leave backwards: go to the control before the toolbar instead of back into the field,
        // which would send Shift+Tab into the toolbar again.
        const previous = tabbableBefore(barRef.current);
        if (previous) {
          consume(event);
          previous.focus();
        }
      }
      return;
    }
    if ((event.key === 'ArrowRight' || event.key === 'ArrowLeft') && index >= 0 && target instanceof HTMLButtonElement) {
      consume(event);
      tools[(index + (event.key === 'ArrowRight' ? 1 : -1) + tools.length) % tools.length].focus();
    }
  };

  /** After a command: keyboard users stay on the button they pressed, everyone else is back in the field. */
  const afterCommand = (control: HTMLElement | null, keepFocus: boolean, picking = false) => {
    if (!fieldRef.current || !controller) return;
    picker.current = picking ? control : null;
    if (!picking || !isColorInput(control)) colorPicker.current = false;
    controller.keepSelection();
    if (keepFocus && control) {
      control.focus();
    } else if (document.activeElement !== controller.getRoot()) {
      controller.focusSelection();
    }
  };

  return { visible: enabled && !!field, field, placement, onFieldKeyDown, onBarKeyDown, afterCommand };
}

/**
 * The one Assistant widget: the logo, the mic and speaker, and the
 * chat window are one unit. This file holds what both hosts share: the copy, what is remembered per
 * browser (localStorage), the clamp, the drag that moves the whole widget, Esc to close, and the
 * "generate or record" nudge after typing in Report data.
 *
 * Kept byte-for-byte the same in the standalone report editor and in the OHIF viewer's Assistant
 * extension (src/ui/AssistantWidget/assistantWidget.ts). Change both.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type React from "react";

// ---- Copy (product voice: Assistant, Reporting) ----------------------------------------------

export const ASSISTANT_NAME = "Assistant";
export const ASSISTANT_OPEN_LABEL = "Open Assistant";
export const ASSISTANT_HIDE_LABEL = "Hide Assistant";
export const ASSISTANT_CLOSE_LABEL = "Close Assistant";
export const ASSISTANT_MOVE_TITLE = "Drag to move the Assistant";
export const ASSISTANT_MOVE_LABEL = "Move Assistant";
export const ASSISTANT_MOVE_KEYS_TITLE = "Move Assistant: drag, or use the arrow keys";
/** Read out with the move handle (its accessible description). */
export const ASSISTANT_MOVE_HINT = "Use arrow keys to move";
const MOVE_WORDS: Record<string, [string, string]> = {
  ArrowLeft: ["left", "left"],
  ArrowRight: ["right", "right"],
  ArrowUp: ["up", "top"],
  ArrowDown: ["down", "bottom"],
};
/** Said politely after each arrow-key move. */
export function moveAnnouncement(key: string, atEdge: boolean): string {
  const [direction, edge] = MOVE_WORDS[key] || ["", ""];
  return atEdge ? `Assistant at the ${edge} edge` : `Assistant moved ${direction}`;
}
export const ASSISTANT_WAITING_LABEL = "The Assistant has a suggestion";
export const MIC_TOOLTIP = "Dictate to the Assistant";

export const WELCOME_GREETING = "Hi, I'm your Assistant. Dictate or type, and I'll help write the report.";
/** Action-first chips shown whenever the chat is empty. Tapping one sends the phrase as a command. */
export const WELCOME_SUGGESTIONS = [
  "3.3 cm nodule in the right upper lobe",
  "Add image to report",
  "Generate report",
] as const;
export const WELCOME_DISMISS_LABEL = "Dismiss suggestions";

export const NUDGE_TEXT = "Want me to generate a report or record a finding?";
export const NUDGE_GENERATE = "Generate report";
export const NUDGE_RECORD = "Record a finding";
export const NUDGE_DISMISS_LABEL = "Dismiss";

// ---- Tuning ------------------------------------------------------------------------------------

/** The "Assistant" text beside the closed logo shows for this many sessions (page loads). */
export const LABEL_SESSIONS = 3;
/** The nudge shows once the user stops typing for this long. */
export const NUDGE_IDLE_MS = 1500;
/** An ignored nudge goes away after this long. */
export const NUDGE_TIMEOUT_MS = 12000;
/** Pointer travel (px) before a press on a handle becomes a drag instead of a tap. */
export const DRAG_THRESHOLD = 4;
/** Arrow keys on the move handle move the widget this far (px); with Shift, KEY_STEP_LARGE. */
export const KEY_STEP = 10;
export const KEY_STEP_LARGE = 50;
/** How many reports the "nudged already" list keeps. */
const NUDGED_LIMIT = 200;

/** Every key this widget stores starts with this. */
export const STORAGE_PREFIX = "hartren.assistant.";

export const STORAGE_KEYS = {
  sessions: "hartren.assistant.sessions",
  welcomed: "hartren.assistant.welcomed",
  nudged: "hartren.assistant.nudgedReports",
} as const;

// ---- Storage -------------------------------------------------------------------------------------

function store(): Storage | null {
  try {
    return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
  } catch {
    return null; // blocked storage
  }
}

function getItem(key: string): string | null {
  try {
    return store()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function setItem(key: string, value: string): void {
  try {
    store()?.setItem(key, value);
  } catch {
    // private mode / quota: the widget still works, it just forgets
  }
}

/** A stored true/false, or null when nothing (or something unreadable) is stored. */
export function readStoredFlag(key: string): boolean | null {
  const raw = getItem(key);
  if (raw === "1" || raw === "true") return true;
  if (raw === "0" || raw === "false") return false;
  return null;
}

export function writeStoredFlag(key: string, value: boolean): void {
  setItem(key, value ? "1" : "0");
}

export type WidgetPosition = { left: number; top: number };
export type WidgetSize = { width: number; height: number };

export function readStoredPosition(key: string): WidgetPosition | null {
  const raw = getItem(key);
  if (!raw) return null;
  try {
    const pos = JSON.parse(raw);
    if (typeof pos?.left === "number" && typeof pos?.top === "number" && Number.isFinite(pos.left) && Number.isFinite(pos.top)) {
      return { left: pos.left, top: pos.top };
    }
  } catch {
    // not JSON
  }
  return null;
}

export function writeStoredPosition(key: string, pos: WidgetPosition): void {
  setItem(key, JSON.stringify({ left: Math.round(pos.left), top: Math.round(pos.top) }));
}

/** Keeps the widget fully inside `bounds` with a margin, top-left first when it does not fit. */
export function clampPosition(pos: WidgetPosition, size: WidgetSize, bounds: WidgetSize, margin = 8): WidgetPosition {
  const maxLeft = Math.max(margin, bounds.width - size.width - margin);
  const maxTop = Math.max(margin, bounds.height - size.height - margin);
  return {
    left: Math.min(Math.max(margin, pos.left), maxLeft),
    top: Math.min(Math.max(margin, pos.top), maxTop),
  };
}

const countedThisLoad = new Map<string, number>();

/** Counts this page load as one session (once, however many times a host mounts) and returns the count. */
export function countSession(key: string = STORAGE_KEYS.sessions): number {
  const cached = countedThisLoad.get(key);
  if (cached !== undefined) return cached;
  const previous = Number.parseInt(getItem(key) || "0", 10);
  const next = (Number.isFinite(previous) && previous > 0 ? previous : 0) + 1;
  setItem(key, String(next));
  countedThisLoad.set(key, next);
  return next;
}

export function showsNameLabel(sessionCount: number): boolean {
  return sessionCount <= LABEL_SESSIONS;
}

const firstVisitThisLoad = new Map<string, boolean>();

/**
 * True on a browser that has never seen the Assistant, for the whole of that first page load (a
 * remount in the same load gets the same answer); false on every later load.
 */
export function isFirstVisit(key: string = STORAGE_KEYS.welcomed): boolean {
  const cached = firstVisitThisLoad.get(key);
  if (cached !== undefined) return cached;
  const first = getItem(key) === null;
  if (first) setItem(key, "1");
  firstVisitThisLoad.set(key, first);
  return first;
}

/** The greeting was used or dismissed: a remount in this load does not show it again. */
export function finishFirstVisit(key: string = STORAGE_KEYS.welcomed): void {
  firstVisitThisLoad.set(key, false);
  setItem(key, "1");
}

function readNudged(): string[] {
  try {
    const list = JSON.parse(getItem(STORAGE_KEYS.nudged) || "[]");
    return Array.isArray(list) ? list.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}

export function wasNudged(reportKey: string): boolean {
  return readNudged().includes(reportKey);
}

export function markNudged(reportKey: string): void {
  const list = readNudged().filter((item) => item !== reportKey);
  list.push(reportKey);
  setItem(STORAGE_KEYS.nudged, JSON.stringify(list.slice(-NUDGED_LIMIT)));
}

/** Test hook: forget what this page load cached. */
export function resetWidgetMemoryForTests(): void {
  countedThisLoad.clear();
  firstVisitThisLoad.clear();
}

// ---- Manual typing --------------------------------------------------------------------------------

const TYPED_INPUT = new Set(["insertText", "insertCompositionText", "insertLineBreak", "insertParagraph"]);

/**
 * An `input` event from the keyboard (or an IME). Paste, drop, autofill and text the app sets itself
 * (generated content, Assistant writes) are not typing: they either fire no input event or a
 * different inputType.
 */
export function isManualTyping(event: Event): boolean {
  const inputType = (event as InputEvent).inputType;
  return typeof inputType === "string" && TYPED_INPUT.has(inputType);
}

// ---- Nudge ----------------------------------------------------------------------------------------

type NudgeOptions = {
  /** CSS selector of the Report data area. Typing anywhere else never nudges. */
  container: string;
  /**
   * The open report as `session|report`. Each report is nudged at most once (remembered per
   * browser). Null: no report open, no nudge. `session|` is a brand-new report whose id is not
   * known yet: typing in it still counts, and the nudge shows once the id is there (sameReport).
   * When it changes to another report, a nudge showing or pending for the last one is dropped at once.
   */
  reportKey: string | null | undefined;
  /**
   * Reads the open report's key now, for hosts where a new report's id can appear with no event or
   * re-render (it is created on the first write). Read when typing and when the pause ends.
   */
  readReportKey?: () => string | null | undefined;
  /** False on a signed or locked report: nothing shows, and anything showing or pending goes. */
  enabled?: boolean;
  idleMs?: number;
  timeoutMs?: number;
};

/**
 * After the user types into Report data by hand and pauses, shows the nudge once for the report.
 * Typing on while it shows, or ignoring it, dismisses it.
 */
/** The key names a report: `session|report` with the report part filled in. */
export function isCompleteReportKey(key: string | null | undefined): key is string {
  return typeof key === "string" && key.length > 0 && !key.endsWith("|");
}

/** Same report: the same key, or a new report (`session|`) that has just got its id. */
export function sameReport(prev: string | null | undefined, next: string | null | undefined): boolean {
  if ((prev || null) === (next || null)) return true;
  return typeof prev === "string" && typeof next === "string" && prev.endsWith("|") && next.startsWith(prev);
}

/** A pause that ended before a new report had its id looks again this often, for this long. */
export const NUDGE_KEY_RETRY_MS = 250;
export const NUDGE_KEY_WAIT_MS = 5000;

export function useAssistantNudge({ container, reportKey, readReportKey, enabled = true, idleMs = NUDGE_IDLE_MS, timeoutMs = NUDGE_TIMEOUT_MS }: NudgeOptions) {
  const [visible, setVisible] = useState(false);
  const visibleRef = useRef(false);
  const currentKey = reportKey || null;
  const keyRef = useRef(currentKey);
  keyRef.current = currentKey;
  const readRef = useRef(readReportKey);
  readRef.current = readReportKey;
  const resolveKey = (): string | null => (readRef.current ? readRef.current() || null : keyRef.current);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const shownFor = useRef<string | null>(null);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimers = () => {
    if (idleTimer.current) clearTimeout(idleTimer.current);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    idleTimer.current = null;
    hideTimer.current = null;
  };

  const dismiss = useCallback(() => {
    clearTimers();
    visibleRef.current = false;
    setVisible(false);
  }, []);

  useEffect(() => {
    if (!enabled || typeof document === "undefined") return undefined;
    const onInput = (event: Event) => {
      const target = event.target as Element | null;
      if (!target || typeof target.closest !== "function" || !target.closest(container)) return;
      if (!isManualTyping(event)) return;
      const key = resolveKey();
      if (visibleRef.current) {
        // Kept typing: they do not want it now.
        if (sameReport(shownFor.current, key)) {
          dismiss();
          return;
        }
        dismiss();
      }
      if (!key || (isCompleteReportKey(key) && wasNudged(key))) return;
      if (idleTimer.current) clearTimeout(idleTimer.current);
      let waited = 0;
      const fire = () => {
        idleTimer.current = null;
        const now = resolveKey();
        if (!enabledRef.current || !sameReport(key, now)) return;
        if (!isCompleteReportKey(now)) {
          // A new report without its id yet: look again for a while, then let it go.
          waited += NUDGE_KEY_RETRY_MS;
          if (waited <= NUDGE_KEY_WAIT_MS) idleTimer.current = setTimeout(fire, NUDGE_KEY_RETRY_MS);
          return;
        }
        if (wasNudged(now)) return;
        markNudged(now);
        shownFor.current = now;
        visibleRef.current = true;
        setVisible(true);
        hideTimer.current = setTimeout(dismiss, timeoutMs);
      };
      idleTimer.current = setTimeout(fire, idleMs);
    };
    document.addEventListener("input", onInput, true);
    return () => {
      document.removeEventListener("input", onInput, true);
      clearTimers();
    };
  }, [enabled, container, idleMs, timeoutMs, dismiss]);

  // Another report opened, or the report was signed or locked: drop anything showing or pending.
  // A layout effect, so it is gone before the switched report paints. A new report getting its id
  // is the same report: what is pending or showing stays.
  const lastSeen = useRef({ key: currentKey, enabled });
  useLayoutEffect(() => {
    const last = lastSeen.current;
    lastSeen.current = { key: currentKey, enabled };
    if (last.enabled === enabled && sameReport(last.key, currentKey)) return;
    dismiss();
    shownFor.current = null;
  }, [currentKey, enabled, dismiss]);

  // Unmount: no timer may fire into a dead widget.
  useEffect(() => () => clearTimers(), []);

  return { visible, dismiss };
}

// ---- Drag -----------------------------------------------------------------------------------------

export type DragStart = { left: number; top: number; size: WidgetSize; bounds: WidgetSize };

type DragOptions = {
  /** The widget's position, size and the area it moves in, in the host's coordinates. */
  getStart: () => DragStart | null;
  onMove: (pos: WidgetPosition) => void;
  /** The drag ended with the widget at `pos` (store it). */
  onEnd: (pos: WidgetPosition) => void;
  /** Presses that start on these (the X, the mode menu, ...) never drag. */
  ignore?: string;
};

type DragState = DragStart & { x: number; y: number; moved: boolean; pointerId: number; el: Element; last: WidgetPosition | null };

/**
 * Handlers for any element that should move the whole widget: the chat header and the icon group.
 * A press that travels past DRAG_THRESHOLD drags (and swallows the click that follows); a tap is a
 * normal click on whatever was pressed (the logo toggles, the mic listens). The pointer is captured
 * only once a drag starts, so a tap's click still reaches its button.
 */
export function useWidgetDrag({ getStart, onMove, onEnd, ignore }: DragOptions) {
  const drag = useRef<DragState | null>(null);
  const swallowClick = useRef(false);
  const [dragging, setDragging] = useState(false);
  const opts = useRef({ getStart, onMove, onEnd, ignore });
  opts.current = { getStart, onMove, onEnd, ignore };

  const finish = (commit: boolean) => {
    const state = drag.current;
    drag.current = null;
    if (!state?.moved) return;
    setDragging(false);
    swallowClick.current = true;
    setTimeout(() => {
      swallowClick.current = false;
    }, 0);
    try {
      (state.el as any).releasePointerCapture?.(state.pointerId);
    } catch {
      // already released
    }
    if (commit && state.last) opts.current.onEnd(state.last);
  };

  const onPointerDown = (event: React.PointerEvent<HTMLElement>) => {
    if (event.button != null && event.button !== 0) return;
    const target = event.target as Element | null;
    const skip = opts.current.ignore;
    if (skip && target?.closest?.(skip)) return;
    const start = opts.current.getStart();
    if (!start) return;
    drag.current = { ...start, x: event.clientX, y: event.clientY, moved: false, pointerId: event.pointerId, el: event.currentTarget, last: null };
  };

  const onPointerMove = (event: React.PointerEvent<HTMLElement>) => {
    const state = drag.current;
    if (!state) return;
    const dx = event.clientX - state.x;
    const dy = event.clientY - state.y;
    if (!state.moved) {
      if (Math.abs(dx) + Math.abs(dy) <= DRAG_THRESHOLD) return;
      state.moved = true;
      setDragging(true);
      try {
        (state.el as any).setPointerCapture?.(state.pointerId);
      } catch {
        // pointer already gone
      }
    }
    const next = clampPosition({ left: state.left + dx, top: state.top + dy }, state.size, state.bounds);
    state.last = next;
    opts.current.onMove(next);
  };

  const onPointerUp = () => finish(true);
  const onPointerCancel = () => finish(true);

  // Keyboard operation of the move handle (WCAG 2.1.1 Keyboard): the arrow keys move the widget,
  // and each move is announced politely. Enter and Space do nothing (the handle is not a button
  // that acts), and they go no further, so nothing behind the handle reacts.
  const [announcement, setAnnouncement] = useState("");
  const announceTurn = useRef(false);
  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key === "Enter" || event.key === " " || event.key === "Spacebar") {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const step = event.shiftKey ? KEY_STEP_LARGE : KEY_STEP;
    const delta: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const move = delta[event.key];
    if (!move || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();
    const start = opts.current.getStart();
    if (!start) return;
    const next = clampPosition({ left: start.left + move[0], top: start.top + move[1] }, start.size, start.bounds);
    const atEdge = next.left !== start.left + move[0] || next.top !== start.top + move[1];
    opts.current.onMove(next);
    opts.current.onEnd(next);
    // A trailing no-break space on every other move, so the same words are read out again.
    announceTurn.current = !announceTurn.current;
    setAnnouncement(moveAnnouncement(event.key, atEdge) + (announceTurn.current ? "" : "\u00a0"));
  };
  // A click (Space or Enter released, or a tap) on the handle must not reach the icon group.
  const onClick = (event: React.MouseEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
  };

  // Capture phase: runs before the pressed button's own onClick.
  const onClickCapture = (event: React.MouseEvent<HTMLElement>) => {
    if (!swallowClick.current) return;
    swallowClick.current = false;
    event.preventDefault();
    event.stopPropagation();
  };

  return {
    dragging,
    handleProps: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onClickCapture },
    /** For the focusable move handle (AssistantMoveHandle). */
    keyProps: { onKeyDown, onClick },
    /** The last arrow-key move, for the handle's polite live region. */
    announcement,
  };
}

// ---- Esc ------------------------------------------------------------------------------------------

/**
 * Esc closes the open widget when focus is in it. Esc elsewhere (a measurement in progress, Report
 * data) is left alone, as is an Esc from inside a dialog ([role=dialog], [aria-modal=true]); an open
 * help popover takes the Esc first, and an Esc another handler already used is ignored.
 */
export function useEscapeToClose(open: boolean, getRoots: () => Array<Element | null | undefined>, onClose: () => void): void {
  const roots = useRef(getRoots);
  roots.current = getRoots;
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open || typeof document === "undefined") return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // An Esc meant for a dialog (help, Properties, a confirm) is the dialog's.
      const target = event.target as Element | null;
      if (target && typeof target.closest === "function" && target.closest('[role="dialog"], [aria-modal="true"]')) return;
      const list = roots.current().filter(Boolean) as Element[];
      if (!list.length) return;
      if (list.some((root) => root.querySelector(".htrn-assistant-help-popover"))) return;
      const active = document.activeElement;
      if (!active || !list.some((root) => root.contains(active))) return;
      close.current();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);
}

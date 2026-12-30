import { PubSubService } from '@ohif/core';
import {
  LEGACY_PERSISTED_PREFIX,
  LetterSnapshot,
  ReportingMode,
  ReportingState,
  ReportingView,
  initialReportingState,
  markRendered,
  resetReport,
  setLetter,
  setMode,
  setStale,
  setUpdating,
  setView,
} from './reportingState';

/**
 * A phone, as the Assistant mode decides it: the mode keeps `html.rpt-compact` in step with its one
 * phone breakpoint, so that query is not repeated here. A mode that does not set the class
 * (so Reporting is used outside the Assistant mode) falls back to a narrow screen.
 */
function isPhone(): boolean {
  if (typeof document !== 'undefined' && document.documentElement?.classList.contains('rpt-compact')) {
    return true;
  }
  return typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 767px)').matches;
}

/** How long the assistant's pointer stays on a section before it clears itself. */
const POINTER_DURATION_MS = 6000;

/**
 * Single source of truth for the Reporting panel: width mode, active view, stale (dirty) state,
 * the letter's status and the assistant's pointer. The layout, the panel and the widget subscribe to it.
 */
export default class ReportingStateService extends PubSubService {
  static EVENTS = {
    STATE_CHANGED: 'event::ReportingStateService:stateChanged',
    POINTER_CHANGED: 'event::ReportingStateService:pointerChanged',
  };

  static REGISTRATION = {
    name: 'reportingStateService',
    create: () => new ReportingStateService(),
  };

  private _state: ReportingState = { ...initialReportingState };
  private _pointer: string | null = null;
  private _pointerTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    super(ReportingStateService.EVENTS);
  }

  getState(): ReportingState {
    return this._state;
  }

  getPointer(): string | null {
    return this._pointer;
  }

  /**
   * Called once it is known whether Reporting is available. The panel opens the same way on every
   * load and every entry path, and nothing is remembered across a reload: on a
   * larger screen it starts docked, fully open beside the image; on a phone, where it would cover
   * the study, it starts as the rail like every other panel.
   */
  setAvailable(available: boolean): void {
    removeLegacyPersisted();
    let next: ReportingState = { ...this._state, available };
    if (available) {
      next = setMode(next, isPhone() ? 'rail' : 'docked');
    }
    this._commit(next);
  }

  open(): void {
    if (this._state.mode === 'rail') {
      this.setMode('docked');
    }
  }

  dock(): void {
    this.setMode('docked');
  }

  expand(): void {
    this.setMode('expanded');
  }

  collapse(): void {
    this.setMode('rail');
  }

  setMode(mode: ReportingMode): void {
    this._commit(setMode(this._state, mode));
  }

  setView(view: ReportingView): void {
    this._commit(setView(this._state, view));
  }

  setStale(isStale: boolean): void {
    this._commit(setStale(this._state, isStale));
  }

  setUpdating(updating: boolean): void {
    this._commit(setUpdating(this._state, updating));
  }

  markRendered(isStale = false): void {
    this._commit(markRendered(this._state, isStale));
  }

  /** The letter's status, time, hand edits and saving, as the data service reports them. */
  setLetter(letter: LetterSnapshot): void {
    this._commit(setLetter(this._state, letter));
  }

  resetReport(): void {
    this._commit(resetReport(this._state));
  }

  setTemplateName(templateName: string): void {
    if (templateName !== this._state.templateName) {
      this._commit({ ...this._state, templateName });
    }
  }

  /** The assistant points at a template section; it clears itself after a few seconds. */
  pointAt(section: string): void {
    this.clearPointer(false);
    this._pointer = section;
    this._pointerTimer = setTimeout(() => this.clearPointer(), POINTER_DURATION_MS);
    this._broadcastEvent(ReportingStateService.EVENTS.POINTER_CHANGED, { section });
  }

  clearPointer(notify = true): void {
    if (this._pointerTimer) {
      clearTimeout(this._pointerTimer);
      this._pointerTimer = null;
    }
    if (this._pointer !== null) {
      this._pointer = null;
      if (notify) {
        this._broadcastEvent(ReportingStateService.EVENTS.POINTER_CHANGED, { section: null });
      }
    }
  }

  private _commit(next: ReportingState): void {
    if (next === this._state) {
      return;
    }
    this._state = next;
    this._broadcastEvent(ReportingStateService.EVENTS.STATE_CHANGED, next);
  }
}

/**
 * Removes the per-study modes older versions kept in sessionStorage, so none is ever applied.
 * TODO: remove this and LEGACY_PERSISTED_PREFIX once no browser can still hold a value from before
 * per-study modes were dropped (sessionStorage ends with the tab, so a few weeks after that shipped).
 */
function removeLegacyPersisted(): void {
  try {
    const storage = window.sessionStorage;
    for (let i = storage.length - 1; i >= 0; i--) {
      const key = storage.key(i);
      if (key?.startsWith(LEGACY_PERSISTED_PREFIX)) {
        storage.removeItem(key);
      }
    }
  } catch {
    // Storage can be unavailable (private mode): then nothing was stored either.
  }
}

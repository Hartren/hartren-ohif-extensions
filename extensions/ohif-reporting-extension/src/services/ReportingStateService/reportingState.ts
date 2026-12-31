/**
 * Pure state model for the Reporting panel. No DOM, no services: the service wraps these functions,
 * which keeps the rules testable on their own.
 */

export type ReportingMode = 'rail' | 'docked' | 'expanded';
export type ReportingView = 'reporting' | 'data';
/** The letter's status on the server. */
export type ReportStatus = 'draft' | 'preliminary' | 'signed';
export type AutosaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'failed';

export interface ReportingState {
  /** Reporting is available (a user token is available). Without it, no Reporting UI. */
  available: boolean;
  mode: ReportingMode;
  view: ReportingView;
  /** Captured data is newer than the rendered report (the asterisk on the Reporting chip). */
  isStale: boolean;
  /** There is a letter (generated or restored), so the action reads "Update" instead of "Generate". */
  hasRendered: boolean;
  /** A Generate / Update report call is running. */
  updating: boolean;
  /** The letter is being issued as preliminary or signed. A draft saving itself does not count. */
  saving: boolean;
  /** The letter saves itself: where that stands ('failed' stays until a save succeeds). */
  autosave: AutosaveStatus;
  /** Save state of the draft's template choice. */
  templateSave?: 'saving' | 'saved' | 'failed';
  /** The letter on screen has changes the server does not have yet. */
  unsaved: boolean;
  /** The letter was changed by hand since it was generated or saved. */
  edited: boolean;
  /** The letter may hold hand-typed text that Generate could replace (see the data service). */
  handEdited: boolean;
  /** Typed in the preview since the last Generate: Generate carries a warning icon. */
  previewEdited: boolean;
  /** The user picked a view for this report; until then the view follows the letter. */
  viewChosen: boolean;
  /** The server's status of the letter. `signed` is final. */
  status: ReportStatus;
  /** UTC time of the last save of the letter (the signing time once signed). */
  letterUpdatedAt: string | null;
  templateName: string;
  /** Opened at least once: only then is the report UI mounted (so its editor starts visible). */
  hasOpened: boolean;
}

export const initialReportingState: ReportingState = {
  available: false,
  mode: 'rail',
  // No report yet: start on Report data (the letter is generated from it).
  view: 'data',
  isStale: false,
  hasRendered: false,
  updating: false,
  saving: false,
  autosave: 'idle',
  unsaved: false,
  edited: false,
  handEdited: false,
  previewEdited: false,
  viewChosen: false,
  status: 'draft',
  letterUpdatedAt: null,
  templateName: '',
  hasOpened: false,
};

/** The letter as the data service reports it. */
export interface LetterSnapshot {
  status: 'Draft' | 'Preliminary' | 'Signed';
  updatedAt: string | null;
  hasLetter: boolean;
  edited: boolean;
  /** Missing in older callers: then it follows `edited`. */
  handEdited?: boolean;
  /** Missing in older callers: false. */
  previewEdited?: boolean;
  saving: boolean;
  /** Missing in older callers: 'idle'. */
  autosave?: AutosaveStatus;
  templateSave?: 'saving' | 'saved' | 'failed';
  unsaved?: boolean;
}

const MODES: ReportingMode[] = ['rail', 'docked', 'expanded'];
const VIEWS: ReportingView[] = ['reporting', 'data'];

export function setMode(state: ReportingState, mode: ReportingMode): ReportingState {
  if (!MODES.includes(mode) || state.mode === mode) {
    return state;
  }
  return { ...state, mode, hasOpened: state.hasOpened || mode !== 'rail' };
}

export function setView(state: ReportingState, view: ReportingView): ReportingState {
  if (!VIEWS.includes(view)) {
    return state;
  }
  if (state.view === view) {
    return state.viewChosen ? state : { ...state, viewChosen: true };
  }
  return { ...state, view, viewChosen: true };
}

export function setStale(state: ReportingState, isStale: boolean): ReportingState {
  return state.isStale === isStale ? state : { ...state, isStale };
}

export function setUpdating(state: ReportingState, updating: boolean): ReportingState {
  return state.updating === updating ? state : { ...state, updating };
}

/** A completed render: Preview shows it, and isStale says whether data changed while it was running. */
export function markRendered(state: ReportingState, isStale = false): ReportingState {
  // Preview shows the new letter, unless the user picked a view: their choice stands.
  return { ...state, hasRendered: true, isStale, updating: false, view: state.viewChosen ? state.view : 'reporting' };
}

/**
 * The view until the user picks one: Report data while there is no letter (a new session, or nothing
 * generated yet), Preview once there is one.
 */
function viewFor(state: ReportingState, hasLetter: boolean): ReportingView {
  return state.viewChosen ? state.view : hasLetter ? 'reporting' : 'data';
}

/**
 * Takes the letter's state from the data service, which is the only place that knows it: the status
 * is the server's, and whether there is a letter follows what is on screen.
 */
export function setLetter(state: ReportingState, letter: LetterSnapshot): ReportingState {
  const status = letter.status.toLowerCase() as ReportStatus;
  const handEdited = letter.handEdited ?? letter.edited;
  const previewEdited = letter.previewEdited ?? false;
  const autosave = letter.autosave ?? 'idle';
  const unsaved = letter.unsaved ?? false;
  const view = viewFor(state, letter.hasLetter);
  if (
    state.status === status &&
    state.letterUpdatedAt === letter.updatedAt &&
    state.hasRendered === letter.hasLetter &&
    state.edited === letter.edited &&
    state.handEdited === handEdited &&
    state.previewEdited === previewEdited &&
    state.saving === letter.saving &&
    state.autosave === autosave &&
    state.templateSave === letter.templateSave &&
    state.unsaved === unsaved &&
    state.view === view
  ) {
    return state;
  }
  return {
    ...state,
    status,
    letterUpdatedAt: letter.updatedAt,
    hasRendered: letter.hasLetter,
    edited: letter.edited,
    handEdited,
    previewEdited,
    saving: letter.saving,
    autosave,
    templateSave: letter.templateSave,
    unsaved,
    view,
  };
}

/** A different session is a different report: nothing rendered, stale, saved or signed carries over. */
export function resetReport(state: ReportingState): ReportingState {
  return {
    ...state,
    isStale: false,
    hasRendered: false,
    updating: false,
    saving: false,
    autosave: 'idle',
    templateSave: undefined,
    unsaved: false,
    edited: false,
    handEdited: false,
    previewEdited: false,
    status: 'draft',
    letterUpdatedAt: null,
    templateName: '',
    view: 'data',
    viewChosen: false,
  };
}

/** Signed: the server refuses every change, so the panel offers none. */
export const isSigned = (state: ReportingState): boolean => state.status === 'signed';

const busy = (state: ReportingState) => state.updating || state.saving;

/**
 * Generate / Update is open to anything that is not signed or already working. There is no Save
 * button: the letter saves itself after Generate and after every change.
 */
export const canGenerate = (state: ReportingState): boolean => !isSigned(state) && !busy(state);

/** Prelim needs a letter, whether or not captured data is newer than it. */
export const canPrelim = (state: ReportingState): boolean =>
  state.hasRendered && !isSigned(state) && !busy(state);

/** Sign needs a letter that is current: not stale, not mid-update, not already signed. */
export const canSign = (state: ReportingState): boolean =>
  state.hasRendered && !state.isStale && !isSigned(state) && !busy(state);

/** What the Sign button (and the Assistant's signReport) says when the report is already signed. */
export const ALREADY_SIGNED_MESSAGE = 'This report is already signed.';

/**
 * Why Sign is not allowed right now, in the words the Sign button shows; null when it is allowed.
 * Shared by the button and the Assistant's signReport command, so both say the same.
 */
export const signBlockedMessage = (state: ReportingState): string | null => {
  if (isSigned(state)) return ALREADY_SIGNED_MESSAGE;
  if (canSign(state)) return null;
  return !state.hasRendered
    ? 'Generate the report before signing.'
    : state.isStale
      ? 'Update the report before signing, so the signature covers what is on screen.'
      : 'The report cannot be signed right now.';
};

/**
 * Where older versions remembered the panel's mode for a study (sessionStorage). Nothing is
 * remembered any more (the panel opens the same way on every load); the prefix is only used to
 * remove what an older version left behind.
 * TODO: remove with removeLegacyPersisted (ReportingStateService.ts).
 */
export const LEGACY_PERSISTED_PREFIX = 'reporting:state:';

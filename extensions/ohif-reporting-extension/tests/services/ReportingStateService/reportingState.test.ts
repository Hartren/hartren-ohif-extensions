import {
  LetterSnapshot,
  canGenerate,
  canPrelim,
  canSign,
  initialReportingState,
  isSigned,
  markRendered,
  resetReport,
  setLetter,
  setMode,
  setStale,
  setUpdating,
  setView,
} from '../../../src/services/ReportingStateService/reportingState';

const base = { ...initialReportingState, available: true };

const letter = (overrides: Partial<LetterSnapshot> = {}): LetterSnapshot => ({
  status: 'Draft',
  updatedAt: null,
  hasLetter: false,
  edited: false,
  saving: false,
  ...overrides,
});

describe('reportingState', () => {
  describe('width mode', () => {
    it('starts collapsed and the report UI is not mounted yet', () => {
      expect(initialReportingState.mode).toBe('rail');
      expect(initialReportingState.hasOpened).toBe(false);
    });

    it('mounts the report UI the first time it leaves the rail, and keeps it mounted', () => {
      const docked = setMode(base, 'docked');
      expect(docked.hasOpened).toBe(true);
      expect(setMode(docked, 'rail').hasOpened).toBe(true);
    });

    it('returns the same object for a no-op or an invalid mode', () => {
      expect(setMode(base, 'rail')).toBe(base);
      expect(setMode(base, 'sideways' as never)).toBe(base);
    });
  });

  describe('view', () => {
    it('starts on Report data: a new session has no report yet', () => {
      expect(initialReportingState.view).toBe('data');
    });

    it('switches between Report data and Preview, and remembers that the user chose', () => {
      const preview = setView(base, 'reporting');
      expect(preview.view).toBe('reporting');
      expect(preview.viewChosen).toBe(true);
      expect(setView(preview, 'reporting')).toBe(preview);
      expect(setView(base, 'nope' as never)).toBe(base);
    });

    it('follows the letter until the user picks a view: Report data without one, Preview with one', () => {
      expect(setLetter(base, letter({ hasLetter: false })).view).toBe('data');
      expect(setLetter(base, letter({ hasLetter: true })).view).toBe('reporting');
      const chose = setView(base, 'data');
      expect(setLetter(chose, letter({ hasLetter: true })).view).toBe('data');
    });

    it('shows Preview after Generate', () => {
      expect(markRendered(base).view).toBe('reporting');
    });

    it('keeps the view the user picked when a letter is generated', () => {
      expect(markRendered(setView(base, 'data')).view).toBe('data');
      expect(markRendered(setView(base, 'reporting')).view).toBe('reporting');
    });

    it('starts a different session on Report data again', () => {
      const reset = resetReport(setView(markRendered(base), 'reporting'));
      expect(reset.view).toBe('data');
      expect(reset.viewChosen).toBe(false);
    });
  });

  describe('hand edits that Generate could replace', () => {
    it('follow the data service, and fall back to the edited flag for an older caller', () => {
      expect(setLetter(base, letter({ hasLetter: true, edited: false, handEdited: true })).handEdited).toBe(true);
      expect(setLetter(base, letter({ hasLetter: true, edited: true })).handEdited).toBe(true);
      expect(setLetter(base, letter({ hasLetter: true })).handEdited).toBe(false);
    });
  });

  describe('stale (dirty) state', () => {
    it('is raised by new data and cleared by a completed render', () => {
      const stale = setStale(base, true);
      expect(stale.isStale).toBe(true);
      const rendered = markRendered(stale);
      expect(rendered.isStale).toBe(false);
      expect(rendered.hasRendered).toBe(true);
    });

    it('does not change the status: a signed report is locked, so there is no new data to revoke it', () => {
      const signed = setLetter(markRendered(base), letter({ status: 'Signed', hasLetter: true }));
      expect(setStale(signed, true).status).toBe('signed');
      expect(setStale(base, true).status).toBe('draft');
    });

    it('returns the same object for a no-op', () => {
      expect(setStale(base, false)).toBe(base);
    });
  });

  describe('the letter, as the data service reports it', () => {
    it('takes the status in lower case, with the time of the last save', () => {
      const state = setLetter(base, letter({ status: 'Preliminary', updatedAt: '2026-10-14T10:00:00Z', hasLetter: true }));
      expect(state.status).toBe('preliminary');
      expect(state.letterUpdatedAt).toBe('2026-10-14T10:00:00Z');
    });

    it('follows whether there is a letter, in both directions', () => {
      const withLetter = setLetter(base, letter({ hasLetter: true }));
      expect(withLetter.hasRendered).toBe(true);
      expect(setLetter(withLetter, letter({ hasLetter: false })).hasRendered).toBe(false);
    });

    it('follows hand edits and saving', () => {
      const state = setLetter(base, letter({ hasLetter: true, edited: true, saving: true }));
      expect(state.edited).toBe(true);
      expect(state.saving).toBe(true);
    });

    it('returns the same object when nothing changed', () => {
      const once = setLetter(base, letter({ status: 'Signed', updatedAt: 'x', hasLetter: true }));
      expect(setLetter(once, letter({ status: 'Signed', updatedAt: 'x', hasLetter: true }))).toBe(once);
    });

    it('knows when it is signed', () => {
      expect(isSigned(base)).toBe(false);
      expect(isSigned(setLetter(base, letter({ status: 'Signed' })))).toBe(true);
      expect(isSigned(setLetter(base, letter({ status: 'Preliminary' })))).toBe(false);
    });
  });

  describe('what the footer offers', () => {
    const rendered = setLetter(base, letter({ hasLetter: true }));
    const signed = setLetter(rendered, letter({ status: 'Signed', hasLetter: true }));

    it('Generate is open until the report is signed or something is running', () => {
      expect(canGenerate(base)).toBe(true);
      expect(canGenerate(setUpdating(base, true))).toBe(false);
      expect(canGenerate(setLetter(base, letter({ saving: true })))).toBe(false);
      expect(canGenerate(signed)).toBe(false);
    });

    it('a draft saving itself does not hold Generate, Prelim or Sign', () => {
      const autosaving = setLetter(rendered, letter({ hasLetter: true, autosave: 'saving', unsaved: true }));
      expect(autosaving.autosave).toBe('saving');
      expect(autosaving.unsaved).toBe(true);
      expect(canGenerate(autosaving)).toBe(true);
      expect(canPrelim(autosaving)).toBe(true);
      expect(canSign(autosaving)).toBe(true);
    });

    it('takes a failed save from the data service, and a new session forgets it', () => {
      const failed = setLetter(rendered, letter({ hasLetter: true, autosave: 'failed', unsaved: true }));
      expect(failed.autosave).toBe('failed');
      expect(resetReport(failed)).toMatchObject({ autosave: 'idle', unsaved: false });
    });

    it('Prelim needs a letter, but not a current one', () => {
      expect(canPrelim(base)).toBe(false); // never generated
      expect(canPrelim(rendered)).toBe(true);
      expect(canPrelim(setStale(rendered, true))).toBe(true); // data is newer: still allowed
      expect(canPrelim(setUpdating(rendered, true))).toBe(false);
      expect(canPrelim(setLetter(rendered, letter({ hasLetter: true, saving: true })))).toBe(false);
      expect(canPrelim(signed)).toBe(false);
    });

    it('Sign needs a letter that is current and unsigned', () => {
      expect(canSign(base)).toBe(false); // never generated
      expect(canSign(rendered)).toBe(true);
      expect(canSign(setStale(rendered, true))).toBe(false); // data is newer
      expect(canSign(setUpdating(rendered, true))).toBe(false); // mid-update
      expect(canSign(setLetter(rendered, letter({ hasLetter: true, saving: true })))).toBe(false); // mid-save
      expect(canSign(signed)).toBe(false); // already signed
    });

    it('Sign stays open after hand edits: they are what the radiologist wants signed', () => {
      expect(canSign(setLetter(rendered, letter({ hasLetter: true, edited: true })))).toBe(true);
    });

    it('a preliminary letter can still be signed', () => {
      expect(canSign(setLetter(rendered, letter({ status: 'Preliminary', hasLetter: true })))).toBe(true);
    });
  });

  describe('new session', () => {
    it('drops everything tied to the previous report but keeps the layout', () => {
      const state = setLetter(markRendered(setMode(base, 'expanded')), letter({ status: 'Signed', updatedAt: 'x', hasLetter: true, edited: true }));
      const reset = resetReport({ ...state, templateName: 'CT Chest' });
      expect(reset.status).toBe('draft');
      expect(reset.letterUpdatedAt).toBeNull();
      expect(reset.hasRendered).toBe(false);
      expect(reset.edited).toBe(false);
      expect(reset.saving).toBe(false);
      expect(reset.templateName).toBe('');
      expect(reset.mode).toBe('expanded');
    });
  });
});

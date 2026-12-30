import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { configure, focusField, mountPanel, panelApi, reportBox, setPanelWidth } from '../__fixtures__/panel';
import { PREVIEW_STALE_HINT } from '../../src/ReportingColumn/ReportingColumn';
import { REPORTING_EVENTS as E } from '../../src/reporting/service/events';
import { DEFAULT_PRESENTATION, resolvePresentationConfig } from '../../src/sdk/presentationConfig';

const column = () => document.querySelector('.rpt-column') as HTMLElement;
const shown = () => Array.from(document.querySelectorAll('.rr-view[data-active="true"]')).map(v => (v.classList.contains('rr-view--data') ? 'data' : 'reporting')).sort();
const btn = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;
const expand = () => fireEvent.click(btn('Expand Reporting to full width'));
const dock = () => fireEvent.click(btn('Dock Reporting beside the image'));
const field = () => reportBox().querySelector('#brain > [data-generative]') as HTMLElement;
const letter = (over: any = {}) => ({ status: 'Draft', updatedAt: '2026-10-14T10:00:00Z', hasLetter: true, edited: false, saving: false, ...over });
const emit = (service: any, event: string, payload: any) => act(() => service.broadcast(event, payload));

afterEach(() => {
  cleanup();
  jest.restoreAllMocks();
  localStorage.clear();
  delete (window as any).config;
});

describe('expanded layout', () => {
  it.each(['data', 'reporting'] as const)('expands from %s into that single view, with tabs', async view => {
    await mountPanel({ view });
    expect(screen.queryByRole('group', { name: 'Layout' })).toBeNull();
    expand();
    expect(shown()).toEqual([view]);
    expect(screen.getByRole('tablist', { name: 'Report view' })).toBeTruthy();
    expect(btn('Single view').getAttribute('aria-pressed')).toBe('true');
    expect(btn('Split view').getAttribute('aria-pressed')).toBe('false');
    expect(btn('Split view').title).toBe('Split view');
    expect(btn('Split view').closest('header')).toBeTruthy();
  });

  it('returns from split to the pane last used, or to the earlier view', async () => {
    const { state } = await mountPanel({ view: 'data' });
    expand();
    fireEvent.click(btn('Split view'));
    expect(shown()).toEqual(['data', 'reporting']);
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(btn(/^Generate options/)).toBeTruthy();
    fireEvent.click(btn('Single view'));
    expect(shown()).toEqual(['data']);
    fireEvent.click(btn('Split view'));
    focusField(field());
    expect(state.getState().view).toBe('reporting');
    fireEvent.mouseDown(btn('Single view'));
    fireEvent.click(btn('Single view'));
    expect(shown()).toEqual(['reporting']);
    expect(document.activeElement).toBe(reportBox());
  });

  it('keeps the choice while expanded, also across reports, and resets after docking', async () => {
    const { state, switchSession } = await mountPanel();
    act(() => state.expand()); // the host panel API path
    fireEvent.click(btn('Split view'));
    act(() => state.resetReport());
    switchSession('s2');
    expect(column().getAttribute('data-layout')).toBe('split');
    dock();
    expect(shown()).toHaveLength(1);
    expand();
    expect(column().getAttribute('data-layout')).toBe('single');
    fireEvent.click(btn('Split view'));
    fireEvent.click(btn('Collapse Reporting'));
    fireEvent.click(btn(/Open Reporting/));
    expect(column().getAttribute('data-mode')).toBe('docked');
    expect(shown()).toHaveLength(1);
  });

  it('keeps unsaved edits and undo history through layout changes', async () => {
    const { state } = await mountPanel();
    const box = reportBox();
    await act(async () => {
      field().textContent = 'Unsaved words';
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expand();
    fireEvent.click(btn('Split view'));
    fireEvent.click(btn('Single view'));
    dock();
    act(() => state.collapse());
    act(() => state.open());
    expect(reportBox()).toBe(box);
    expect(field().textContent).toBe('Unsaved words');
    fireEvent.click(field());
    fireEvent.click(btn('Undo'));
    expect(field().textContent).toBe('');
  });

  it('falls back to one view when too narrow, and honours configuration', async () => {
    configure({ presentation: { expandedLayout: 'split' } });
    setPanelWidth(900);
    await mountPanel();
    expand();
    expect(shown()).toHaveLength(2);
    setPanelWidth(500);
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(shown()).toHaveLength(1);
    expect(screen.queryByRole('group', { name: 'Layout' })).toBeNull();
  });
});

describe('compact header and footer', () => {
  it.each(['Draft', 'Preliminary'])('folds the saved state into the %s chip', async status => {
    const { state } = await mountPanel();
    const group = () => document.querySelector('.rpt-status-group') as HTMLElement;
    act(() => state.setLetter(letter({ status, autosave: 'saving' })));
    expect(group().textContent).toContain('Saving…');
    expect(group().querySelector('[data-chip]')).toBeNull();
    act(() => state.setLetter(letter({ status, autosave: 'saved' })));
    expect(group().getAttribute('data-chip')).toBe('true');
    const saved = group().querySelector('[data-state="saved"]') as HTMLElement;
    expect(saved.title).toMatch(/^Saved .+/);
    expect(saved.textContent).toBe(saved.title);
    act(() => state.setLetter(letter({ status, autosave: 'failed' })));
    expect(group().getAttribute('data-chip')).toBeNull();
    expect(btn('Not saved · Try again')).toBeTruthy();
  });

  it('keeps an ordinary autosave failure in the header only, with its details', async () => {
    const { state, service } = await mountPanel();
    const failure = { title: 'Connection problem', messages: ['The server could not be reached.'] };
    emit(service, E.LETTER_FAILED, { action: 'autosave', failure });
    act(() => state.setLetter(letter({ autosave: 'failed' })));
    expect(screen.queryByTestId('notice-row')).toBeNull();
    const retry = btn('Not saved · Try again');
    expect(document.getElementById(retry.getAttribute('aria-describedby')!)!.textContent).toContain('could not be reached');
    emit(service, E.LETTER_FAILED, { action: 'autosave', failure: { title: 'Too large', messages: ['Remove an image.'] }, final: true });
    expect(screen.getByTestId('notice-row').textContent).toContain('Remove an image.');
  });

  it('shows save conflicts and replaced letters in the notice row on every view', async () => {
    const { service } = await mountPanel({ view: 'data' });
    emit(service, E.LETTER_FAILED, { action: 'sign', failure: { title: 'A newer version exists', messages: ['Choose one.'] }, conflict: true });
    expect(screen.getByTestId('notice-row').textContent).toContain('A newer version exists');
    // A save conflict without Keep mine / Show newer stays until it is resolved.
    expect(within(screen.getByTestId('notice-row')).queryByRole('button', { name: 'Dismiss' })).toBeNull();
    emit(service, E.LETTER_CHANGED, { autosave: 'saved' });
    emit(service, E.LETTER_REPLACED, { signed: true, lost: true });
    expect(screen.getByTestId('notice-row').textContent).toContain('signed somewhere else');
  });

  it('expands and dismisses the host notice', async () => {
    configure({ noticeBanner: 'Synthetic host notice for this viewer.' });
    await mountPanel();
    const trigger = within(screen.getByTestId('reporting-notice-banner')).getByRole('button', { name: /Synthetic host notice/ });
    fireEvent.click(trigger);
    expect(screen.getByRole('dialog', { name: 'Notice' }).textContent).toContain('Synthetic host notice');
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(document.activeElement).toBe(trigger);
    fireEvent.click(btn('Dismiss'));
    expect(screen.queryByTestId('notice-row')).toBeNull();
  });

  it('puts Auto-generate in a menu beside Generate without generating', async () => {
    const { api } = await mountPanel();
    expect(screen.queryByTestId('auto-generate')).toBeNull();
    const splitTrigger = btn('Generate options (Auto-generate on)');
    expect(splitTrigger.querySelector('[data-testid="split-dot"]')).toBeNull();
    fireEvent.click(splitTrigger);
    const box = screen.getByTestId('auto-generate') as HTMLInputElement;
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    expect(btn('Generate options').querySelector('[data-testid="split-dot"]')).toBeNull();
    expect(api.render).not.toHaveBeenCalled();
  });

  it('shows the stale state on Generate and Update, and hides it while generating or signed', async () => {
    const { state } = await mountPanel();
    act(() => state.setStale(true));
    const generate = btn('Generate · new dictation');
    expect(document.getElementById(generate.getAttribute('aria-describedby')!)!.textContent).toBe(PREVIEW_STALE_HINT);
    expect(document.querySelector('[data-cy="preview-stale-hint"]')!.className).toBe('rpt-sr-only');
    act(() => state.setUpdating(true));
    expect(document.querySelector('[data-stale]')).toBeNull();
    act(() => state.setUpdating(false));
    act(() => state.markRendered());
    act(() => state.setStale(true));
    expect(btn('Update · new dictation')).toBeTruthy();
    act(() => state.setLetter(letter({ status: 'Signed' })));
    expect(document.querySelector('[data-cy="preview-stale-hint"]')).toBeNull();
  });

  it('moves the review controls to the view row, and collapses Check report when narrow', async () => {
    setPanelWidth(360);
    const { state } = await mountPanel();
    const row = document.querySelector('.rpt-view-row') as HTMLElement;
    expect(column().getAttribute('data-narrow')).toBe('true');
    const check = within(row).getByRole('button', { name: 'Check report' });
    expect(check.textContent).toBe('');
    expect(check.title).toBe('Check report');
    const toggle = within(row).getByRole('button', { name: 'AI highlights' });
    const before = toggle.getAttribute('aria-pressed');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-pressed')).not.toBe(before);
    act(() => state.setView('data'));
    expect(screen.queryByTestId('check-report-btn')).toBeNull();
  });

  it('respects disabled review controls and the earlier presentations', async () => {
    configure({ enableReportCheck: false, enableAiHighlight: false, presentation: { autoOptions: 'inline', stalePreview: 'hint', saveStatus: 'separate', theme: { accent: '#abcdef' } } });
    const { state } = await mountPanel();
    expect(screen.queryByTestId('rr-review-bar')).toBeNull();
    expect(screen.getByTestId('auto-generate')).toBeTruthy();
    act(() => state.setLetter(letter({ autosave: 'saved' })));
    act(() => state.setStale(true));
    expect(screen.getByText('Saved')).toBeTruthy();
    expect(document.querySelector('.rpt-stale-hint')).toBeTruthy();
    expect(column().style.getPropertyValue('--rpt-gold')).toBe('#abcdef');
  });
});

describe('signed footer', () => {
  it('replaces the editing actions on every view and layout', async () => {
    const { state } = await mountPanel({ api: panelApi({}, { templateId: 'user/brain', letterHtml: '<div><section data-section-name="Findings"><p>Signed text.</p></section></div>', letterStatus: 'Signed', letterUpdatedAt: '2026-10-14T10:00:00Z' }) });
    act(() => state.setLetter(letter({ status: 'Signed' })));
    const check = () => {
      const footer = document.querySelector('.rpt-footer') as HTMLElement;
      expect(screen.getByTestId('signed-footer').textContent).toMatch(/^Signed .+ · read-only$/);
      expect(within(footer).getAllByRole('button').map(b => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Download', 'Start new report']);
      expect(document.querySelector('.rr-locked-banner')).toBeNull();
    };
    check();
    act(() => state.setView('data'));
    check();
    expand();
    check();
    fireEvent.click(btn('Split view'));
    check();
    act(() => state.setLetter(letter({ status: 'Signed', updatedAt: null })));
    expect(screen.getByTestId('signed-footer').textContent).toBe('Signed · read-only');
    act(() => state.setLetter(letter()));
    expect(document.querySelector('.rpt-generate')).toBeTruthy();
  });

  it('uses the custom label and the existing confirmation, and starts one report', async () => {
    configure({}, { labels: { startNewReportLabel: 'Begin again' } });
    const { state, assistant } = await mountPanel();
    let finish: (v: any) => void = () => undefined;
    assistant.createAndStartNewSession.mockImplementation(() => new Promise(resolve => (finish = resolve)));
    act(() => state.setLetter(letter({ status: 'Signed' })));
    fireEvent.click(btn('Begin again'));
    await act(async () => {
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'New report' }));
    });
    const starting = btn('Starting…');
    expect(starting.disabled).toBe(true);
    fireEvent.click(starting);
    expect(assistant.createAndStartNewSession).toHaveBeenCalledTimes(1);
    await act(async () => finish({ sessionId: 's2' }));
  });
});

describe('presentation configuration', () => {
  it('falls back to the defaults for unknown or invalid values', () => {
    expect(resolvePresentationConfig(undefined)).toEqual(DEFAULT_PRESENTATION);
    expect(resolvePresentationConfig({ formattingToolbar: 'nope', reportCheckMaxHeight: 500, theme: { accent: 'url(x);}' } })).toEqual(DEFAULT_PRESENTATION);
  });
});

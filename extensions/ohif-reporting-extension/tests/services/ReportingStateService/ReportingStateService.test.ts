import ReportingStateService from '../../../src/services/ReportingStateService/ReportingStateService';
import { LEGACY_PERSISTED_PREFIX } from '../../../src/services/ReportingStateService/reportingState';

const STUDY = '1.2.3';
const KEY = `${LEGACY_PERSISTED_PREFIX}${STUDY}`;

// The Assistant mode marks a phone with `html.rpt-compact` (its one phone breakpoint).
function onScreen(phone: boolean) {
  document.documentElement.classList.toggle('rpt-compact', phone);
}

function load(phone: boolean, available = true) {
  onScreen(phone);
  const service = new ReportingStateService();
  service.setAvailable(available);
  return service;
}

describe('ReportingStateService: how the panel opens (no remembered state)', () => {
  afterEach(() => {
    window.sessionStorage.clear();
    document.documentElement.classList.remove('rpt-compact');
    delete (window as { matchMedia?: unknown }).matchMedia;
  });

  it('opens fully (docked) on a larger screen', () => {
    const service = load(false);
    expect(service.getState().mode).toBe('docked');
    expect(service.getState().hasOpened).toBe(true);
  });

  it('starts closed (the rail) on a phone, where it would cover the study', () => {
    expect(load(true).getState().mode).toBe('rail');
  });

  it('falls back to a narrow screen when no mode sets html.rpt-compact', () => {
    onScreen(false);
    window.matchMedia = jest.fn().mockImplementation((query: string) => ({ matches: query === '(max-width: 767px)', media: query }));
    const service = new ReportingStateService();
    service.setAvailable(true);
    expect(service.getState().mode).toBe('rail');
  });

  it('ignores a stored rail on reload, and removes it', () => {
    window.sessionStorage.setItem(KEY, JSON.stringify({ mode: 'rail' }));
    window.sessionStorage.setItem(`${LEGACY_PERSISTED_PREFIX}4.5.6`, JSON.stringify({ mode: 'expanded' }));
    window.sessionStorage.setItem('_radt', 'kept');
    expect(load(false).getState().mode).toBe('docked');
    expect(window.sessionStorage.getItem(KEY)).toBeNull();
    expect(window.sessionStorage.getItem(`${LEGACY_PERSISTED_PREFIX}4.5.6`)).toBeNull();
    expect(window.sessionStorage.getItem('_radt')).toBe('kept'); // only the old Reporting keys go
  });

  it('ignores a stored Expanded or docked too: every load opens the same way', () => {
    window.sessionStorage.setItem(KEY, JSON.stringify({ mode: 'expanded' }));
    expect(load(false).getState().mode).toBe('docked');
    window.sessionStorage.setItem(KEY, JSON.stringify({ mode: 'docked' }));
    expect(load(true).getState().mode).toBe('rail');
  });

  it('remembers nothing: collapsing, expanding or docking writes nothing to storage', () => {
    const service = load(false);
    service.collapse();
    service.expand();
    service.dock();
    service.collapse();
    expect(window.sessionStorage.length).toBe(0);
    expect(load(false).getState().mode).toBe('docked'); // the reload after a collapse opens again
  });

  it('stays the rail when Reporting is not available', () => {
    expect(load(false, false).getState().mode).toBe('rail');
  });
});

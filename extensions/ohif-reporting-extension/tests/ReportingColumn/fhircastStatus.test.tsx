/**
 * The FHIRcast status under the Reporting header, drawn by the Reporting UI package's status bar.
 * Synthetic data only.
 */
import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import FhircastStatus from '../../src/ReportingColumn/FhircastStatus';
import { NoticeRow, PanelChromeProvider, usePanelChromeHost } from '../../src/reporting/ui/PanelNotices';
import { startOhifFhircast } from '../../src/sdk/ohifFhircast';

jest.mock('../../src/sdk/ohifFhircast', () => ({
  fhircastApiFor: () => ({}),
  startOhifFhircast: jest.fn(),
}));

function fakeSession(kind: string, hubName = 'Synthetic hub') {
  const listeners = new Set<(s: any) => void>();
  return {
    status: { kind, hubName, tracked: { label: 'SYN-1' } },
    subscribe: (fn: (s: any) => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    stop: jest.fn(async () => undefined),
    retry: jest.fn(async () => undefined),
    dismissClosed: jest.fn(),
  };
}

describe('FhircastStatus', () => {
  it('shows nothing while FHIRcast is off', async () => {
    (startOhifFhircast as jest.Mock).mockResolvedValue(null);
    const { container } = render(<FhircastStatus servicesManager={{}} />);
    await act(async () => undefined);
    expect(container.querySelector('[data-cy="fhircast-status"]')).toBeNull();
  });

  it('shows which hub Reporting follows and the open study, and stops following on unmount', async () => {
    const session = fakeSession('study');
    const stop = jest.fn();
    (startOhifFhircast as jest.Mock).mockResolvedValue({ session, stop });
    const { container, unmount } = render(<FhircastStatus servicesManager={{}} />);
    const indicator = await screen.findByRole('button', { name: 'FHIRcast: following' });
    act(() => indicator.click());
    await waitFor(() => expect(container.querySelector('[data-cy="fhircast-status"]')).not.toBeNull());
    expect(screen.getByRole('status').textContent).toContain('Following Synthetic hub');
    expect(screen.getByRole('status').textContent).toContain('Study SYN-1');
    unmount();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('stops a session that finishes starting after the column unmounted', async () => {
    const stop = jest.fn();
    let resolve: (v: unknown) => void = () => undefined;
    (startOhifFhircast as jest.Mock).mockReturnValue(new Promise(r => (resolve = r)));
    const { unmount } = render(<FhircastStatus servicesManager={{}} />);
    unmount();
    await act(async () => resolve({ session: fakeSession('idle'), stop }));
    expect(stop).toHaveBeenCalledTimes(1);
  });
});

function Host({ layout }: { layout: string }) {
  const { chrome, refs } = usePanelChromeHost({ narrow: false, hidden: false, setSaveFailure: () => undefined });
  return (
    <PanelChromeProvider value={chrome}>
      <div data-layout={layout}>
        <header data-testid="header"><span ref={refs.header} /></header>
        <FhircastStatus servicesManager={manager} />
        <NoticeRow />
      </div>
    </PanelChromeProvider>
  );
}
const manager = {};

describe('FhircastStatus in the panel', () => {
  beforeEach(() => (startOhifFhircast as jest.Mock).mockReset());
  afterEach(() => {
    delete (window as any).config;
  });
  async function mount(kind: string) {
    const session: any = fakeSession(kind);
    let push: (s: any) => void = () => undefined;
    session.subscribe = (fn: any) => ((push = fn), () => undefined);
    (startOhifFhircast as jest.Mock).mockResolvedValue({ session, stop: jest.fn() });
    const view = render(<Host layout="single" />);
    await act(async () => undefined);
    const change = (next: string) => act(() => {
      session.status = { ...session.status, kind: next, what: 'study' };
      push(session.status);
    });
    return { session, view, change };
  }

  it('shows normal status in the header with Stop following, on one connection across layouts', async () => {
    const { session, view, change } = await mount('connecting');
    expect(screen.getByTestId('header').querySelector('[aria-label="FHIRcast: connecting"]')).toBeTruthy();
    change('idle');
    view.rerender(<Host layout="split" />);
    expect(screen.queryByTestId('notice-row')).toBeNull();
    act(() => screen.getByRole('button', { name: 'FHIRcast: following' }).click());
    act(() => screen.getByRole('button', { name: 'Stop following' }).click());
    expect(session.stop).toHaveBeenCalledTimes(1);
    expect(startOhifFhircast).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['reconnecting', 'lost', false],
    ['unavailable', "Can't reach", true],
    ['notAllowed', 'allowed hub list', false],
    ['denied', 'refused the sign-in', true],
  ])('%s goes to the notice row', async (kind, text, retry) => {
    const { session } = await mount(kind);
    const row = screen.getByTestId('notice-row');
    expect(row.getAttribute('data-tone')).toBe('warning');
    expect(row.textContent).toContain(text);
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
    if (retry) {
      act(() => screen.getByRole('button', { name: 'Try again' }).click());
      expect(session.retry).toHaveBeenCalledTimes(1);
    }
  });

  it('shows a closed study as a dismissible notice', async () => {
    const { session, change } = await mount('study');
    change('closed');
    expect(screen.getByTestId('notice-row').getAttribute('data-tone')).toBe('info');
    act(() => screen.getByRole('button', { name: 'Dismiss' }).click());
    expect(session.dismissClosed).toHaveBeenCalledTimes(1);
  });

  it('can keep normal status in the notice row', async () => {
    (window as any).config = { hartren: { reporting: { presentation: { fhircastStatus: 'notice' } } } };
    await mount('study');
    expect(screen.getByTestId('notice-row').textContent).toContain('Following Synthetic hub');
  });
});

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import React, { useRef } from 'react';
import { configure, mountPanel, panelApi, panelService } from '../../__fixtures__/panel';
import { REPORTING_EVENTS as E } from '../../../src/reporting/service/events';
import { NoticeList, NoticeRow, PanelChromeProvider, PanelNotice, usePanelChromeHost, type NoticeSpec } from '../../../src/reporting/ui/PanelNotices';
import ReportCheckControls from '../../../src/reporting/ui/ReportCheckControls';
import ReportContent from '../../../src/reporting/ui/ReportContent';

function Host({ narrow = false, children }: { narrow?: boolean; children: React.ReactNode }) {
  const { chrome, refs } = usePanelChromeHost({ narrow, hidden: false, setSaveFailure: () => undefined });
  return (
    <PanelChromeProvider value={chrome}>
      <NoticeRow />
      <div data-testid="controls" ref={refs.controls} />
      <div data-testid="overlay" ref={refs.overlay} />
      {children}
    </PanelChromeProvider>
  );
}

afterEach(() => {
  cleanup();
  jest.useRealTimers();
  delete (window as any).config;
});

describe('shared notice row', () => {
  const n = (priority: NoticeSpec['priority'], over: Partial<NoticeSpec> = {}): NoticeSpec => ({ id: priority, priority, text: `${priority} notice`, live: 'status', ...over });

  it('renders nothing without notices', () => {
    const { container } = render(<NoticeList notices={[]} />);
    expect(container.innerHTML).toBe('');
  });

  it('shows the highest priority and the rest behind +N, in order', () => {
    render(<Host>{(['info', 'template', 'fhircast', 'order', 'save'] as const).map(p => <PanelNotice key={p} {...n(p)} />)}</Host>);
    const row = screen.getByTestId('notice-row');
    expect(row.querySelector('.rpt-notice')!.textContent).toBe('save notice');
    expect(screen.getByTestId('notice-overflow-live').textContent).toContain('order notice');
    const more = screen.getByRole('button', { name: '4 more notices' });
    expect(more.textContent).toBe('+4');
    fireEvent.click(more);
    const list = screen.getByRole('dialog', { name: 'More notices' });
    expect(Array.from(list.querySelectorAll('.rpt-notice')).map(x => x.textContent)).toEqual(['order notice', 'fhircast notice', 'template notice', 'info notice']);
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('offers dismissal only when allowed, and opens the full text', () => {
    const onDismiss = jest.fn();
    const { rerender } = render(<NoticeList notices={[n('save', { fullText: 'The whole explanation' })]} />);
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'save notice' }));
    expect(screen.getByRole('dialog').textContent).toContain('The whole explanation');
    rerender(<NoticeList notices={[n('info', { onDismiss })]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('announces FHIRcast notices hidden behind +N', () => {
    render(
      <Host>
        <PanelNotice {...n('save')} />
        <PanelNotice id="fhircast" priority="fhircast" live="status" content={<><strong>Hub closed this study.</strong> The report stays open as a draft.</>} />
        <PanelNotice id="fhircast-warning" priority="template" live="status" content="Connection to the hub lost. Reconnecting…" />
      </Host>
    );
    const live = screen.getByTestId('notice-overflow-live').textContent;
    expect(live).toContain('Hub closed this study. The report stays open as a draft.');
    expect(live).toContain('Connection to the hub lost. Reconnecting…');
  });

  it('can stack every notice', () => {
    configure({ presentation: { notices: 'stacked' } });
    render(<NoticeList notices={[n('info'), n('save')]} />);
    expect(document.querySelectorAll('.rpt-notice')).toHaveLength(2);
  });
});

describe('Report Check drawer', () => {
  const item = (id: string) => ({ id, category: 'laterality', severity: 'warning', summary: `Issue ${id}`, quote: '', section: 'Impression' });
  function fake(result: any, error = '') {
    const handlers = new Set<() => void>();
    let state = { result, loading: false, dismissed: false, error };
    const set = (next: any) => act(() => {
      state = { ...state, ...next };
      handlers.forEach(h => h());
    });
    const service: any = {
      subscribe: (event: string, h: () => void) => {
        if (event === E.REPORT_CHECK_CHANGED) handlers.add(h);
        return { unsubscribe: () => handlers.delete(h) };
      },
      getReportCheckState: () => state,
      checkReport: jest.fn(),
      dismissReportCheck: jest.fn(() => set({ dismissed: true, error: '' })),
      isAutoCheckBeforeSign: () => true,
      setAutoCheckBeforeSign: jest.fn(),
    };
    return { service, set };
  }
  function Controls({ service }: { service: any }) {
    const ref = useRef<HTMLDivElement>(null);
    return (
      <>
        <div ref={ref}><section data-section-name="Impression" data-testid="target"><p>x</p></section></div>
        <ReportCheckControls service={service} checkEnabled highlightEnabled highlightsVisible onToggleHighlights={() => undefined} documentRef={ref} />
      </>
    );
  }
  const panel = () => screen.queryByTestId('report-check-panel');
  const check = () => screen.getByTestId('check-report-btn');
  const three = { checkedVersion: 'v1', items: [item('1'), item('2'), item('3')] };

  it('opens in the overlay, collapses to a count, and reopens without checking again', () => {
    const { service, set } = fake(null);
    render(<Host><Controls service={service} /></Host>);
    fireEvent.click(check());
    expect(service.checkReport).toHaveBeenCalledTimes(1);
    set({ result: three });
    expect(screen.getByTestId('overlay').contains(panel())).toBe(true);
    expect(panel()!.style.getPropertyValue('--rpt-check-max')).toBe('35%');
    fireEvent.click(screen.getByRole('button', { name: 'Collapse report check' }));
    expect(panel()).toBeNull();
    expect(check().textContent).toBe('Check report · 3');
    expect(document.activeElement).toBe(check());
    fireEvent.click(check());
    expect(panel()).toBeTruthy();
    expect(service.checkReport).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(within(panel()!).getByRole('group'), { key: 'Escape' });
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(check());
  });

  it.each([false, true])('jumps to a section (narrow: %s)', narrow => {
    const scrolled = jest.fn();
    (Element.prototype as any).scrollIntoView = scrolled;
    const { service } = fake(three);
    render(<Host narrow={narrow}><Controls service={service} /></Host>);
    fireEvent.click(screen.getAllByRole('button', { name: 'Impression' })[0]);
    expect(scrolled).toHaveBeenCalled();
    expect(!!panel()).toBe(!narrow);
    if (narrow) {
      expect(check().getAttribute('aria-label')).toBe('Check report · 3');
      expect(check().querySelector('.rr-check-badge')!.textContent).toBe('3');
    }
    delete (Element.prototype as any).scrollIntoView;
  });

  it('shows empty results and errors, and dismisses both', () => {
    const { service, set } = fake({ checkedVersion: 'v1', items: [] });
    render(<Host><Controls service={service} /></Host>);
    expect(panel()!.textContent).toContain('No possible issues flagged');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss report check' }));
    expect(panel()).toBeNull();
    set({ result: null, dismissed: false, error: 'Could not check.' });
    expect(screen.getByRole('alert').textContent).toBe('Could not check.');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss report check' }));
    expect(panel()).toBeNull();
  });

  it('keeps reopening separate from checking, and offers Try again only after a failed check', () => {
    const { service, set } = fake(null);
    render(<Host><Controls service={service} /></Host>);
    expect(screen.queryByTestId('check-report-again')).toBeNull();
    fireEvent.click(check());
    expect(service.checkReport).toHaveBeenCalledTimes(1);
    set({ result: three });
    // Open results: no rerun action, and no "Check again".
    expect(screen.queryByTestId('check-report-again')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Check again' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse report check' }));
    // Collapsed: the indicator reopens the same results without a new check.
    fireEvent.click(check());
    expect(panel()).toBeTruthy();
    expect(service.checkReport).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('check-report-again')).toBeNull();
    // Dismissed entirely: Check report runs a check again.
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss report check' }));
    fireEvent.click(check());
    expect(service.checkReport).toHaveBeenCalledTimes(2);
  });

  it('shows Try again only when the check failed, and it reruns the check', () => {
    const { service, set } = fake(null);
    render(<Host><Controls service={service} /></Host>);
    set({ error: "Couldn't check the report right now." });
    expect(screen.getByRole('alert').textContent).toBe("Couldn't check the report right now.");
    const retry = screen.getByRole('button', { name: 'Try again' });
    fireEvent.click(retry);
    expect(service.checkReport).toHaveBeenCalledTimes(1);
    expect(service.checkReport).toHaveBeenCalledWith({ background: false });
    set({ loading: true });
    expect((screen.getByRole('button', { name: 'Try again' }) as HTMLButtonElement).disabled).toBe(true);
    set({ loading: false, error: '', result: three });
    expect(panel()).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('drops the count of stale results and opens new ones', () => {
    const { service, set } = fake(three);
    render(<Host><Controls service={service} /></Host>);
    fireEvent.click(screen.getByRole('button', { name: 'Collapse report check' }));
    set({ result: null });
    expect(check().textContent).toBe('Check report');
    set({ result: { ...three } });
    expect(panel()).toBeTruthy();
  });

  it('changes Auto-check from its menu without checking, and supports the other placements', () => {
    const { service } = fake(three);
    configure({ presentation: { reportCheckResults: 'inline' } });
    render(<Host><Controls service={service} /></Host>);
    expect(screen.getByTestId('overlay').contains(panel())).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: /Check report options/ }));
    fireEvent.click(screen.getByTestId('auto-check-before-sign'));
    expect(service.setAutoCheckBeforeSign).toHaveBeenCalledWith(false);
    expect(service.checkReport).not.toHaveBeenCalled();
  });

  it('clears a real result once the report changes', async () => {
    const api = panelApi({ checkReport: jest.fn(async () => ({ checkedVersion: 'v1', items: [item('1')] })) });
    const { service } = await mountPanel({ api });
    await act(async () => {
      fireEvent.click(check());
    });
    fireEvent.click(screen.getByRole('button', { name: 'Collapse report check' }));
    expect(check().textContent).toBe('Check report · 1');
    await act(async () => {
      await service.createItem({ itemType: 'Technique', itemText: 'Axial T1.' });
    });
    expect(check().textContent).toBe('Check report');
  });
});

describe('Report data chrome', () => {
  const sr = (id: string, relation: 'current' | 'prior', priorText = '') => ({
    id, relation, template: relation === 'current' ? 'TID1500' : 'TID2000', measurementCount: 1, findingCount: 0, sectionCount: 1,
    parsed: { documentTitle: `Synthetic ${id}`, measurements: [], findings: [], sections: [], priorText },
  }) as any;
  async function mount(entries: any[], report: any = {}) {
    const service = await panelService(panelApi({}, report));
    const toData = jest.spyOn(service, 'importDicomSrToReportData').mockResolvedValue({ added: [{}] } as any);
    const toPriors = jest.spyOn(service, 'importDicomSrToPriors').mockResolvedValue({ alreadyLoaded: false } as any);
    render(<ReportContent service={service} view="data" detectedDicomSrs={entries} />);
    return { service, toData, toPriors };
  }
  const banner = () => screen.queryByTestId('dicom-sr-detected-banner');
  const load = (name: string) => act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });

  it('keeps the jump bar off unless enabled', async () => {
    await mount([]);
    expect(screen.queryByRole('navigation', { name: 'Report sections' })).toBeNull();
    cleanup();
    configure({ showJumpBar: true });
    await mount([]);
    const nav = screen.getByRole('navigation', { name: 'Report sections' });
    expect(within(nav).getAllByRole('group').map(g => g.getAttribute('aria-label'))).toEqual(['On the report', 'Draft inputs']);
  });

  it('loads entries and removes loaded ones after the configured time', async () => {
    configure({ presentation: { dicomSrLoadedDismissMs: 1000 } });
    const { toData, toPriors } = await mount([sr('a', 'current'), sr('b', 'prior')]);
    expect(screen.getByTitle('DICOM SR · TID 1500 · Synthetic a · 1 measurement')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Load into Report Data' }).textContent).toBe('Load');
    jest.useFakeTimers();
    await load('Load into Report Data');
    await load('Load into Priors');
    expect(toData).toHaveBeenCalledTimes(1);
    expect(toPriors).toHaveBeenCalledTimes(1);
    expect(banner()!.textContent).toContain('Loaded 1 candidate');
    act(() => {
      jest.advanceTimersByTime(1000);
    });
    expect(banner()).toBeNull();
  });

  it('keeps a failed entry with its error so it can be retried', async () => {
    const { toPriors } = await mount([sr('b', 'prior')]);
    toPriors.mockRejectedValueOnce(new Error('Synthetic failure'));
    await load('Load into Priors');
    expect(within(banner()!).getByRole('alert')).toBeTruthy();
    await load('Load into Priors');
    expect(within(banner()!).queryByRole('alert')).toBeNull();
    expect(banner()!.textContent).toContain('Loaded into Priors');
  });

  it('dismisses an already loaded entry without removing its data', async () => {
    const { service } = await mount([sr('b', 'prior', 'Earlier synthetic report.')], { items: [{ itemID: 'P1', itemType: 'PriorReport', itemText: 'Earlier synthetic report.' }] });
    expect(banner()!.textContent).toContain('Already loaded');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss detected DICOM SR' }));
    expect(banner()).toBeNull();
    expect(service.getItems()).toHaveLength(1);
  });
});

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

  it('shows no corner dot on the Check report menu chevron while Auto-check is on', () => {
    const { service } = fake(three);
    render(<Host><Controls service={service} /></Host>);
    const menu = screen.getByRole('button', { name: 'Check report options (Auto-check before Sign on)' });
    expect(menu.querySelector('[data-testid="split-dot"]')).toBeNull();
    expect(menu.querySelector('.rpt-split-dot')).toBeNull();
    fireEvent.click(menu);
    const box = screen.getByTestId('auto-check-before-sign') as HTMLInputElement;
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    expect(service.setAutoCheckBeforeSign).toHaveBeenCalledWith(false);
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

describe('Report Check category breakdown', () => {
  const item = (id: string, category: string, over: Record<string, unknown> = {}) => ({
    id,
    category,
    severity: 'warning',
    summary: `Issue ${id}`,
    quote: '',
    section: '',
    ...over,
  });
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
        <div ref={ref}><section data-section-name="Findings" data-testid="target"><p>x</p></section></div>
        <ReportCheckControls service={service} checkEnabled highlightEnabled highlightsVisible onToggleHighlights={() => undefined} documentRef={ref} />
      </>
    );
  }
  const toggle = () => screen.queryByTestId('report-check-breakdown-toggle');
  const breakdown = () => screen.queryByTestId('report-check-breakdown');
  const row = (category: string) => screen.getByTestId(`report-check-category-${category}`);
  const stateOf = (category: string) => row(category).querySelector('.rr-check-cat-state')!.textContent;
  const openBreakdown = () => fireEvent.click(toggle()!);

  const withCategories = {
    checkedVersion: 'v2',
    items: [
      item('1', 'laterality', { summary: 'Left and right disagree', quote: 'left lobe', section: 'Findings' }),
      item('2', 'laterality', { summary: 'Side not stated' }),
      item('3', 'missing-indication', { summary: 'No indication is stated', section: 'Indication' }),
    ],
    categories: [
      { category: 'laterality', status: 'flagged', count: 2 },
      { category: 'contradiction', status: 'clear', count: 0 },
      { category: 'missed-finding', status: 'clear', count: 0 },
      { category: 'missed-measurement', status: 'not-applicable', count: 0 },
      { category: 'impression-gap', status: 'clear', count: 0 },
      { category: 'missing-comparison', status: 'not-applicable', count: 0 },
      { category: 'missing-indication', status: 'flagged', count: 1 },
      { category: 'unanswered-indication', status: 'not-applicable', count: 0 },
    ],
  };

  it('starts collapsed, expands and collapses, and reports aria-expanded', () => {
    const { service } = fake(withCategories);
    render(<Host><Controls service={service} /></Host>);
    expect(toggle()!.textContent).toBe('Show categories');
    expect(toggle()!.getAttribute('aria-expanded')).toBe('false');
    expect(toggle()!.getAttribute('aria-controls')).toBeNull();
    expect(breakdown()).toBeNull();
    expect(screen.getByTestId('report-check-panel').querySelector('.rr-check-list')).toBeTruthy();

    openBreakdown();
    expect(toggle()!.textContent).toBe('Hide categories');
    expect(toggle()!.getAttribute('aria-expanded')).toBe('true');
    expect(breakdown()).toBeTruthy();
    expect(toggle()!.getAttribute('aria-controls')).toBe(breakdown()!.id);
    expect(breakdown()!.id).toBeTruthy();
    // The flat list is replaced by the grouped breakdown while it is open.
    expect(screen.getByTestId('report-check-panel').querySelector(':scope > .rr-check-body > .rr-check-list')).toBeNull();
    expect(breakdown()!.querySelectorAll(':scope > li')).toHaveLength(8);

    fireEvent.click(toggle()!);
    expect(toggle()!.textContent).toBe('Show categories');
    expect(toggle()!.getAttribute('aria-expanded')).toBe('false');
    expect(breakdown()).toBeNull();
    expect(screen.getByText('Left and right disagree')).toBeTruthy();
  });

  it('renders flagged, clear, and not-applicable categories with their details', () => {
    const { service } = fake(withCategories);
    render(<Host><Controls service={service} /></Host>);
    openBreakdown();

    const laterality = row('laterality');
    expect(laterality.getAttribute('data-status')).toBe('flagged');
    expect(laterality.querySelector('.rr-check-cat-label')!.textContent).toBe('Laterality');
    expect(stateOf('laterality')).toBe('2 flagged');
    expect(laterality.querySelector('.rr-check-status-icon')!.textContent).toBe('!');
    expect(within(laterality).getByText('Left and right disagree')).toBeTruthy();
    expect(within(laterality).getByText('Side not stated')).toBeTruthy();
    expect(within(laterality).getByText('“left lobe”')).toBeTruthy();

    expect(row('contradiction').getAttribute('data-status')).toBe('clear');
    expect(stateOf('contradiction')).toBe('No issues flagged');
    expect(row('contradiction').querySelector('.rr-check-status-icon')!.textContent).toBe('✓');
    expect(row('contradiction').querySelector('.rr-check-cat-items')).toBeNull();

    expect(row('missed-measurement').getAttribute('data-status')).toBe('not-applicable');
    expect(stateOf('missed-measurement')).toBe('Not applicable');
    expect(row('missed-measurement').querySelector('.rr-check-status-icon')!.textContent).toBe('—');
    expect(row('missing-comparison').getAttribute('data-status')).toBe('not-applicable');
  });

  it('jumps to the section of a flagged item from the breakdown', () => {
    const scrolled = jest.fn();
    (Element.prototype as any).scrollIntoView = scrolled;
    const { service } = fake(withCategories);
    render(<Host><Controls service={service} /></Host>);
    openBreakdown();
    fireEvent.click(within(row('laterality')).getByRole('button', { name: 'Findings' }));
    expect(scrolled).toHaveBeenCalled();
    delete (Element.prototype as any).scrollIntoView;
  });

  it('shows the missing-indication and unanswered-indication categories', () => {
    const { service } = fake({
      checkedVersion: 'v2',
      items: [item('u1', 'unanswered-indication', { summary: 'The indication asks about a fracture', section: 'Impression' })],
      categories: [
        { category: 'missing-indication', status: 'clear', count: 0 },
        { category: 'unanswered-indication', status: 'flagged', count: 1 },
      ],
    });
    render(<Host><Controls service={service} /></Host>);
    openBreakdown();
    expect(row('missing-indication').querySelector('.rr-check-cat-label')!.textContent).toBe('Missing indication');
    expect(row('missing-indication').getAttribute('data-status')).toBe('clear');
    const unanswered = row('unanswered-indication');
    expect(unanswered.querySelector('.rr-check-cat-label')!.textContent).toBe('Unanswered indication');
    expect(unanswered.getAttribute('data-status')).toBe('flagged');
    expect(stateOf('unanswered-indication')).toBe('1 flagged');
    expect(within(unanswered).getByText('The indication asks about a fracture')).toBeTruthy();
    expect(within(unanswered).getByRole('button', { name: 'Impression' })).toBeTruthy();
  });

  it('marks missing indication as not applicable when the server says so', () => {
    const { service } = fake({
      checkedVersion: 'v2',
      items: [],
      categories: [
        { category: 'missing-indication', status: 'not-applicable', count: 0 },
        { category: 'unanswered-indication', status: 'not-applicable', count: 0 },
      ],
    });
    render(<Host><Controls service={service} /></Host>);
    openBreakdown();
    expect(row('missing-indication').getAttribute('data-status')).toBe('not-applicable');
    expect(row('unanswered-indication').getAttribute('data-status')).toBe('not-applicable');
  });

  it('falls back to flagged or clear for older results without categories', () => {
    const { service } = fake({ checkedVersion: 'v1', items: [item('1', 'contradiction', { summary: 'Conflicting sizes' })] });
    render(<Host><Controls service={service} /></Host>);
    openBreakdown();
    expect(breakdown()!.querySelectorAll(':scope > li')).toHaveLength(8);
    expect(row('contradiction').getAttribute('data-status')).toBe('flagged');
    expect(stateOf('contradiction')).toBe('1 flagged');
    expect(within(row('contradiction')).getByText('Conflicting sizes')).toBeTruthy();
    for (const category of ['laterality', 'missed-finding', 'missed-measurement', 'impression-gap', 'missing-comparison', 'missing-indication', 'unanswered-indication']) {
      expect(row(category).getAttribute('data-status')).toBe('clear');
      expect(stateOf(category)).toBe('No issues flagged');
    }
  });

  it('lists every category as clear for an empty result', () => {
    const { service } = fake({ checkedVersion: 'v1', items: [] });
    render(<Host><Controls service={service} /></Host>);
    expect(screen.getByTestId('report-check-panel').textContent).toContain('No possible issues flagged');
    openBreakdown();
    const rows = Array.from(breakdown()!.querySelectorAll(':scope > li'));
    expect(rows).toHaveLength(8);
    expect(rows.every(li => li.getAttribute('data-status') === 'clear')).toBe(true);
  });

  it('offers no breakdown when the check failed', () => {
    const { service } = fake(null, 'Could not check.');
    render(<Host><Controls service={service} /></Host>);
    expect(screen.getByTestId('report-check-error').textContent).toBe('Could not check.');
    expect(toggle()).toBeNull();
    expect(breakdown()).toBeNull();
  });

  it('collapses the breakdown again when a new check result arrives', () => {
    const { service, set } = fake(withCategories);
    render(<Host><Controls service={service} /></Host>);
    openBreakdown();
    expect(breakdown()).toBeTruthy();
    set({ result: { ...withCategories, checkedVersion: 'v3' } });
    expect(breakdown()).toBeNull();
    expect(toggle()!.getAttribute('aria-expanded')).toBe('false');
    expect(toggle()!.textContent).toBe('Show categories');
  });
});

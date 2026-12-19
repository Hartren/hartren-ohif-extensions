/**
 * Finding ↔ measurement links in the viewer: where a field's sources are recorded and stripped,
 * what an item write sends, the finding chips and the Sign note. Synthetic data, fictional ids.
 */
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { applyResults, removeSourceItem } from '../../src/reporting/template/applyResults';
import { buildExportHtml } from '../../src/reporting/template/exportHtml';
import { reportClipboardHtml } from '../../src/reporting/copyReport';
import { FindingLinks } from '../../src/reporting/ui/ReportDataView';
import { SuggestedLinksNotice } from '../../src/ReportingColumn/ReportingColumn';
import ReportingDataService from '../../src/reporting/service/ReportingDataService';
import type { ReportItem } from '../../src/reporting/types';
import { canLinkMeasurement, linkMeasurementChanged, reportStudyOf } from '../../src/reporting/findingLinks';

const field = () => {
  const root = document.createElement('div');
  root.innerHTML = '<section><div id="f" data-field-type="GENERATIVE" data-content-type="FINDING"><div data-generative></div></div></section>';
  return root;
};

describe('data-source-items', () => {
  it('is written with the field, unioned on the next write, dropped for a deleted item and never exported', () => {
    const root = field();
    applyResults(root, [{ xpath: '//*[@id="f"]', value: 'Nodule 8 mm.', itemIds: ['F1', 'F2', 'F1', 'bad id!'], contentType: null }]);
    const target = root.querySelector('#f')!;
    expect(target.getAttribute('data-source-items')).toBe('F1 F2');

    applyResults(root, [{ xpath: '//*[@id="f"]', value: 'Nodule 8 mm.', itemIds: null, contentType: null }]);
    expect(target.getAttribute('data-source-items')).toBe('F1 F2'); // no word on sources: kept

    applyResults(root, [{ xpath: '//*[@id="f"]', value: 'Nodule 8 mm.', itemIds: ['F3'], contentType: null }]);
    expect(target.getAttribute('data-source-items')).toBe('F1 F2 F3'); // a later write unions

    removeSourceItem(root, 'F1');
    expect(target.getAttribute('data-source-items')).toBe('F2 F3');

    expect(buildExportHtml(root.innerHTML)).not.toContain('data-source-items');
    expect(reportClipboardHtml(root)).not.toContain('data-source-items');

    removeSourceItem(root, 'F2');
    removeSourceItem(root, 'F3');
    expect(target.hasAttribute('data-source-items')).toBe(false);
  });
});

describe('item writes', () => {
  const finding: ReportItem = {
    itemID: 'F1',
    itemType: 'Finding',
    itemText: 'Nodule 8.2 mm.',
    links: [{ linkId: 'L1', measurementItemId: 'M1', state: 'suggested', snapshot: { label: 'Length', value: '8.2', unit: 'mm' } }],
  };

  async function service() {
    const api: any = {
      getReport: jest.fn(async () => ({ reportID: 'r1', items: [{ ...finding }, { itemID: 'M1', itemType: 'Measurement', itemText: '{"name":"Length","value":"8.2","unit":"mm","sourceUid":"m-1"}' }] })),
      listTemplates: jest.fn(async () => []),
      getUserData: jest.fn(async () => ({})),
      updateItem: jest.fn(async (_s: string, _r: string, item: any) => ({ ...finding, ...item })),
      createItem: jest.fn(async (_s: string, _r: string, item: any) => ({ itemID: 'M2', ...item })),
      deleteItem: jest.fn(async () => undefined),
    };
    const reporting = new ReportingDataService({ api });
    reporting.setSession({ sessionId: 's1', reportId: 'r1' });
    await reporting.initialize();
    return { reporting, api };
  }

  it('never sends the stored links back, sends link changes, and counts open suggestions', async () => {
    const { reporting, api } = await service();
    expect(reporting.getSuggestedLinkCount()).toBe(1);

    await reporting.updateItem('F1', { itemText: 'Nodule 9 mm.' });
    expect(api.updateItem.mock.calls[0][2]).not.toHaveProperty('links');

    await reporting.changeFindingLinks('F1', [{ linkId: 'L1', state: 'linked' }]);
    expect(api.updateItem.mock.calls[1][2].links).toEqual([{ linkId: 'L1', state: 'linked' }]);
  });

  it('jumps to a linked measurement through the viewer, by its viewer id', async () => {
    const { reporting } = await service();
    expect(reporting.jumpToMeasurement('M1')).toBe(false); // no viewer yet
    const navigate = jest.fn(() => true);
    reporting.setMeasurementNavigator(navigate);
    expect(reporting.jumpToMeasurement('M1')).toBe(true);
    expect(navigate).toHaveBeenCalledWith('m-1');
  });

  it('cancels a pending link refresh on setSession and on teardown', async () => {
    const { reporting } = await service();
    jest.useFakeTimers();
    const reloads = jest.spyOn(reporting, 'reloadItems');
    await reporting.createItem({ itemType: 'Measurement', itemText: '{"name":"Length","value":"9","unit":"mm"}' });
    expect(reloads).not.toHaveBeenCalled();
    reporting.setSession({ sessionId: 's2', reportId: 'r2' });
    jest.advanceTimersByTime(ReportingDataService.LINK_REFRESH_MS);
    expect(reloads).not.toHaveBeenCalled();

    const again = await service();
    const reloads2 = jest.spyOn(again.reporting, 'reloadItems');
    await again.reporting.createItem({ itemType: 'Measurement', itemText: '{"name":"Length","value":"9","unit":"mm"}' });
    again.reporting.destroy();
    jest.advanceTimersByTime(ReportingDataService.LINK_REFRESH_MS);
    expect(reloads2).not.toHaveBeenCalled();
    jest.useRealTimers();
  });
});

describe('finding chips', () => {
  const props = (item: ReportItem, items: ReportItem[] = []) => {
    const service: any = {
      getItems: () => [item, ...items],
      changeFindingLinks: jest.fn(async () => item),
      jumpToMeasurement: jest.fn(() => true),
      getReportStudy: () => '1.2.3',
    };
    return { item, service, locked: false, onError: jest.fn(), requestRemove: jest.fn() };
  };

  it('offers Accept and Reject for a suggestion, and shows edited and removed links', async () => {
    const measurements: ReportItem[] = [
      { itemID: 'M2', itemType: 'Measurement', itemText: '{"name":"Length","value":"30","unit":"mm","studyUid":"1.2.3"}' },
      { itemID: 'M3', itemType: 'Measurement', itemText: '{"name":"Width","value":"12","unit":"mm","studyUid":"1.2.3"}' },
      { itemID: 'M4', itemType: 'Measurement', itemText: '{"name":"Area","value":"5","unit":"mm","studyUid":"1.2.3"}' },
      { itemID: 'M5', itemType: 'Measurement', itemText: '{"name":"Prior","value":"4","unit":"mm","studyUid":"9.9.9"}' },
      { itemID: 'M6', itemType: 'Measurement', itemText: '{"name":"Unknown","value":"4","unit":"mm"}' },
    ];
    const p = props(
      {
        itemID: 'F1',
        itemType: 'Finding',
        itemText: 'x',
        links: [
          { linkId: 'L1', measurementItemId: 'M1', state: 'suggested', snapshot: { label: 'RUL nodule', value: '8.2', unit: 'mm', location: 'series 3, image 142' } },
          { linkId: 'L2', measurementItemId: 'M2', state: 'linked', edited: true, measurementRemoved: true, measurementChanged: true, snapshot: { label: 'Length', value: '30', unit: 'mm' } },
          { linkId: 'L3', measurementItemId: 'M3', state: 'rejected' },
        ],
      },
      measurements
    );
    render(<FindingLinks {...(p as any)} />);

    expect(screen.getByText(/Suggested: RUL nodule 8.2 mm · series 3, image 142/)).toBeTruthy();
    expect(screen.getByText('(edited, measurement changed, measurement removed)')).toBeTruthy();
    expect(screen.getByLabelText('Show Length 30 mm in the viewer')).toBeTruthy();
    expect(screen.queryByText(/🔗/)).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByLabelText('Accept link to RUL nodule 8.2 mm · series 3, image 142'));
    });
    expect(p.service.changeFindingLinks).toHaveBeenCalledWith('F1', [{ linkId: 'L1', state: 'linked' }]);
    expect(screen.queryByText(/M3/)).toBeNull(); // rejected chip hidden
    // A finding that already has links can still pick another, including one that was rejected.
    const pick = screen.getByLabelText('Link a measurement') as HTMLSelectElement;
    expect([...pick.options].map(o => o.value)).toEqual(['', 'M3', 'M4']);
    await act(async () => {
      fireEvent.change(pick, { target: { value: 'M3' } });
    });
    expect(p.service.changeFindingLinks).toHaveBeenCalledWith('F1', [{ measurementItemId: 'M3' }]);
  });

  it('shows the live measurement on a suggested and on a confirmed link, not the amount saved when it was linked', () => {
    const live = (value: string): ReportItem => ({
      itemID: 'M1',
      itemType: 'Measurement',
      itemText: JSON.stringify({ name: 'Length', value, unit: 'mm', location: 'series 3, image 38', studyUid: '1.2.3' }),
    });
    const snapshot = { label: 'Length', value: '33.1', unit: 'mm', location: 'series 3, image 38' };
    const finding = (state: 'suggested' | 'linked'): ReportItem => ({
      itemID: 'F1',
      itemType: 'Finding',
      itemText: 'a nodule in the right upper lobe',
      links: [{ linkId: 'L1', measurementItemId: 'M1', state, snapshot }],
    });

    // Suggested: the measurement is edited in the viewer after the chip appeared.
    const suggested = props(finding('suggested'), [live('33.1')]);
    const { rerender } = render(<FindingLinks {...(suggested as any)} />);
    expect(screen.getByText(/Suggested: Length 33\.1 mm · series 3, image 38/)).toBeTruthy();
    const edited = props(finding('suggested'), [live('41.5')]);
    rerender(<FindingLinks {...(edited as any)} />);
    expect(screen.getByText(/Suggested: Length 41\.5 mm · series 3, image 38/)).toBeTruthy();
    expect(screen.queryByText(/33\.1/)).toBeNull();
    expect(screen.getByLabelText('Accept link to Length 41.5 mm · series 3, image 38')).toBeTruthy();

    // Confirmed: the same edit shows on the linked label, and the finding's own text is not touched.
    const linked = props(finding('linked'), [live('41.5')]);
    const second = render(<FindingLinks {...(linked as any)} />);
    expect(second.getAllByLabelText('Show Length 41.5 mm · series 3, image 38 in the viewer').length).toBe(1);
    expect(linked.item.itemText).toBe('a nodule in the right upper lobe');
    expect(linked.service.changeFindingLinks).not.toHaveBeenCalled();
  });

  it('shows no unit when the live measurement has a value but no unit, even if the snapshot had one', () => {
    const p = props(
      {
        itemID: 'F1',
        itemType: 'Finding',
        itemText: 'x',
        links: [{ linkId: 'L1', measurementItemId: 'M1', state: 'suggested', snapshot: { label: 'Length', value: '33.1', unit: 'mm', location: 'series 3, image 38' } }],
      },
      [{ itemID: 'M1', itemType: 'Measurement', itemText: '{"name":"Length","value":"41.5","unit":"","location":"series 3, image 38","studyUid":"1.2.3"}' }]
    );
    render(<FindingLinks {...(p as any)} />);
    expect(screen.getByText(/Suggested: Length 41\.5 · series 3, image 38/)).toBeTruthy();
    expect(screen.queryByText(/\bmm\b/)).toBeNull();
  });

  it('shows no saved amount when the live measurement value was cleared, so a cleared value never sits next to the old saved amount', () => {
    const snapshot = { label: 'Length', value: '33.1', unit: 'mm', location: 'series 3, image 38' };
    const cleared: ReportItem = { itemID: 'M1', itemType: 'Measurement', itemText: '{"name":"Length","value":"","unit":"","location":"series 3, image 38","studyUid":"1.2.3"}' };
    const finding = (state: 'suggested' | 'linked'): ReportItem => ({
      itemID: 'F1',
      itemType: 'Finding',
      itemText: 'x',
      links: [{ linkId: 'L1', measurementItemId: 'M1', state, snapshot }],
    });
    const { container } = render(<FindingLinks {...(props(finding('suggested'), [cleared]) as any)} />);
    expect(screen.getByText(/Suggested: Length · series 3, image 38/)).toBeTruthy();
    expect(container.textContent).not.toMatch(/33\.1/);
    const linked = render(<FindingLinks {...(props(finding('linked'), [cleared]) as any)} />);
    expect(linked.getAllByLabelText('Show Length · series 3, image 38 in the viewer').length).toBe(1);
    expect(linked.container.textContent).not.toMatch(/33\.1/);
  });

  it('falls back to the saved snapshot when the linked measurement is no longer in the report', () => {
    const p = props({
      itemID: 'F1',
      itemType: 'Finding',
      itemText: 'x',
      links: [{ linkId: 'L1', measurementItemId: 'M9', state: 'linked', measurementRemoved: true, snapshot: { label: 'Length', value: '33.1', unit: 'mm', location: 'series 3, image 38' } }],
    });
    render(<FindingLinks {...(p as any)} />);
    expect(screen.getByLabelText('Show Length 33.1 mm · series 3, image 38 in the viewer')).toBeTruthy();
  });

  it('lets an unlinked finding be linked by hand, and Sign says suggestions stay suggestions', async () => {
    const p = props({ itemID: 'F1', itemType: 'Finding', itemText: 'x' }, [
      { itemID: 'M1', itemType: 'Measurement', itemText: '{"name":"Length","value":"8.2","unit":"mm","location":"series 3, image 142","studyUid":"1.2.3"}' },
    ]);
    render(<FindingLinks {...(p as any)} />);
    expect(screen.getByText('Unlinked')).toBeTruthy();
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Link a measurement'), { target: { value: 'M1' } });
    });
    expect(p.service.changeFindingLinks).toHaveBeenCalledWith('F1', [{ measurementItemId: 'M1' }]);

    const { container } = render(<SuggestedLinksNotice count={2} />);
    expect(container.textContent).toContain('2 suggested measurement links are not confirmed');
    expect(render(<SuggestedLinksNotice count={0} />).container.textContent).toBe('');
  });
});

describe('manual link rules and amount comparison', () => {
  const row = (text: string): ReportItem => ({ itemID: 'M1', itemType: 'Measurement', itemText: text });

  it('hides measurements the server would refuse, and treats a missing snapshot as unknown', () => {
    expect(reportStudyOf('not-a-uid')).toBeNull();
    expect(reportStudyOf('1.2.840.113619.2.1')).toBe('1.2.840.113619.2.1');
    const same = row('{"name":"Length","value":"8.20","unit":"mm","studyUid":"1.2.3"}');
    expect(canLinkMeasurement(same, '1.2.3')).toBe(true);
    expect(canLinkMeasurement(row('{"name":"Prior","value":"8","unit":"mm","studyUid":"9.9.9"}'), '1.2.3')).toBe(false);
    expect(canLinkMeasurement(row('{"name":"Unknown","value":"8","unit":"mm"}'), '1.2.3')).toBe(false);
    expect(canLinkMeasurement(same, null)).toBe(false);

    expect(linkMeasurementChanged({ linkId: 'L1', measurementItemId: 'M1', state: 'linked' }, [same])).toBe(false);
    expect(linkMeasurementChanged({ linkId: 'L1', measurementItemId: 'M1', state: 'linked', snapshot: { value: '8.2', unit: 'mm' } }, [same])).toBe(false);
    expect(linkMeasurementChanged({ linkId: 'L1', measurementItemId: 'M1', state: 'linked', snapshot: { value: '0.82', unit: 'cm' } }, [same])).toBe(false);
    expect(linkMeasurementChanged({ linkId: 'L1', measurementItemId: 'M1', state: 'linked', snapshot: { value: '9', unit: 'mm' } }, [same])).toBe(true);
    expect(linkMeasurementChanged({ linkId: 'L1', measurementItemId: 'M1', state: 'linked', snapshot: { value: '8.2', unit: 'mm' }, measurementChanged: true }, [same])).toBe(true);
    expect(linkMeasurementChanged({ linkId: 'L1', measurementItemId: 'M1', state: 'linked', snapshot: { value: '9', unit: 'mm' }, measurementChanged: false }, [same])).toBe(false);
  });
});

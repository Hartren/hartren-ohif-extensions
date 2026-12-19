/**
 * FHIRcast content sharing in the viewer's Reporting column: hub measurements go into Report data through the
 * ReportingDataService, a signed report is left alone, and a hub selection highlights the row and shows the image.
 * Synthetic UIDs and ids only.
 */
import { startOhifContentSharing, createReportRowHighlighter, highlightReportRows, clearReportRowHighlights, contentItemsFor, openReportFor, HIGHLIGHT_MS } from '../../src/sdk/ohifContentSharing';
import type { ContentSharingHost } from '../../src/sdk/ohifContentSharing';
import { isHubMeasurement } from '../../src/reporting/itemGroups';
import type { ReportItem } from '../../src/reporting/types';

const STUDY = '2.25.701';
const SERIES = '2.25.701.1';

type Listener = (event: any) => void;

function fakeSession() {
  const listeners = new Set<Listener>();
  return {
    anchor: { reportId: 'hub-r1', versionId: null, study: { studyInstanceUid: STUDY } } as any,
    onContent(listener: Listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    readContent: jest.fn(async () => null),
    emit(event: any) {
      for (const l of [...listeners]) l(event);
    },
    listenerCount: () => listeners.size,
  };
}

function fakeHost(locked = false) {
  let items: ReportItem[] = [];
  let next = 1;
  const host: ContentSharingHost & { items: () => ReportItem[]; locked: boolean } = {
    locked,
    items: () => items,
    getReportId: () => 'r-1',
    isLocked: () => host.locked,
    getItems: () => items,
    createItem: jest.fn(async input => {
      const item = { itemID: 'i-' + next++, ...input } as ReportItem;
      items = [...items, item];
      return item;
    }),
    updateItem: jest.fn(async (id, changes) => {
      items = items.map(item => (item.itemID === id ? { ...item, ...changes } : item));
      return items.find(item => item.itemID === id)!;
    }),
    deleteItem: jest.fn(async id => {
      items = items.filter(item => item.itemID !== id);
    }),
  };
  return host;
}

function updateEvent(entries: unknown[]) {
  return {
    kind: 'update',
    reportId: 'hub-r1',
    inOrder: true,
    event: {
      id: 'e1',
      timestamp: '',
      topic: 't',
      name: 'DiagnosticReport-update',
      context: [{ key: 'updates', resource: { resourceType: 'Bundle', type: 'transaction', entry: entries } }],
    },
  };
}

const lengthEntries = (value: number) => [
  { request: { method: 'PUT' }, resource: { resourceType: 'ImagingSelection', id: 'sel-1', studyUid: STUDY, seriesUid: SERIES, instance: [{ uid: SERIES + '.3' }] } },
  {
    request: { method: 'PUT' },
    resource: { resourceType: 'Observation', id: 'obs-1', code: { text: 'Length' }, valueQuantity: { value, unit: 'mm' }, derivedFrom: [{ reference: 'ImagingSelection/sel-1' }] },
  },
];

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

function adapter() {
  return {
    focusMeasurement: jest.fn(() => true),
    showImage: jest.fn(),
    getLaunchContext: () => ({ study: { studyInstanceUid: STUDY } }) as any,
  };
}

describe('ohifContentSharing', () => {
  it('adds a hub measurement to Report data as a From PACS item, then updates and removes it', async () => {
    const session = fakeSession();
    const host = fakeHost();
    const stop = startOhifContentSharing({ session, host, adapter: adapter(), highlight: jest.fn() });

    session.emit(updateEvent(lengthEntries(12.5)));
    await flush();
    expect(host.createItem).toHaveBeenCalledTimes(1);
    const [created] = host.items();
    expect(created.itemType).toBe('Measurement');
    expect(created.source).toBe('Dicom');
    expect(JSON.parse(created.itemText)).toMatchObject({ name: 'Length', value: '12.5', unit: 'mm', syncOrigin: 'hub', hubRef: 'Observation/obs-1' });
    expect(isHubMeasurement(created)).toBe(true);

    session.emit(updateEvent(lengthEntries(13)));
    await flush();
    expect(host.updateItem).toHaveBeenCalledTimes(1);
    expect(JSON.parse(host.items()[0].itemText).value).toBe('13');

    session.emit(updateEvent([{ request: { method: 'DELETE', url: 'Observation/obs-1' } }]));
    await flush();
    expect(host.deleteItem).toHaveBeenCalledWith(created.itemID);
    expect(host.items()).toEqual([]);

    stop();
    expect(session.listenerCount()).toBe(0);
  });

  it('never writes to a signed report', async () => {
    const session = fakeSession();
    const host = fakeHost(true);
    startOhifContentSharing({ session, host, adapter: adapter(), highlight: jest.fn() });
    session.emit(updateEvent(lengthEntries(12.5)));
    await flush();
    expect(host.createItem).not.toHaveBeenCalled();
  });

  it('a hub selection highlights the row and shows its image in the viewer', async () => {
    const session = fakeSession();
    const host = fakeHost();
    const highlight = jest.fn();
    const viewer = adapter();
    startOhifContentSharing({ session, host, adapter: viewer, highlight });
    session.emit(updateEvent(lengthEntries(12.5)));
    await flush();
    session.emit({ kind: 'select', reportId: 'hub-r1', refs: ['Observation/obs-1'] });
    await flush();
    expect(highlight).toHaveBeenCalledWith([host.items()[0].itemID]);
    expect(viewer.showImage).toHaveBeenCalledWith(expect.objectContaining({ studyInstanceUid: STUDY, seriesInstanceUid: SERIES, sopInstanceUid: SERIES + '.3' }));
  });

  it('writes only to the report the column has open', async () => {
    const host = fakeHost();
    const items = contentItemsFor(host);
    await expect(items.create('other-report', { itemType: 'Measurement', itemText: '{}', imageId: '', toolName: 'FHIRcast' })).rejects.toThrow();
    expect(await items.list('other-report')).toEqual([]);
    expect(host.createItem).not.toHaveBeenCalled();
  });

  it('the open report carries the viewer study and the signed state', () => {
    const host = fakeHost(true);
    expect(openReportFor(host, adapter())).toEqual({ reportId: 'r-1', signed: true, study: { studyInstanceUid: STUDY } });
    expect(openReportFor({ ...host, getReportId: () => null }, adapter())).toBeNull();
  });

  it('highlightReportRows scrolls to and marks the rows for a few seconds', () => {
    jest.useFakeTimers();
    document.body.innerHTML = '<ul><li data-item-id="a"></li><li data-item-id="b"></li></ul>';
    const a = document.querySelector<HTMLElement>('[data-item-id="a"]')!;
    a.scrollIntoView = jest.fn();
    highlightReportRows(['a', 'missing']);
    expect(a.scrollIntoView).toHaveBeenCalled();
    expect(a.classList.contains('rr-item--selected')).toBe(true);
    jest.advanceTimersByTime(HIGHLIGHT_MS);
    expect(a.classList.contains('rr-item--selected')).toBe(false);
    jest.useRealTimers();
  });

  it('clearReportRowHighlights clears the pending timers and unmarks the rows', () => {
    jest.useFakeTimers();
    document.body.innerHTML = '<ul><li data-item-id="a"></li></ul>';
    const a = document.querySelector<HTMLElement>('[data-item-id="a"]')!;
    a.scrollIntoView = jest.fn();
    highlightReportRows(['a']);
    expect(jest.getTimerCount()).toBe(1);
    clearReportRowHighlights();
    expect(jest.getTimerCount()).toBe(0);
    expect(a.classList.contains('rr-item--selected')).toBe(false);
    jest.useRealTimers();
  });

  it('stopping content sharing clears only its own highlight timers', () => {
    jest.useFakeTimers();
    document.body.innerHTML = '<ul><li data-item-id="x"></li><li data-item-id="other"></li></ul>';
    const other = document.querySelector<HTMLElement>('[data-item-id="other"]')!;
    other.scrollIntoView = jest.fn();
    const stop = startOhifContentSharing({ session: fakeSession(), host: fakeHost(), adapter: adapter() });
    // Another caller highlights a row via the default helper; stopping this session must leave it alone.
    highlightReportRows(['other']);
    expect(jest.getTimerCount()).toBe(1);
    stop();
    expect(jest.getTimerCount()).toBe(1);
    expect(other.classList.contains('rr-item--selected')).toBe(true);
    clearReportRowHighlights();
    expect(jest.getTimerCount()).toBe(0);
    expect(other.classList.contains('rr-item--selected')).toBe(false);
    jest.useRealTimers();
  });

  it('isHubMeasurement is false for viewer and typed measurements', () => {
    expect(isHubMeasurement({ itemType: 'Measurement', itemText: JSON.stringify({ name: 'L', value: '1', unit: 'mm', sourceUid: 'm-1' }) })).toBe(false);
    expect(isHubMeasurement({ itemType: 'Measurement', itemText: 'not json' })).toBe(false);
    expect(isHubMeasurement({ itemType: 'Finding', itemText: JSON.stringify({ syncOrigin: 'hub' }) })).toBe(false);
  });

  it('createReportRowHighlighter isolates timers so clearing one caller leaves another intact', () => {
    jest.useFakeTimers();
    try {
      const container = document.createElement('div');
      container.innerHTML = '<div data-item-id="a"></div><div data-item-id="b"></div>';
      const first = createReportRowHighlighter();
      const second = createReportRowHighlighter();
      first.highlight(['a'], container);
      second.highlight(['b'], container);
      first.clear();
      expect(container.querySelector('[data-item-id="a"]')?.classList.contains('rr-item--selected')).toBe(false);
      expect(container.querySelector('[data-item-id="b"]')?.classList.contains('rr-item--selected')).toBe(true);
      second.clear();
    } finally {
      jest.useRealTimers();
    }
  });
});

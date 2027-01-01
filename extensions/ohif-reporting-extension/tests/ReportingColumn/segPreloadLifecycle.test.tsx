/**
 * Lesion SEG preload lifecycle in the Reporting panel: overlays from a previous report are detached
 * when the next report references no SEG, and a failed preload is retried a bounded number of times.
 * Synthetic data only.
 */
import React from 'react';
import { act, render, waitFor } from '@testing-library/react';
import ReportingColumn from '../../src/ReportingColumn/ReportingColumn';
import { initialReportingState } from '../../src/services/ReportingStateService/reportingState';
import { OhifViewerAdapter } from '../../src/sdk/OhifViewerAdapter';

const ITEMS_CHANGED = 'event::ReportingDataService:itemsChanged';

function subscription() {
  return { unsubscribe: jest.fn() };
}

const segItem = {
  itemID: 'seg-lesion-1',
  itemType: 'Measurement',
  itemText: 'Lesion 1',
  source: 'ExternalAi',
  geometry: { kind: 'seg', seriesInstanceUid: 'ser-seg', segmentNumber: 1 },
};

function makeServices() {
  const state = { ...initialReportingState, available: true, hasOpened: true, view: 'reporting', status: 'draft' as const };
  let items: unknown[] = [segItem];
  const dataListeners = new Map<string, Array<() => void>>();
  const reportingDataService: any = new Proxy(
    { subscribe: jest.fn((evt: string, cb: () => void) => {
      dataListeners.set(evt, [...(dataListeners.get(evt) ?? []), cb]);
      return subscription();
    }) } as Record<string, unknown>,
    {
      get(target, prop: string) {
        if (prop in target) return target[prop];
        if (prop === 'then' || typeof prop !== 'string') return undefined;
        const values: Record<string, unknown> = {
          getInitState: 'idle',
          getLetterState: { locked: false },
          getTemplates: [],
          getBusy: { creating: false, writing: false },
          getDirtyTypes: [],
        };
        target[prop] = jest.fn(() => (prop === 'getItems' ? items : prop in values ? values[prop] : undefined));
        return target[prop];
      },
    }
  );
  const displaySets = [
    { displaySetInstanceUID: 'ds-ct', StudyInstanceUID: 'study-1', SeriesInstanceUID: 'ser-ct', Modality: 'CT' },
    { displaySetInstanceUID: 'ds-seg', StudyInstanceUID: 'study-1', SeriesInstanceUID: 'ser-seg', Modality: 'SEG' },
  ];
  const dsListeners: Array<() => void> = [];
  const displaySetService = {
    EVENTS: { DISPLAY_SETS_ADDED: 'ds_added', DISPLAY_SETS_CHANGED: 'ds_changed', DISPLAY_SETS_REMOVED: 'ds_removed' },
    getActiveDisplaySets: () => displaySets,
    subscribe: jest.fn((_e: string, cb: () => void) => {
      dsListeners.push(cb);
      return subscription();
    }),
  };
  let sessionId = 'session-1';
  const sessionListeners: Array<() => void> = [];
  return {
    switchSession(next: string) {
      sessionId = next;
      act(() => sessionListeners.forEach(cb => cb()));
    },
    servicesManager: {
      services: {
        reportingStateService: {
          EVENTS: { STATE_CHANGED: 'state_changed' },
          getState: jest.fn(() => state),
          subscribe: jest.fn(subscription),
          setView: jest.fn(),
        },
        reportingDataService,
        ohifAssistantService: { getSessionId: jest.fn(() => sessionId), getSessionError: jest.fn(() => null) },
        assistantStateService: {
          EVENTS: { ACTIVE_SESSION_CHANGED: 'active_session_changed' },
          subscribe: jest.fn((event: string, cb: () => void) => {
            if (event === 'active_session_changed') sessionListeners.push(cb);
            return subscription();
          }),
        },
        displaySetService,
      },
    },
    setItems(next: unknown[]) {
      items = next;
      act(() => (dataListeners.get(ITEMS_CHANGED) ?? []).forEach(cb => cb()));
    },
    displaySetsChanged() {
      act(() => dsListeners.forEach(cb => cb()));
    },
  };
}

describe('ReportingColumn lesion SEG preload lifecycle', () => {
  afterEach(() => jest.restoreAllMocks());

  it('detaches a preloaded SEG when the next report references no SEG', async () => {
    const preload = jest
      .spyOn(OhifViewerAdapter.prototype, 'preloadAndOverlaySeg')
      .mockResolvedValue({ segmentationId: 'ds-seg', attachedViewportIds: ['vp-1'] });
    const remove = jest.spyOn(OhifViewerAdapter.prototype, 'removePreloadedSeg').mockImplementation(() => {});
    const svc = makeServices();
    const { unmount } = render(<ReportingColumn servicesManager={svc.servicesManager} />);
    await act(async () => {});
    await waitFor(() => expect(preload).toHaveBeenCalledTimes(1));
    expect((preload.mock.calls[0][0] as any).displaySetInstanceUID).toBe('ds-seg');

    svc.setItems([{ itemID: 'plain', itemType: 'Finding', itemText: 'No SEG here' }]);
    await waitFor(() => expect(remove).toHaveBeenCalledWith('ds-seg'));
    expect(preload).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('retries a failed SEG preload when display sets change, at most three attempts', async () => {
    const preload = jest
      .spyOn(OhifViewerAdapter.prototype, 'preloadAndOverlaySeg')
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValue({ segmentationId: 'ds-seg', attachedViewportIds: ['vp-1'] });
    const svc = makeServices();
    const { unmount } = render(<ReportingColumn servicesManager={svc.servicesManager} />);
    await act(async () => {});
    await waitFor(() => expect(preload).toHaveBeenCalledTimes(1));
    await act(async () => {});

    svc.displaySetsChanged();
    await waitFor(() => expect(preload).toHaveBeenCalledTimes(2));
    await act(async () => {});
    // Loaded now: later changes do not preload it again.
    svc.displaySetsChanged();
    await act(async () => {});
    expect(preload).toHaveBeenCalledTimes(2);
    unmount();
  });

  it('stops retrying a SEG preload that keeps failing after three attempts', async () => {
    const preload = jest.spyOn(OhifViewerAdapter.prototype, 'preloadAndOverlaySeg').mockRejectedValue(new Error('network'));
    const svc = makeServices();
    const { unmount } = render(<ReportingColumn servicesManager={svc.servicesManager} />);
    await act(async () => {});
    await waitFor(() => expect(preload).toHaveBeenCalledTimes(1));
    for (let i = 0; i < 4; i++) {
      await act(async () => {});
      svc.displaySetsChanged();
    }
    await act(async () => {});
    expect(preload).toHaveBeenCalledTimes(3);
    unmount();
  });

  it('keeps the SEG overlay of the new session when a load from the previous session finishes late', async () => {
    let overlay = false;
    let release!: () => void;
    const firstLoad = new Promise<void>(done => {
      release = done;
    });
    const preload = jest.spyOn(OhifViewerAdapter.prototype, 'preloadAndOverlaySeg').mockImplementation(async () => {
      if (preload.mock.calls.length === 1) await firstLoad;
      overlay = true;
      return { segmentationId: 'ds-seg', attachedViewportIds: ['vp-1'] };
    });
    jest.spyOn(OhifViewerAdapter.prototype, 'removePreloadedSeg').mockImplementation(() => {
      overlay = false;
    });
    jest.spyOn(OhifViewerAdapter.prototype, 'clearPreloadedSegs').mockImplementation(() => {
      overlay = false;
    });
    const svc = makeServices();
    const { unmount } = render(<ReportingColumn servicesManager={svc.servicesManager} />);
    await waitFor(() => expect(preload).toHaveBeenCalledTimes(1));

    svc.switchSession('session-2');
    await act(async () => {
      release();
    });
    await waitFor(() => expect(preload).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(overlay).toBe(true);
    unmount();
  });
});

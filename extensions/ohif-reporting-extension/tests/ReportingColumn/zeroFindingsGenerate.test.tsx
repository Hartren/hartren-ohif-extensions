import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { items as fixtureItems, rawTemplate } from '../__fixtures__/templates';
import ReportingDataService from '../../src/reporting/service/ReportingDataService';
import ReportingColumn from '../../src/ReportingColumn/ReportingColumn';
import { hasClinicalFindings } from '../../src/reporting/itemGroups';
import { updateReport } from '../../src/reportingActions';

/*
 * Generate with no clinical findings asks first ("No findings dictated"). Cancel sends nothing;
 * "Generate with defaults" sends Generate with allowZeroFindings: true. With a finding, Generate
 * runs at once without the flag.
 */

const metadataOnly = [
  { itemID: 'C1', itemType: 'ClinicalInfo', itemText: 'Headache.' },
  { itemID: 'P1', itemType: 'PriorReport', itemText: 'Prior CT: no acute findings.' },
  { itemID: 'S1', itemType: 'StudyContext', itemText: 'CT head' },
  { itemID: 'R1', itemType: 'ReportInstruction', itemText: 'Use short sentences.' },
];

function setup(reportItems: any[]) {
  const api: any = {
    getReport: jest.fn(async () => ({ reportID: 'r1', items: reportItems.map(item => ({ ...item })) })),
    createReport: jest.fn(async () => ({ reportID: 'r1', items: [] })),
    listTemplates: jest.fn(async () => [rawTemplate()]),
    getUserData: jest.fn(async () => ({})),
    createItem: jest.fn(async (_s: string, _r: string, input: any) => ({ itemID: 'N1', ...input })),
    updateItem: jest.fn(async (_s: string, _r: string, item: any) => ({ ...item })),
    deleteItem: jest.fn(async () => undefined),
    render: jest.fn(async () => []),
    saveLetter: jest.fn(async () => ({ reportID: 'r1', items: [], letterStatus: 'Draft' })),
    fetchImage: jest.fn(async () => new Blob()),
  };
  const service = new ReportingDataService({ api });
  service.setSession({ sessionId: 's1', reportId: 'r1' });
  const state: any = {
    updating: false,
    available: true,
    view: 'reporting',
    mode: 'docked',
    status: 'draft',
    hasRendered: false,
    hasOpened: true,
  };
  const listeners = new Set<() => void>();
  const reportingStateService = {
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return { unsubscribe: () => listeners.delete(listener) };
    },
    setView: jest.fn((view: string) => (state.view = view)),
    setUpdating: jest.fn((updating: boolean) => (state.updating = updating)),
    markRendered: jest.fn(),
    open: jest.fn(),
    setMode: jest.fn(),
    EVENTS: { STATE_CHANGED: 'state' },
  };
  const uiNotificationService = { show: jest.fn() };
  const servicesManager: any = {
    services: {
      reportingStateService,
      reportingDataService: service,
      uiNotificationService,
      ohifAssistantService: { isAssistantEnabled: () => true, ensureSession: async () => true, getSessionId: () => 's1', getSessionError: () => null },
      assistantStateService: { subscribe: () => ({ unsubscribe: () => undefined }), EVENTS: {} },
    },
  };
  return { api, service, servicesManager, uiNotificationService };
}

async function mount(s: ReturnType<typeof setup>) {
  await act(async () => {
    await s.service.initialize();
  });
  render(<ReportingColumn servicesManager={s.servicesManager} />);
}

async function clickGenerate() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }));
  });
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('hasClinicalFindings', () => {
  it('counts only non-empty clinical items', () => {
    expect(hasClinicalFindings([])).toBe(false);
    expect(hasClinicalFindings(metadataOnly)).toBe(false);
    expect(hasClinicalFindings([{ itemType: 'Finding', itemText: '  ' }])).toBe(false);
    expect(hasClinicalFindings([{ itemType: 'Measurement', itemText: '12 mm' }])).toBe(true);
    expect(hasClinicalFindings(fixtureItems)).toBe(true);
  });
});

describe('Generate with no findings dictated', () => {
  it('opens the confirmation and sends nothing yet', async () => {
    const s = setup(metadataOnly);
    await mount(s);
    await clickGenerate();
    expect(screen.getByRole('dialog', { name: 'No findings dictated' })).toBeTruthy();
    expect(
      screen.getByText(
        'No findings have been dictated yet. Generating now will fill the report using template defaults. Continue?'
      )
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Generate with defaults' })).toBeTruthy();
    expect(s.api.render).not.toHaveBeenCalled();
    expect(s.uiNotificationService.show).not.toHaveBeenCalled();
  });

  it('Cancel closes it and does not call Generate', async () => {
    const s = setup([]);
    await mount(s);
    await clickGenerate();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(s.api.render).not.toHaveBeenCalled();
  });

  it('Generate with defaults calls Generate with allowZeroFindings: true', async () => {
    const s = setup([]);
    await mount(s);
    await clickGenerate();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Generate with defaults' }));
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(s.api.render).toHaveBeenCalledTimes(1);
    expect(s.api.render.mock.calls[0][4]).toEqual({ allowZeroFindings: true });
  });

  it('with a finding, Generate runs at once without a dialog and without allowZeroFindings', async () => {
    const s = setup(fixtureItems);
    await mount(s);
    await clickGenerate();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(s.api.render).toHaveBeenCalledTimes(1);
    expect(s.api.render.mock.calls[0][4]).toEqual({ allowZeroFindings: false });
  });

  it('a command or auto-generate through updateReport also waits for the confirmation', async () => {
    const s = setup([]);
    await mount(s);
    await act(async () => {
      await updateReport(s.servicesManager);
    });
    expect(screen.getByRole('dialog', { name: 'No findings dictated' })).toBeTruthy();
    expect(s.api.render).not.toHaveBeenCalled();
  });
});

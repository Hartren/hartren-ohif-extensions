import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { ReportApiError } from '../src/reporting/api/ReportApiError';
import { items as fixtureItems, rawTemplate } from './__fixtures__/templates';
import ReportingDataService from '../src/reporting/service/ReportingDataService';
import ReportContent from '../src/reporting/ui/ReportContent';
import { updateReport } from '../src/reportingActions';

/*
 * Generate / Update report with a finding still in the Report data add box: the text is saved first,
 * and the report is rendered only after the server has it.
 */

function setup(overrides: Record<string, any> = {}) {
  const order: string[] = [];
  let release: (() => void) | null = null;
  const api: any = {
    getReport: jest.fn(async () => ({ reportID: 'r1', items: fixtureItems.map(item => ({ ...item })) })),
    createReport: jest.fn(async () => ({ reportID: 'r1', items: [] })),
    listTemplates: jest.fn(async () => [rawTemplate()]),
    getUserData: jest.fn(async () => ({})),
    createItem: jest.fn(async (_s: string, _r: string, input: any) => {
      order.push(`create:start:${input.itemText}`);
      await new Promise<void>(resolve => (release = resolve));
      order.push(`create:done:${input.itemText}`);
      return { itemID: 'N1', ...input };
    }),
    updateItem: jest.fn(async (_s: string, _r: string, item: any) => ({ ...item })),
    deleteItem: jest.fn(async () => undefined),
    render: jest.fn(async () => {
      order.push('render');
      return [];
    }),
    saveLetter: jest.fn(async () => ({ reportID: 'r1', items: [], letterStatus: 'Draft' })),
    fetchImage: jest.fn(async () => new Blob()),
    ...overrides,
  };
  const service = new ReportingDataService({ api });
  service.setSession({ sessionId: 's1', reportId: 'r1' });
  const state = { updating: false, available: true, view: 'data' };
  const reportingStateService = {
    getState: () => state,
    setView: jest.fn((view: string) => (state.view = view)),
    setUpdating: jest.fn((updating: boolean) => (state.updating = updating)),
    markRendered: jest.fn(),
    open: jest.fn(),
  };
  const uiNotificationService = { show: jest.fn() };
  const servicesManager = {
    services: {
      reportingStateService,
      reportingDataService: service,
      uiNotificationService,
      ohifAssistantService: { isAssistantEnabled: () => true, ensureSession: async () => true },
      assistantStateService: {},
    },
  };
  return { api, service, order, servicesManager, reportingStateService, uiNotificationService, release: () => release?.() };
}

async function mountWithTypedFinding(s: ReturnType<typeof setup>, text: string) {
  render(<ReportContent service={s.service} view="data" />);
  await act(async () => {
    await s.service.initialize();
  });
  fireEvent.click(screen.getByRole('button', { name: /Add finding/ }));
  fireEvent.change(screen.getByLabelText('New finding text'), { target: { value: text } });
}

afterEach(() => cleanup());

describe('Generate saves what is still being typed first', () => {
  it('saves the open add box, waits for the save, then renders', async () => {
    const s = setup();
    await mountWithTypedFinding(s, 'Fracture in the right tibia.');
    let done!: Promise<void>;
    await act(async () => {
      done = updateReport(s.servicesManager);
      await Promise.resolve();
    });
    expect(s.order).toEqual(['create:start:Fracture in the right tibia.']);
    expect(s.api.render).not.toHaveBeenCalled();
    await act(async () => {
      s.release();
      await done;
    });
    expect(s.order).toEqual(['create:start:Fracture in the right tibia.', 'create:done:Fracture in the right tibia.', 'render']);
    expect(s.service.getItems().some(item => item.itemText === 'Fracture in the right tibia.')).toBe(true);
    expect(screen.queryByLabelText('New finding text')).toBeNull();
  });

  it('waits for a save already on its way (Enter, then Generate at once), and writes it once', async () => {
    const s = setup();
    await mountWithTypedFinding(s, 'Typed then Generate.');
    await act(async () => {
      fireEvent.keyDown(screen.getByLabelText('New finding text'), { key: 'Enter' });
    });
    let done!: Promise<void>;
    await act(async () => {
      done = updateReport(s.servicesManager);
      await Promise.resolve();
    });
    expect(s.api.render).not.toHaveBeenCalled();
    await act(async () => {
      s.release();
      await done;
    });
    expect(s.api.createItem).toHaveBeenCalledTimes(1);
    expect(s.order[s.order.length - 1]).toBe('render');
  });

  it('a failed save does not render: Report data stays in view and says why', async () => {
    const s = setup({
      createItem: jest.fn().mockRejectedValue(new ReportApiError('x', 500, 'Boom', ['Could not save.'])),
    });
    await mountWithTypedFinding(s, 'Will fail.');
    await act(async () => {
      await updateReport(s.servicesManager);
    });
    expect(s.api.render).not.toHaveBeenCalled();
    expect(s.reportingStateService.setView).toHaveBeenLastCalledWith('data');
    expect(s.uiNotificationService.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
    expect((screen.getByLabelText('New finding text') as HTMLTextAreaElement).value).toBe('Will fail.');
    expect(screen.getByRole('alert').textContent).toContain('Could not save.');
    expect(s.reportingStateService.getState().updating).toBe(false);
  });
});

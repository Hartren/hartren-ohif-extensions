import { act, render } from '@testing-library/react';
import React from 'react';
import ReportingColumn from '../../src/ReportingColumn/ReportingColumn';
import ReportingDataService from '../../src/reporting/service/ReportingDataService';
import ReportingStateService from '../../src/services/ReportingStateService/ReportingStateService';
import { items as fixtureItems, rawTemplate } from './templates';

/** Synthetic report API for panel tests. */
export function panelApi(overrides: Record<string, any> = {}, report: Record<string, any> = {}): any {
  let sequence = 0;
  return {
    getReport: jest.fn(async () => ({ reportID: 'r1', items: fixtureItems.slice(0, 3).map(item => ({ ...item })), ...report })),
    createReport: jest.fn(async () => ({ reportID: 'created', items: [] })),
    listTemplates: jest.fn(async () => [rawTemplate()]),
    getUserData: jest.fn(async () => ({})),
    createItem: jest.fn(async (_s: string, _r: string, input: any) => ({ itemID: `N${++sequence}`, ...input })),
    updateItem: jest.fn(async (_s: string, _r: string, item: any) => ({ ...item })),
    deleteItem: jest.fn(async () => undefined),
    render: jest.fn(async () => []),
    saveLetter: jest.fn(async (_s: string, _r: string, action: string, letter: any) => ({
      reportID: 'r1',
      items: [],
      templateId: letter.templateId,
      letterHtml: letter.letterHtml,
      letterStatus: { SaveDraft: 'Draft', Prelim: 'Preliminary', Sign: 'Signed' }[action],
      letterUpdatedAt: '2026-10-14T10:00:00Z',
    })),
    orderSettings: jest.fn(async () => ({ status: 'disabled' })),
    fetchImage: jest.fn(async () => new Blob()),
    checkReport: jest.fn(async () => ({ checkedVersion: 'v1', items: [] })),
    ...overrides,
  };
}

export async function panelService(api = panelApi()) {
  const service = new ReportingDataService({ api });
  service.setSession({ sessionId: 's1', reportId: 'r1' });
  await act(async () => {
    await service.initialize();
  });
  return service;
}

export function configure(reporting: Record<string, any> = {}, extra: Record<string, any> = {}) {
  (window as any).config = { hartren: { ...extra, reporting } };
}

export async function mountPanel({ api = panelApi(), view = 'reporting' as 'reporting' | 'data' } = {}) {
  const service = await panelService(api);
  const state = new ReportingStateService();
  state.setAvailable(true);
  state.setView(view);
  let sessionId = 's1';
  const listeners = new Set<() => void>();
  const assistant = {
    isAssistantEnabled: () => true,
    ensureSession: async () => true,
    getSessionId: () => sessionId,
    getSessionError: () => null,
    createAndStartNewSession: jest.fn(async () => ({ sessionId: 's2' })),
  };
  const servicesManager: any = {
    services: {
      reportingStateService: state,
      reportingDataService: service,
      uiNotificationService: { show: jest.fn() },
      ohifAssistantService: assistant,
      assistantStateService: {
        EVENTS: { ACTIVE_SESSION_CHANGED: 'active' },
        subscribe: (_e: string, fn: () => void) => {
          listeners.add(fn);
          return { unsubscribe: () => listeners.delete(fn) };
        },
      },
    },
  };
  const utils = render(<ReportingColumn servicesManager={servicesManager} />);
  const switchSession = (next: string) =>
    act(() => {
      sessionId = next;
      listeners.forEach(fn => fn());
    });
  return { api, service, state, assistant, switchSession, ...utils };
}

/** jsdom does no layout: give every element this width. */
export function setPanelWidth(width: number) {
  jest.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ width, height: 800, top: 0, left: 0, right: width, bottom: 800, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
}

export const reportBox = () => document.getElementById('rr-document') as HTMLElement;

/** Puts the caret or a selection in a field, as a click or keyboard focus would. */
export function focusField(field: HTMLElement, select = false) {
  const root = reportBox();
  root.tabIndex = 0; // jsdom does not focus contenteditable elements
  act(() => root.focus());
  const range = document.createRange();
  range.selectNodeContents(field);
  if (!select) range.collapse(true);
  act(() => {
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  });
}

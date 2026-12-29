import { REPORTING_EVENTS } from '../../src/reporting/service/events';
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import ReportingColumn from '../../src/ReportingColumn/ReportingColumn';
import { initialReportingState } from '../../src/services/ReportingStateService/reportingState';

// Renders the whole Reporting panel, so a missing import in ReportingColumn.tsx (which the SDK-only
// typecheck did not cover) fails here instead of in the deployed viewer.

function subscription() {
  return { unsubscribe: jest.fn() };
}

function makeServicesManager(status: 'draft' | 'signed' = 'draft') {
  const state = { ...initialReportingState, available: true, hasOpened: true, view: 'reporting', status, hasRendered: true };
  const reportingStateService = {
    EVENTS: { STATE_CHANGED: 'state_changed' },
    getState: jest.fn(() => state),
    subscribe: jest.fn(subscription),
    setView: jest.fn(),
  };
  // Any data-service getter the panel reads returns an empty value unless set here.
  const dataServiceValues: Record<string, unknown> = {
    getRequiredFieldCheck: null,
    getInitState: 'idle',
    getLetterState: { locked: false },
    getTemplates: [],
    getBusy: { creating: false, writing: false },
    getItems: [],
    getDirtyTypes: [],
  };
  const reportingDataService: any = new Proxy(
    { subscribe: jest.fn(subscription) } as Record<string, unknown>,
    {
      get(target, prop: string) {
        if (prop in target) return target[prop];
        if (prop === 'then' || typeof prop !== 'string') return undefined;
        if (!(prop in target)) {
          target[prop] = jest.fn(() => (prop in dataServiceValues ? dataServiceValues[prop] : undefined));
        }
        return target[prop];
      },
    }
  );
  const ohifAssistantService = {
    getSessionId: jest.fn(() => 'session-1'),
    getSessionError: jest.fn(() => null),
  };
  const assistantStateService = {
    EVENTS: { ACTIVE_SESSION_CHANGED: 'active_session_changed' },
    subscribe: jest.fn(subscription),
  };
  return {
    services: { reportingStateService, reportingDataService, ohifAssistantService, assistantStateService },
  };
}

function signButton() {
  return document.querySelector('button.rpt-sign') as HTMLButtonElement;
}

afterEach(() => {
  window.history.replaceState({}, '', '/');
  delete (window as any).config;
});

describe('ReportingColumn Sign dialog report check', () => {
  it('shows a check result that arrives while the Sign dialog is open', () => {
    const manager = makeServicesManager();
    const service = manager.services.reportingDataService;
    const listeners: Array<() => void> = [];
    let result: unknown = null;
    service.subscribe = jest.fn((event: string, listener: () => void) => {
      if (event === REPORTING_EVENTS.REPORT_CHECK_CHANGED) listeners.push(listener);
      return subscription();
    });
    service.getReportCheckState = () => ({ result, loading: false, dismissed: false, error: '' });
    render(<ReportingColumn servicesManager={manager} />);
    fireEvent.click(signButton());
    expect(screen.getByText('Sign this report')).toBeTruthy();
    expect(screen.queryByTestId('sign-report-check-advisory')).toBeNull();

    act(() => {
      result = { items: [{ id: '1', category: 'missed-measurement', severity: 'warning', summary: 'A measurement is missing from the draft.' }] };
      listeners.forEach(listener => listener());
    });
    expect(screen.getByTestId('sign-report-check-advisory').textContent).toContain('A measurement is missing from the draft.');
  });
});

import React from 'react';
import { render, screen } from '@testing-library/react';
import ReportingColumn from '../../src/ReportingColumn/ReportingColumn';
import { initialReportingState } from '../../src/services/ReportingStateService/reportingState';

// Renders the whole Reporting panel, so a missing import in ReportingColumn.tsx (which the SDK-only
// typecheck did not cover) fails here instead of in the deployed viewer.

function subscription() {
  return { unsubscribe: jest.fn() };
}

function makeServicesManager(status: 'draft' | 'signed' = 'draft') {
  const state = { ...initialReportingState, available: true, hasOpened: true, view: 'reporting', status };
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

describe('ReportingColumn Sign button and allowSign', () => {
  it('renders the panel with Sign enabled by default', () => {
    render(<ReportingColumn servicesManager={makeServicesManager()} />);
    const sign = signButton();
    expect(sign).toBeTruthy();
    expect(sign.disabled).toBe(false);
  });

  it('disables Sign with a custom host signDisabledMessage when allowSign is false', () => {
    (window as any).config = {
      hartren: { allowSign: false, signDisabledMessage: 'Signing is disabled in demo mode' },
    };
    render(<ReportingColumn servicesManager={makeServicesManager()} />);
    const sign = signButton();
    expect(sign.disabled).toBe(true);
    expect(sign.getAttribute('title')).toBe('Signing is disabled in demo mode');
  });

  it('disables Sign when window.config.hartren.allowSign is false', () => {
    (window as any).config = { hartren: { allowSign: false } };
    render(<ReportingColumn servicesManager={makeServicesManager()} />);
    const sign = signButton();
    expect(sign.disabled).toBe(true);
    expect(sign.getAttribute('title')).toBe('Signing is disabled in this viewer');
  });

  it('ignores ?playground=1 query param and keeps Sign enabled unless allowSign is false', () => {
    window.history.replaceState({}, '', '/?playground=1');
    render(<ReportingColumn servicesManager={makeServicesManager()} />);
    expect(signButton().disabled).toBe(false);
  });
});

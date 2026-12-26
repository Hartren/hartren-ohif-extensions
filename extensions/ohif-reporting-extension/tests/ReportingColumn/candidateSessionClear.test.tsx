import React from 'react';
import { act, render } from '@testing-library/react';
import ReportingColumn from '../../src/ReportingColumn/ReportingColumn';
import { initialReportingState } from '../../src/services/ReportingStateService/reportingState';
import { CandidateViewportBridge } from '../../src/sdk/CandidateViewportBridge';

function subscription() {
  return { unsubscribe: jest.fn() };
}

function makeServicesManager() {
  const state = { ...initialReportingState, available: true, hasOpened: true, view: 'reporting', status: 'draft' as const };
  const reportingStateService = {
    EVENTS: { STATE_CHANGED: 'state_changed' },
    getState: jest.fn(() => state),
    subscribe: jest.fn(subscription),
    setView: jest.fn(),
  };
  const dataServiceValues: Record<string, unknown> = {
    getRequiredFieldCheck: null,
    getInitState: 'idle',
    getLetterState: { locked: false },
    getTemplates: [],
    getBusy: { creating: false, writing: false },
    getItems: [],
    getDirtyTypes: [],
  };
  const reportingDataService: any = new Proxy({ subscribe: jest.fn(subscription) } as Record<string, unknown>, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      if (prop === 'then' || typeof prop !== 'string') return undefined;
      target[prop] = jest.fn(() => (prop in dataServiceValues ? dataServiceValues[prop] : undefined));
      return target[prop];
    },
  });
  let sessionId: string | null = 'session-1';
  const listeners: Array<() => void> = [];
  const ohifAssistantService = {
    getSessionId: jest.fn(() => sessionId),
    getSessionError: jest.fn(() => null),
  };
  const assistantStateService = {
    EVENTS: { ACTIVE_SESSION_CHANGED: 'active_session_changed' },
    subscribe: jest.fn((event: string, cb: () => void) => {
      if (event === 'active_session_changed') listeners.push(cb);
      return subscription();
    }),
  };
  return {
    servicesManager: {
      services: { reportingStateService, reportingDataService, ohifAssistantService, assistantStateService },
    },
    switchSession(next: string | null) {
      sessionId = next;
      act(() => {
        listeners.forEach(cb => cb());
      });
    },
  };
}

describe('ReportingColumn candidate overlay across session changes', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('clears the candidate bridge when the active session changes', () => {
    const clear = jest.spyOn(CandidateViewportBridge.prototype, 'clear');
    const { servicesManager, switchSession } = makeServicesManager();
    const { unmount } = render(<ReportingColumn servicesManager={servicesManager} />);

    clear.mockClear();
    switchSession('session-2');
    expect(clear).toHaveBeenCalled();

    clear.mockClear();
    switchSession('session-3');
    expect(clear).toHaveBeenCalled();

    unmount();
  });

  it('does not clear the candidate bridge again when the session is unchanged', () => {
    const clear = jest.spyOn(CandidateViewportBridge.prototype, 'clear');
    const { servicesManager, switchSession } = makeServicesManager();
    render(<ReportingColumn servicesManager={servicesManager} />);

    clear.mockClear();
    switchSession('session-1');
    expect(clear).not.toHaveBeenCalled();
  });
});

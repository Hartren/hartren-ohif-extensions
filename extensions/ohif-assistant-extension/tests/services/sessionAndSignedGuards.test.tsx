import React from 'react';
import { render, fireEvent, act } from '@testing-library/react';
import OHIFAssistantService from '../../src/services/OHIFAssistantService/OHIFAssistantService';
import Assistant from '../../src/ui/Assistant/Assistant';

function setUrl(search: string) {
  window.history.replaceState({}, '', '/' + search);
}

afterEach(() => {
  setUrl('');
  delete (window as any).config;
  jest.restoreAllMocks();
});

describe('OHIFAssistantService sessionStartMode & signed-report guards', () => {
  function makeService(reportStatus: string) {
    const reportingStateService = {
      getState: jest.fn(() => ({ status: reportStatus })),
    };
    const assistantStateService = {
      EVENTS: {},
      subscribe: jest.fn(() => ({ unsubscribe: jest.fn() })),
      setAssistantState: jest.fn(),
      setAssistantVoiceState: jest.fn(),
      setSessions: jest.fn(),
      setActiveSession: jest.fn(),
    };
    const servicesManager = {
      services: {
        assistantStateService,
        reportingStateService,
      },
    };
    const svc = new OHIFAssistantService({ servicesManager, commandsManager: {} });
    const fakeAgent = {
      startListening: jest.fn(),
      stopListening: jest.fn(),
      getState: jest.fn(() => ({ isListening: false, micState: 'paused' })),
      setSession: jest.fn(),
    };
    (svc as any)._assistantAgentInstance = fakeAgent;
    return { svc, fakeAgent, reportingStateService };
  }

  it('skips resumeLatestSessionIfNeeded and creates a fresh session when sessionStartMode is new', async () => {
    (window as any).config = { hartren: { sessionStartMode: 'new' } };
    const { svc } = makeService('draft');
    jest.spyOn(svc, 'getClientId').mockReturnValue('study-1');
    const fetchSpy = jest.spyOn(svc, 'fetchSessions').mockResolvedValue([
      { clientId: 'study-1', sessionId: 'prior-1', createdAt: '2026-01-01T00:00:00Z' },
    ]);
    const resumeSpy = jest.spyOn(svc, 'resumeLatestSessionIfNeeded').mockResolvedValue();
    const createSpy = jest.spyOn(svc, 'createAndStartNewSession').mockImplementation(async () => {
      (svc as any)._sessionId = 'fresh-1';
      return { clientId: 'study-1', sessionId: 'fresh-1', createdAt: '2026-01-02T00:00:00Z' };
    });

    const ok = await svc.ensureSession();
    expect(ok).toBe(true);
    expect(fetchSpy).toHaveBeenCalledWith('study-1');
    expect(resumeSpy).not.toHaveBeenCalled();
    expect(createSpy).toHaveBeenCalledTimes(1);
  });

  it('skips resumeLatestSessionIfNeeded when window.config.hartren.sessionStartMode is new', async () => {
    setUrl('');
    (window as any).config = { hartren: { sessionStartMode: 'new' } };
    const { svc } = makeService('draft');
    jest.spyOn(svc, 'getClientId').mockReturnValue('study-1');
    const fetchSpy = jest.spyOn(svc, 'fetchSessions').mockResolvedValue([
      { clientId: 'study-1', sessionId: 'prior-1', createdAt: '2026-01-01T00:00:00Z' },
    ]);
    const resumeSpy = jest.spyOn(svc, 'resumeLatestSessionIfNeeded').mockResolvedValue();
    const createSpy = jest.spyOn(svc, 'createAndStartNewSession').mockImplementation(async () => {
      (svc as any)._sessionId = 'fresh-config-1';
      return { clientId: 'study-1', sessionId: 'fresh-config-1', createdAt: '2026-01-02T00:00:00Z' };
    });

    const ok = await svc.ensureSession();
    expect(ok).toBe(true);
    expect(fetchSpy).toHaveBeenCalledWith('study-1');
    expect(resumeSpy).not.toHaveBeenCalled();
    expect(createSpy).toHaveBeenCalledTimes(1);
  });

  it('resumes the latest session outside Playground mode', async () => {
    setUrl('');
    const { svc } = makeService('draft');
    jest.spyOn(svc, 'getClientId').mockReturnValue('study-1');
    jest.spyOn(svc, 'fetchSessions').mockResolvedValue([
      { clientId: 'study-1', sessionId: 'prior-1', createdAt: '2026-01-01T00:00:00Z' },
    ]);
    const resumeSpy = jest.spyOn(svc, 'resumeLatestSessionIfNeeded').mockImplementation(async () => {
      (svc as any)._sessionId = 'prior-1';
    });
    const createSpy = jest.spyOn(svc, 'createAndStartNewSession').mockResolvedValue(null);

    const ok = await svc.ensureSession();
    expect(ok).toBe(true);
    expect(resumeSpy).toHaveBeenCalledTimes(1);
    expect(createSpy).not.toHaveBeenCalled();
  });

  it('refuses startListening when the open report is signed', () => {
    const { svc, fakeAgent } = makeService('signed');
    (svc as any)._sessionId = 'sess-signed';

    svc.startListening();

    expect(fakeAgent.startListening).not.toHaveBeenCalled();
  });
});

describe('Assistant UI signed-report indicator & mic lock', () => {
  // The earlier banner stays available through configuration.
  beforeEach(() => {
    (window as any).config = { ...(window as any).config, hartren: { reporting: { presentation: { signedPresentation: 'banner' } } } };
  });
  function makeAssistantHarness(initialStatus: string, initialListening: boolean) {
    let status = initialStatus;
    const listeners = new Set<() => void>();
    const reportingStateService = {
      EVENTS: { STATE_CHANGED: 'STATE_CHANGED' },
      getState: jest.fn(() => ({ status })),
      subscribe: jest.fn((_ev: string, fn: () => void) => {
        listeners.add(fn);
        return { unsubscribe: () => listeners.delete(fn) };
      }),
    };
    const reportingDataService = {
      flushAutosave: jest.fn(async () => {}),
    };
    const assistantStateService = {
      EVENTS: {
        ASSISTANT_STATE_CHANGED: 'ASSISTANT_STATE_CHANGED',
        ASSISTANT_VOICE_STATE_CHANGED: 'ASSISTANT_VOICE_STATE_CHANGED',
        AI_RESPONDED: 'AI_RESPONDED',
        AI_EXECUTING: 'AI_EXECUTING',
        SESSIONS_UPDATED: 'SESSIONS_UPDATED',
      },
      subscribe: jest.fn(() => ({ unsubscribe: jest.fn() })),
      getAssistantState: jest.fn(() => ({ isListening: initialListening, micState: initialListening ? 'listening' : 'paused' })),
      getAssistantVoiceState: jest.fn(() => true),
      getChatOpen: jest.fn(() => false),
      setChatOpen: jest.fn(),
    };
    const ohifAssistantService = {
      getExistingAgent: jest.fn(() => ({
        getState: () => ({ isListening: initialListening, micState: initialListening ? 'listening' : 'paused' }),
      })),
      isAssistantEnabled: jest.fn(() => true),
      setAssistantEnabled: jest.fn(),
      isReportLocked: jest.fn(() => status === 'signed'),
      isListeningPending: jest.fn(() => false),
      startListening: jest.fn(),
      stopListening: jest.fn(),
      speakGreeting: jest.fn(() => false),
      createAndStartNewSession: jest.fn(async () => ({ sessionId: 'new-sess' })),
      getSpeakerOn: jest.fn(() => true),
      mute: jest.fn(),
      unMute: jest.fn(),
      destroy: jest.fn(),
    };
    const servicesManager = {
      services: {
        assistantStateService,
        ohifAssistantService,
        reportingStateService,
        reportingDataService,
      },
    };
    const setStatus = (next: string) => {
      status = next;
      listeners.forEach(fn => fn());
    };
    return { servicesManager, ohifAssistantService, reportingDataService, setStatus };
  }

  it('disables the mic, shows the signed banner, and wires Start new report when signed', async () => {
    const { servicesManager, ohifAssistantService, reportingDataService } = makeAssistantHarness('signed', true);
    const { getByTestId, getByRole } = render(
      <Assistant servicesManager={servicesManager} commandsManager={{}} />
    );

    expect(ohifAssistantService.stopListening).toHaveBeenCalledWith(true);

    const banner = getByTestId('assistant-signed-banner');
    expect(banner.textContent).toContain('This report is signed and cannot be edited.');

    const micBtn = getByRole('button', { name: /mic|dictat|paused|listening/i });
    expect((micBtn as HTMLButtonElement).disabled).toBe(true);

    const newReportBtn = getByRole('button', { name: /start new report/i });
    await act(async () => {
      fireEvent.click(newReportBtn);
    });
    expect(reportingDataService.flushAutosave).toHaveBeenCalledTimes(1);
    expect(ohifAssistantService.createAndStartNewSession).toHaveBeenCalledTimes(1);
  });

  it('stops listening and displays the signed banner when a report becomes signed mid-dictation', () => {
    const { servicesManager, ohifAssistantService, setStatus } = makeAssistantHarness('draft', true);
    const { queryByTestId, getByTestId } = render(
      <Assistant servicesManager={servicesManager} commandsManager={{}} />
    );

    expect(queryByTestId('assistant-signed-banner')).toBeNull();
    expect(ohifAssistantService.stopListening).not.toHaveBeenCalled();

    act(() => {
      setStatus('signed');
    });

    expect(ohifAssistantService.stopListening).toHaveBeenCalledWith(true);
    expect(getByTestId('assistant-signed-banner').textContent).toContain(
      'This report is signed and cannot be edited.'
    );
  });
});

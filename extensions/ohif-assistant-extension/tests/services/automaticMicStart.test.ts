import OHIFAssistantService from '../../src/services/OHIFAssistantService/OHIFAssistantService';
import { createPlaygroundMicStarter } from '../../src/utils/playgroundBridge';
import { created } from '../__mocks__/assistant';

const servicesManager: any = {
  services: {
    assistantStateService: {
      EVENTS: {},
      subscribe: () => ({ unsubscribe() {} }),
      publishAiMessage: jest.fn(),
      setAssistantState: jest.fn(),
    },
    viewportGridService: { getState: () => ({ viewports: new Map(), activeViewportId: null }) },
  },
};

const show = jest.fn();
const MIC_DENIED = { code: 'mic-denied', detail: 'NotAllowedError', message: 'raw' };

beforeEach(() => {
  created.length = 0;
  show.mockReset();
  sessionStorage.clear();
  localStorage.clear();
  window.history.replaceState(null, '', '/viewer?StudyInstanceUIDs=1.2.3');
  sessionStorage.setItem('_radt', 't');
  window.config = { hartrenApiUrl: 'https://api.example/api' };
  (global as any).fetch = jest.fn(async () => ({ ok: true, json: async () => ({}) }));
  servicesManager.services.uiNotificationService = { show };
});

afterEach(() => {
  delete servicesManager.services.uiNotificationService;
});

function ready() {
  const svc = new OHIFAssistantService({ servicesManager, commandsManager: {} });
  const agent = svc.getAgent() as any;
  return { svc, agent };
}

describe('Microphone failures of an automatic start on load', () => {
  it('shows no dictation toast when the automatic start fails', () => {
    const { svc, agent } = ready();
    svc.startListeningAutomatically();
    agent.emitError(MIC_DENIED);
    agent.emitError({ code: 'audio-setup-failed', message: 'raw' });
    expect(show).not.toHaveBeenCalled();
  });

  it('shows the toast again once the user asks for the microphone', () => {
    const { svc, agent } = ready();
    svc.startListeningAutomatically();
    agent.emitError(MIC_DENIED);
    expect(show).not.toHaveBeenCalled();
    svc.noteUserMicRequest();
    svc.startListening();
    agent.emitError(MIC_DENIED);
    expect(show).toHaveBeenCalledTimes(1);
    expect(show.mock.calls[0][0]).toEqual(expect.objectContaining({ title: 'Assistant', type: 'error' }));
  });

  it('shows later failures once the automatic start is listening', () => {
    const { svc, agent } = ready();
    svc.startListeningAutomatically();
    agent.startListening();
    agent.stateHandlers.forEach((h: (s: unknown) => void) => h(agent.getState()));
    agent.emitError({ code: 'transcription-failed', message: 'x', final: true });
    expect(show).toHaveBeenCalledTimes(1);
  });

  it('a start the user asked for still shows the toast', () => {
    const { svc, agent } = ready();
    svc.startListening();
    agent.emitError(MIC_DENIED);
    expect(show).toHaveBeenCalledTimes(1);
  });
});

describe('A host start that arrives after the user already used the mic', () => {
  const FAILED = { code: 'transcription-failed', message: 'x', final: true };

  function listen(agent: any) {
    agent.startListening();
    agent.stateHandlers.forEach((h: (s: unknown) => void) => h(agent.getState()));
  }

  it('still shows the toast when the user clicked the mic and is listening before the host start', () => {
    const { svc, agent } = ready();
    // The user clicks the mic first, and dictation is listening.
    svc.noteUserMicRequest();
    svc.startListening();
    listen(agent);
    expect(agent.getState().isListening).toBe(true);
    // The host page's start-mic message arrives afterwards.
    svc.startListeningAutomatically();
    agent.emitError(FAILED);
    expect(show).toHaveBeenCalledTimes(1);
    expect(show.mock.calls[0][0]).toEqual(expect.objectContaining({ title: 'Assistant', type: 'error' }));
  });

  it('still shows the toast when dictation is already listening, even without a recorded mic click', () => {
    const { svc, agent } = ready();
    listen(agent);
    svc.startListeningAutomatically();
    agent.emitError(FAILED);
    expect(show).toHaveBeenCalledTimes(1);
  });

  it('still shows the toast when the user clicked the mic and then stopped it before the host start', () => {
    const { svc, agent } = ready();
    svc.noteUserMicRequest();
    svc.startListening();
    listen(agent);
    svc.stopListening(true);
    svc.startListeningAutomatically();
    agent.emitError(MIC_DENIED);
    expect(show).toHaveBeenCalledTimes(1);
  });

  it('shows the toast after an automatic start that was stopped', () => {
    const { svc, agent } = ready();
    svc.startListeningAutomatically();
    svc.stopListening(true);
    agent.emitError(FAILED);
    expect(show).toHaveBeenCalledTimes(1);
  });
});

describe('Playground microphone start is automatic', () => {
  const HOST = 'https://portal.example.org';
  it('uses startListeningAutomatically when the service has it', () => {
    const parent = { postMessage: jest.fn() };
    const win: any = {
      parent,
      config: { hartrenAuthHostOrigins: [HOST], hartren: { hostMicControl: true } },
      location: { search: '?playground=1', ancestorOrigins: [HOST] },
      document,
    };
    const service = { startListening: jest.fn(), startListeningAutomatically: jest.fn() };
    const onMessage = createPlaygroundMicStarter(service, win);
    onMessage({ data: { type: 'hartren:playground-start-mic' }, origin: HOST, source: parent } as unknown as MessageEvent);
    expect(service.startListeningAutomatically).toHaveBeenCalledTimes(1);
    expect(service.startListening).not.toHaveBeenCalled();
  });
});

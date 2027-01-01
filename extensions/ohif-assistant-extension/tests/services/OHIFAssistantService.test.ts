import OHIFAssistantService, { ASSISTANT_TURN_FAILED, EXECUTION_ERROR_MESSAGE, NOT_SENT_VIEWER_HIDDEN } from '../../src/services/OHIFAssistantService/OHIFAssistantService';
import { created, control } from '../__mocks__/assistant';

const aiListeners: Array<(message: any) => void> = [];
const sessionListeners: Array<(payload: { sessionId: string | null; messages: any[] }) => void> = [];
const assistantStateService: any = {
  EVENTS: {
    AI_RESPONDED: 'event::AssistantStateService:airesponded',
    ACTIVE_SESSION_CHANGED: 'event::AssistantStateService:activeSessionChanged',
    USER_MESSAGE: 'event::AssistantStateService:usermessage',
  },
  subscribe(event: string, fn: (value: any) => void) {
    const list = event === this.EVENTS.AI_RESPONDED ? aiListeners
      : event === this.EVENTS.ACTIVE_SESSION_CHANGED ? sessionListeners
      : null;
    list?.push(fn);
    return {
      unsubscribe() {
        if (!list) return;
        const index = list.indexOf(fn);
        if (index >= 0) list.splice(index, 1);
      },
    };
  },
  publishAiMessage: jest.fn((message: string) => {
    aiListeners.slice().forEach(fn => fn(message));
  }),
  publishUserMessage: jest.fn(),
  publishActiveSessionChanged: jest.fn((sessionId: string | null, messages: any[]) => {
    sessionListeners.slice().forEach(fn => fn({ sessionId, messages }));
  }),
  setAssistantState: jest.fn(),
  publishAssistantChanged: jest.fn(),
};
const servicesManager = {
  services: {
    assistantStateService,
    viewportGridService: { getState: () => ({ viewports: new Map(), activeViewportId: null }) },
  },
};

const make = () => new OHIFAssistantService({ servicesManager, commandsManager: {} });

function setUrl(search: string) {
  window.history.replaceState(null, '', `/viewer${search}`);
}

beforeEach(() => {
  created.length = 0;
  control.throwOnCreate = false;
  control.omitRecognition = false;
  aiListeners.length = 0;
  sessionListeners.length = 0;
  jest.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
  setUrl('');
  window.config = { hartrenApiUrl: 'https://api.example/api' };
  delete (window as any).hartrenViewerAuthClient;
  delete (window as any).hartrenAuth;
  (global as any).fetch = jest.fn();
});

describe('OHIFAssistantService credentials', () => {
  it('starts with only the user token in the URL (before _radt is stored)', async () => {
    setUrl('?StudyInstanceUIDs=1.2.3&_radt=user-token');
    const svc = make();
    expect(svc.getAgent()).toBeTruthy();
    expect(created).toHaveLength(1);
    await expect(svc.getAccessToken()).resolves.toBe('user-token');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('creates the agent lazily once _radt reaches sessionStorage after the service started', async () => {
    const svc = make();
    expect(created).toHaveLength(0);
    sessionStorage.setItem('_radt', 'late-token');
    expect(svc.getAgent()).toBeTruthy();
    expect(created).toHaveLength(1);
    expect(svc.getAgent()).toBe(created[0]);
    await expect(svc.getAccessToken()).resolves.toBe('late-token');
  });

  it('uses the config accessToken', async () => {
    window.config = { hartrenApiUrl: 'https://api.example/api', accessToken: 'config-token' };
    const svc = make();
    await expect(svc.getAccessToken()).resolves.toBe('config-token');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('passes hartrenApiUrl to the agent and drops a trailing slash', async () => {
    window.config = {
      hartrenApiUrl: 'https://api.hartren.com/api/',
      accessToken: 'config-token',
    };
    const svc = make();
    expect(svc.getAgent()).toBeTruthy();
    expect(created[0].options.apiUrl).toBe('https://api.hartren.com/api');
  });

  it('does not treat an unknown config URL key as the API base', async () => {
    window.config = { leftoverApiUrl: 'https://old.example/api/', accessToken: 'config-token' };
    const svc = make();
    const agent = svc.getAgent();
    if (agent) {
      expect(created[0].options.apiUrl).not.toBe('https://old.example/api');
      expect(created[0].options.apiUrl).not.toBe('https://old.example/api/');
    }
  });

  it('has no browser PAT path: a config pat is ignored, never exchanged and not passed to the agent', async () => {
    window.config = { hartrenApiUrl: 'https://api.example/api', pat: 'pat-value' } as any;
    const svc = make();
    expect(svc.getAgent()).toBeNull();
    expect(created).toHaveLength(0);
    await expect(svc.getAccessToken()).resolves.toBeFalsy();
    expect(global.fetch).not.toHaveBeenCalled();
    sessionStorage.setItem('_radt', 'user-token');
    expect(svc.getAgent()).toBeTruthy();
    expect(created[0].options.pat).toBeUndefined();
  });

  it('does not create the agent without any credential', () => {
    const svc = make();
    expect(svc.getAgent()).toBeNull();
    expect(created).toHaveLength(0);
  });

  it('uses _radt when there is no config accessToken', async () => {
    window.config = { hartrenApiUrl: 'https://api.example/api' };
    sessionStorage.setItem('_radt', 'radt-token');
    const svc = make();
    await expect(svc.getAccessToken()).resolves.toBe('radt-token');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('uses _radt from the URL when there is no config accessToken', async () => {
    window.config = { hartrenApiUrl: 'https://api.example/api' };
    setUrl('?_radt=url-radt-token');
    const svc = make();
    await expect(svc.getAccessToken()).resolves.toBe('url-radt-token');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('applies setAssistantEnabled(true) made before the agent existed', () => {
    const svc = make();
    svc.setAssistantEnabled(true);
    expect(created).toHaveLength(0);
    expect(svc.isAssistantEnabled()).toBe(true);
    sessionStorage.setItem('_radt', 'late-token');
    const agent = svc.getAgent();
    expect(agent).toBe(created[0]);
    expect(agent.enableCalls).toEqual([true]);
  });

  it('does not call enable on creation when the enabled state was never set', () => {
    sessionStorage.setItem('_radt', 'token');
    const svc = make();
    expect(created[0].enableCalls).toEqual([]);
    svc.setAssistantEnabled(false);
    expect(created[0].enableCalls).toEqual([false]);
  });

  it('logs a constructor failure once and retries on later access', () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    sessionStorage.setItem('_radt', 'token');
    control.throwOnCreate = true;
    const svc = make();
    expect(svc.getAgent()).toBeNull();
    expect(svc.getAgent()).toBeNull();
    expect(errorSpy).toHaveBeenCalledTimes(1);
    control.throwOnCreate = false;
    expect(svc.getAgent()).toBe(created[0]);
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });

  it('prefers _radt in the URL over a stale one in sessionStorage (reused tab)', async () => {
    sessionStorage.setItem('_radt', 'stale-token');
    setUrl('?_radt=fresh-token');
    const svc = make();
    await expect(svc.getAccessToken()).resolves.toBe('fresh-token');
    expect(OHIFAssistantService.readRadtToken()).toBe('fresh-token');
    setUrl('');
    expect(OHIFAssistantService.readRadtToken()).toBe('stale-token');
  });
});

describe('OHIFAssistantService token and study from the URL fragment', () => {
  it('reads _radt from the fragment', async () => {
    setUrl('#StudyInstanceUIDs=1.2.3&_radt=frag-token');
    const svc = make();
    expect(svc.getAgent()).toBeTruthy();
    await expect(svc.getAccessToken()).resolves.toBe('frag-token');
  });

  it('falls back to the in-memory token when storage has none', () => {
    (window as any).__hartrenLaunchToken = 'memory-token';
    try {
      expect(OHIFAssistantService.readRadtToken()).toBe('memory-token');
    } finally {
      delete (window as any).__hartrenLaunchToken;
    }
  });

  it('takes the client id from a StudyInstanceUIDs fragment', () => {
    setUrl('#StudyInstanceUIDs=9.8.7');
    sessionStorage.setItem('_radt', 't');
    const svc = make();
    expect(svc.getClientId()).toBe('9.8.7');
  });
});

describe('OHIFAssistantService "Dictation is unavailable"', () => {
  const show = jest.fn();
  const withNotifications = () => {
    (servicesManager.services as any).uiNotificationService = { show };
    sessionStorage.setItem('_radt', 't');
    const svc = make();
    svc.getAgent();
    return created[0];
  };

  beforeEach(() => show.mockReset());
  afterEach(() => {
    delete (servicesManager.services as any).uiNotificationService;
  });

  it('shows our own fixed text when the speech service fails after retries, never the library text', () => {
    const agent = withNotifications();
    agent.emitError({ code: 'transcription-failed', message: 'library or server text', final: true });
    expect(show).toHaveBeenCalledWith({
      title: 'Assistant',
      message: 'Dictation is unavailable: the speech service could not be reached. Please try again later.',
      type: 'error',
    });
  });

  it('shows it when no transcription service is configured, once per code within 10 s', () => {
    const agent = withNotifications();
    const e = { code: 'transcription-not-configured', message: 'x' };
    agent.emitError(e);
    agent.emitError(e);
    expect(show).toHaveBeenCalledTimes(1);
  });

  it('uses fixed text for microphone failures and never shows other text', () => {
    const agent = withNotifications();
    agent.emitError({ code: 'mic-denied', message: 'anything' });
    agent.emitError({ code: 'audio-setup-failed', message: 'raw error' });
    const messages = show.mock.calls.map(c => c[0].message);
    expect(messages).toEqual([
      "Dictation is unavailable: the microphone could not be used. Check the browser's microphone permission.",
      'Dictation is unavailable: the microphone could not be started.',
    ]);
  });

  it('shows the browser reason for a microphone start failure, in plain words', () => {
    const agent = withNotifications();
    agent.emitError({ code: 'audio-setup-failed', reason: 'mic-busy', detail: 'NotReadableError', message: 'raw error' });
    expect(show.mock.calls.at(-1)[0].message).toBe(
      'Dictation is unavailable: the microphone could not be started (NotReadableError: the microphone is in use or was interrupted).'
    );
    expect(OHIFAssistantService.withMicFailureReason('Dictation is unavailable: the microphone could not be started.', 'TrackEndedError', 'mic-failed')).toBe(
      'Dictation is unavailable: the microphone could not be started (TrackEndedError: the microphone was cut off, for example when the app went to the background).'
    );
    // An unknown but well-formed name is shown bare; anything that is not a plain name is not shown.
    expect(OHIFAssistantService.withMicFailureReason('X could not be started.', 'WeirdError')).toBe('X could not be started (WeirdError).');
    expect(OHIFAssistantService.withMicFailureReason('X could not be started.', 'C:\\Users\\someone')).toBe('X could not be started.');
    expect(OHIFAssistantService.withMicFailureReason('X could not be started.', 'TypeError', 'vad-asset-failed')).toBe(
      'X could not be started (TypeError: the speech detection model could not be loaded).'
    );
  });

  it('a permission denial keeps its existing message, with no reason added', () => {
    const agent = withNotifications();
    agent.emitError({ code: 'audio-setup-failed', reason: 'mic-denied', detail: 'NotAllowedError', message: 'raw' });
    expect(show.mock.calls.at(-1)[0].message).toBe('Dictation is unavailable: the microphone could not be started.');
    agent.emitError({ code: 'mic-denied', detail: 'NotAllowedError', message: 'raw' });
    expect(show.mock.calls.at(-1)[0].message).toBe(
      "Dictation is unavailable: the microphone could not be used. Check the browser's microphone permission."
    );
  });

  it('does not show retries, server text or voice-reply errors', () => {
    const agent = withNotifications();
    agent.emitError({ code: 'transcription-retrying', message: 'retrying' });
    agent.emitError({ code: 'transcription-error', message: 'server said something' });
    agent.emitError({ code: 'tts-failed', message: 'Voice reply failed' });
    agent.emitError({ message: 'no code' });
    expect(show).not.toHaveBeenCalled();
  });

  it('maps every shown code to a fixed "Dictation is unavailable" text', () => {
    for (const code of ['transcription-failed', 'transcription-not-configured', 'browser-speech-unsupported', 'audio-setup-failed', 'mic-denied']) {
      expect(OHIFAssistantService.dictationUnavailableMessage(code)).toMatch(/^Dictation is unavailable/);
    }
    expect(OHIFAssistantService.dictationUnavailableMessage('toString')).toBeNull();
    expect(OHIFAssistantService.dictationUnavailableMessage('transcription-error')).toBeNull();
  });
});

describe('OHIFAssistantService sends the study context once per session', () => {
  const services = servicesManager.services as any;
  const instance = {
    PatientName: 'DOE^JANE',
    PatientID: 'MRN-0001',
    PatientBirthDate: '19700101',
    StudyDate: '20261201',
    AccessionNumber: 'ACC-9',
    InstitutionName: 'Synthetic Hospital',
    ReferringPhysicianName: 'WHO^DR',
    PatientAge: '054Y',
    PatientSex: 'F',
    Modality: 'CT',
    StudyDescription: 'CT CHEST WITH CONTRAST',
    BodyPartExamined: 'CHEST',
    ContrastBolusAgent: 'Iohexol',
    ReasonForTheRequestedProcedure: 'Cough',
  };
  const set = (SeriesDescription: string, uid = '1.2.3') => ({ StudyInstanceUID: uid, SeriesDescription, instances: [instance] });

  beforeEach(() => {
    sessionStorage.setItem('_radt', 't');
    setUrl('?StudyInstanceUIDs=1.2.3');
    services.assistantStateService.publishActiveSessionChanged = jest.fn();
    (global.fetch as jest.Mock).mockImplementation(async (url: string) =>
      url.endsWith('/sessions') ? { ok: true, json: async () => ({ sessionId: 's-1', reportId: 'r-1' }) } : { ok: true, status: 204, json: async () => ({}) }
    );
  });
  afterEach(() => {
    delete services.displaySetService;
  });

  const contextCalls = () => (global.fetch as jest.Mock).mock.calls.filter(([url]) => String(url).includes('/StructuredReport/StudyContext?'));

  it('posts the whitelisted header values (with the birth date and study date) with the new session, and never the name, MRN or other identifiers', async () => {
    services.displaySetService = { getActiveDisplaySets: () => [set('Axial 1mm'), set('Coronal'), set('Axial 1mm'), set('Other study', '9.9')] };
    await make().createAndStartNewSession();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(contextCalls()).toHaveLength(1);
    const [url, init] = contextCalls()[0];
    expect(url).toBe('https://api.example/api/StructuredReport/StudyContext?session=s-1&structuredReportId=r-1');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({
      fields: {
        patientAge: '054Y',
        patientSex: 'F',
        patientBirthDate: '19700101',
        studyDate: '20261201',
        modality: 'CT',
        studyDescription: 'CT CHEST WITH CONTRAST',
        seriesDescriptions: ['Axial 1mm', 'Coronal'],
        series: [
          { modality: 'CT', description: 'Axial 1mm' },
          { modality: 'CT', description: 'Coronal' },
        ],
        bodyPart: 'CHEST',
        contrast: 'Iohexol',
        indication: 'Cough',
      },
    });
    expect(init.body).not.toMatch(/DOE|JANE|MRN-0001|ACC-9|Synthetic Hospital|WHO\^DR/);
  });

  it('has the Reporting panel read the report again after the study context is saved, and not when the save fails', async () => {
    services.displaySetService = { getActiveDisplaySets: () => [set('Axial')] };
    const reloadItems = jest.fn().mockResolvedValue(undefined);
    services.reportingDataService = { reloadItems };
    try {
      await make().createAndStartNewSession();
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(contextCalls()).toHaveLength(1);
      expect(reloadItems).toHaveBeenCalledTimes(1);

      reloadItems.mockClear();
      (global.fetch as jest.Mock).mockImplementation(async (url: string) =>
        url.endsWith('/sessions') ? { ok: true, json: async () => ({ sessionId: 's-2', reportId: 'r-2' }) } : { ok: false, status: 500, json: async () => ({}) }
      );
      await make().createAndStartNewSession();
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(contextCalls().length).toBeGreaterThan(1);
      expect(reloadItems).not.toHaveBeenCalled();
    } finally {
      delete services.reportingDataService;
    }
  });

  it('still sends when the Reporting panel cannot reload (the call throws)', async () => {
    services.displaySetService = { getActiveDisplaySets: () => [set('Axial')] };
    services.reportingDataService = {
      reloadItems: () => {
        throw new Error('not ready');
      },
    };
    try {
      await expect(make().createAndStartNewSession()).resolves.not.toThrow();
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(contextCalls()).toHaveLength(1);
    } finally {
      delete services.reportingDataService;
    }
  });

  it('sends it once for a session, also when the session is selected again', async () => {
    services.displaySetService = { getActiveDisplaySets: () => [set('Axial')] };
    const service = make();
    (global.fetch as jest.Mock).mockImplementation(async (url: string) =>
      String(url).includes('/messages') || String(url).includes('/sessions/') ? { ok: true, json: async () => [] } : { ok: true, status: 204, json: async () => ({}) }
    );
    await service.selectSession('s-7', 'r-7');
    await service.selectSession('s-7', 'r-7');
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(contextCalls()).toHaveLength(1);
    expect(new URL(contextCalls()[0][0]).searchParams.get('session')).toBe('s-7');
    expect(new URL(contextCalls()[0][0]).searchParams.get('structuredReportId')).toBe('r-7');
  });

  it('sends nothing while the session has no report, since the study context belongs to the report', async () => {
    services.displaySetService = { getActiveDisplaySets: () => [set('Axial')] };
    (global.fetch as jest.Mock).mockImplementation(async (url: string) =>
      url.endsWith('/sessions') ? { ok: true, json: async () => ({ sessionId: 's-9' }) } : { ok: true, status: 204, json: async () => ({}) }
    );
    await make().createAndStartNewSession();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(contextCalls()).toHaveLength(0);
  });

  it('sends it once the report id arrives later in the same session', async () => {
    services.displaySetService = { getActiveDisplaySets: () => [set('Axial')] };
    (global.fetch as jest.Mock).mockImplementation(async (url: string) =>
      url.endsWith('/sessions')
        ? { ok: true, json: async () => ({ sessionId: 's-9' }) }
        : String(url).includes('/messages') || String(url).includes('/sessions/')
          ? { ok: true, json: async () => [] }
          : { ok: true, status: 204, json: async () => ({}) }
    );
    const service = make();
    await service.createAndStartNewSession();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(contextCalls()).toHaveLength(0);

    await service.selectSession('s-9', 'r-9');
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(contextCalls()).toHaveLength(1);
    const url = new URL(contextCalls()[0][0]);
    expect([url.searchParams.get('session'), url.searchParams.get('structuredReportId')]).toEqual(['s-9', 'r-9']);

    await service.selectSession('s-9', 'r-9');
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(contextCalls()).toHaveLength(1);
  });

  it('sends to the report that arrives while the first send is still waiting', async () => {
    services.displaySetService = { getActiveDisplaySets: () => [set('Axial')] };
    (global.fetch as jest.Mock).mockImplementation(async (url: string) =>
      url.endsWith('/sessions')
        ? { ok: true, json: async () => ({ sessionId: 's-10' }) }
        : String(url).includes('/messages') || String(url).includes('/sessions/')
          ? { ok: true, json: async () => [] }
          : { ok: true, status: 204, json: async () => ({}) }
    );
    const service = make();
    await service.createAndStartNewSession();
    await service.selectSession('s-10', 'r-10');
    await new Promise(resolve => setTimeout(resolve, 0));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(contextCalls()).toHaveLength(1);
    expect(new URL(contextCalls()[0][0]).searchParams.get('structuredReportId')).toBe('r-10');
  });

  it('lists the series of the only loaded study when its UID differs from the URL one', async () => {
    services.displaySetService = { getActiveDisplaySets: () => [set('Axial', '4.5.6'), set('Sagittal', '4.5.6')] };
    await make().createAndStartNewSession();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(contextCalls()).toHaveLength(1);
    expect(JSON.parse(contextCalls()[0][1].body).fields).toMatchObject({ modality: 'CT', seriesDescriptions: ['Axial', 'Sagittal'] });
  });

  it('sends nothing when the study has none of the fields, and the session still opens when sending fails', async () => {
    services.displaySetService = { getActiveDisplaySets: () => [{ StudyInstanceUID: '1.2.3', instances: [{ PatientName: 'DOE^JANE' }] }] };
    await make().createAndStartNewSession();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(contextCalls()).toHaveLength(0);

    services.displaySetService = { getActiveDisplaySets: () => [set('Axial')] };
    (global.fetch as jest.Mock).mockImplementation(async (url: string) => {
      if (String(url).includes('/StudyContext')) {
        throw new TypeError('network down');
      }
      return url.endsWith('/sessions') ? { ok: true, json: async () => ({ sessionId: 's-2', reportId: 'r-2' }) } : { ok: true, json: async () => ({}) };
    });
    await expect(make().createAndStartNewSession()).resolves.toMatchObject({ sessionId: 's-2' });
  });
});

describe('OHIFAssistantService puts the confirmed order\'s exam reason in the study context', () => {
  const services = servicesManager.services as any;
  const instance = { PatientAge: '054Y', Modality: 'CT', ReasonForTheRequestedProcedure: 'Cough' };
  const set = { StudyInstanceUID: '1.2.3', SeriesDescription: 'Axial', instances: [instance] };

  let nextReport = 'r-1';
  beforeEach(() => {
    sessionStorage.setItem('_radt', 't');
    setUrl('?StudyInstanceUIDs=1.2.3');
    nextReport = 'r-1';
    services.assistantStateService.publishActiveSessionChanged = jest.fn();
    services.displaySetService = { getActiveDisplaySets: () => [set] };
    (global.fetch as jest.Mock).mockImplementation(async (url: string) =>
      url.endsWith('/sessions')
        ? { ok: true, json: async () => ({ sessionId: `s-${nextReport}`, reportId: nextReport }) }
        : { ok: true, status: 204, json: async () => ({}) }
    );
  });
  afterEach(() => {
    delete services.displaySetService;
  });

  const contextCalls = () => (global.fetch as jest.Mock).mock.calls.filter(([url]) => String(url).includes('/StructuredReport/StudyContext?'));
  const indications = () => contextCalls().map(([, init]) => JSON.parse(init.body).fields.indication);
  const settle = () => new Promise(resolve => setTimeout(resolve, 0));

  it('sends the DICOM context again to the session of that report when its order reason changes; the server merges the order', async () => {
    const service = make();
    await service.createAndStartNewSession();
    await settle();
    expect(indications()).toEqual(['Cough']);

    service.setOrderIndication('Fictional abdominal pain', 'r-1');
    await settle();
    expect(indications()).toEqual(['Cough', 'Cough']);

    service.setOrderIndication('Fictional abdominal pain', 'r-1');
    await settle();
    expect(contextCalls()).toHaveLength(2);

    service.setOrderIndication(null, 'r-1');
    await settle();
    expect(indications()).toEqual(['Cough', 'Cough', 'Cough']);
    expect(contextCalls().map(([, init]) => String(init.body)).join()).not.toContain('abdominal');
  });

  it('never gives one report\'s reason to another report\'s session', async () => {
    const service = make();
    await service.createAndStartNewSession();
    await settle();
    service.setOrderIndication('Fictional reason of report one', 'r-1');
    await settle();
    expect(contextCalls()).toHaveLength(2);

    // A new session (and report) opens before the Reporting panel has cleared anything.
    nextReport = 'r-2';
    await service.createAndStartNewSession();
    await settle();
    expect(indications().at(-1)).toBe('Cough');
    expect(JSON.stringify(contextCalls().at(-1)![1].body)).not.toContain('report one');

    // A reason that names some other report changes nothing for this session.
    const before = contextCalls().length;
    service.setOrderIndication('Fictional reason of report one', 'r-1');
    await settle();
    expect(contextCalls()).toHaveLength(before);
  });

  it('lets the latest context win when sends overlap, whatever order the replies come in', async () => {
    let release!: () => void;
    const first = new Promise<void>(resolve => (release = resolve));
    let n = 0;
    (global.fetch as jest.Mock).mockImplementation(async (url: string) => {
      if (url.endsWith('/sessions')) {
        return { ok: true, json: async () => ({ sessionId: 's-r-1', reportId: 'r-1' }) };
      }
      if (url.includes('/StructuredReport/StudyContext') && n++ === 0) {
        await first;
      }
      return { ok: true, status: 204, json: async () => ({}) };
    });
    const service = make();
    await service.createAndStartNewSession();
    await settle();
    service.setOrderIndication('Fictional reason A', 'r-1');
    service.setOrderIndication('Fictional reason B', 'r-1');
    await settle();
    expect(contextCalls()).toHaveLength(1); // the first is still in flight; the others wait behind it
    release();
    await settle();
    await settle();

    expect(indications()).toEqual(['Cough', 'Cough']); // A was dropped: B's send carries the newest values
  });

  it('does not mark the context as sent for good when the newest send fails', async () => {
    const service = make();
    await service.createAndStartNewSession();
    await settle();
    (global.fetch as jest.Mock).mockImplementation(async () => {
      throw new TypeError('network down');
    });
    service.setOrderIndication('Fictional reason', 'r-1');
    await settle();
    (global.fetch as jest.Mock).mockImplementation(async () => ({ ok: true, status: 204, json: async () => ({}) }));
    const before = contextCalls().length;
    service.setOrderIndication('Fictional reason two', 'r-1');
    await settle();
    expect(contextCalls().length).toBe(before + 1);
    expect(indications().at(-1)).toBe('Cough');
  });
});

describe('OHIFAssistantService names a new session after its study', () => {
  const services = servicesManager.services as any;
  const study = (uid: string, PatientName: string) => ({
    StudyInstanceUID: uid,
    instances: [{ PatientName, StudyDescription: 'CT CHEST', StudyDate: '20260302' }],
  });

  beforeEach(() => {
    sessionStorage.setItem('_radt', 't');
    setUrl('?StudyInstanceUIDs=1.2.3');
    services.assistantStateService.publishActiveSessionChanged = jest.fn();
    (global.fetch as jest.Mock).mockImplementation(async (url: string) =>
      url.endsWith('/sessions') ? { ok: true, json: async () => ({ sessionId: 's-1', reportId: 'r-1' }) } : { ok: true, json: async () => ({}) }
    );
  });
  afterEach(() => {
    delete services.displaySetService;
  });

  const nameCalls = () => (global.fetch as jest.Mock).mock.calls.filter(([url]) => String(url).endsWith('/name'));

  it('puts patient, study description and date on the session it just created', async () => {
    services.displaySetService = { getActiveDisplaySets: () => [study('9.9', 'ROE^ANN'), study('1.2.3', 'DOE^JANE')] };
    await expect(make().createAndStartNewSession()).resolves.toMatchObject({ sessionId: 's-1' });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(nameCalls()).toHaveLength(1);
    const [url, init] = nameCalls()[0];
    expect(url).toBe('https://api.example/api/sessions/s-1/name');
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body)).toEqual({ name: 'DOE, JANE · CT CHEST · 2026-03-02' });
  });

  it('never names it after another study when several are loaded and none matches', async () => {
    services.displaySetService = { getActiveDisplaySets: () => [study('9.9', 'ROE^ANN'), study('8.8', 'POE^AL')] };
    await make().createAndStartNewSession();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(nameCalls()).toHaveLength(0);
  });

  it('still opens the session when naming it fails', async () => {
    services.displaySetService = { getActiveDisplaySets: () => [study('1.2.3', 'DOE^JANE')] };
    (global.fetch as jest.Mock).mockImplementation(async (url: string) => {
      if (url.endsWith('/name')) {
        throw new Error('offline');
      }
      return { ok: true, json: async () => ({ sessionId: 's-2' }) };
    });
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await expect(make().createAndStartNewSession()).resolves.toMatchObject({ sessionId: 's-2' });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(services.assistantStateService.publishActiveSessionChanged).toHaveBeenCalledWith('s-2', []);
  });
});

describe('OHIFAssistantService keeps one session per study', () => {
  const services = servicesManager.services as any;
  // Sessions on the server, by clientId (the StudyInstanceUID), as GET /sessions?clientId= filters them.
  let server: Record<string, any[]>;
  let created: number;

  beforeEach(() => {
    sessionStorage.setItem('_radt', 't');
    services.assistantStateService.publishActiveSessionChanged = jest.fn();
    server = {};
    created = 0;
    (global.fetch as jest.Mock).mockImplementation(async (url: string, init: any = {}) => {
      const u = new URL(url);
      if (u.pathname.endsWith('/sessions') && init.method === 'GET') {
        return { ok: true, json: async () => server[u.searchParams.get('clientId') ?? ''] ?? [] };
      }
      if (u.pathname.endsWith('/sessions') && init.method === 'POST') {
        const { clientId } = JSON.parse(init.body);
        const entry = { clientId, sessionId: `new-${++created}`, createdAt: '2026-11-01T12:00:00Z' };
        (server[clientId] ??= []).push(entry);
        return { ok: true, json: async () => ({ sessionId: entry.sessionId, reportId: `r-${entry.sessionId}` }) };
      }
      return { ok: true, json: async () => ({ messages: [] }) };
    });
  });

  const posted = () =>
    (global.fetch as jest.Mock).mock.calls
      .filter(([url, init]) => String(url).endsWith('/sessions') && init?.method === 'POST')
      .map(([, init]) => JSON.parse(init.body).clientId);

  it("resumes the second study's own session, not the first study's, when the page is not reloaded", async () => {
    server['2.2'] = [{ clientId: '2.2', sessionId: 'b-old', createdAt: '2026-10-01T00:00:00Z' },
      { clientId: '2.2', sessionId: 'b-latest', createdAt: '2026-10-30T00:00:00Z' }];
    setUrl('?StudyInstanceUIDs=1.1');
    const svc = make();
    await expect(svc.ensureSession()).resolves.toBe(true);
    expect(svc.getSessionId()).toBe('new-1');

    setUrl('?StudyInstanceUIDs=2.2');
    await expect(svc.ensureSession()).resolves.toBe(true);
    expect(svc.getSessionId()).toBe('b-latest');
    expect(posted()).toEqual(['1.1']);
  });

  it('creates a session for a study that has none, and resumes it when that study is opened again', async () => {
    setUrl('#StudyInstanceUIDs=1.1&_radt=t');
    const svc = make();
    await svc.ensureSession();
    expect(svc.getSessionId()).toBe('new-1');

    setUrl('#StudyInstanceUIDs=2.2');
    await svc.ensureSession();
    expect(svc.getSessionId()).toBe('new-2');
    expect(posted()).toEqual(['1.1', '2.2']);

    setUrl('#StudyInstanceUIDs=1.1');
    await svc.ensureSession();
    expect(svc.getSessionId()).toBe('new-1');
    expect(posted()).toEqual(['1.1', '2.2']);
  });

  it('keeps the open session while the same study stays open', async () => {
    setUrl('?StudyInstanceUIDs=1.1');
    const svc = make();
    await svc.ensureSession();
    await svc.ensureSession();
    expect(svc.forgetSessionOfOtherStudy()).toBe(false);
    expect(svc.getSessionId()).toBe('new-1');
    expect(posted()).toEqual(['1.1']);
  });

  it("the chat panel's resume (list fetched for the new study) replaces the other study's session", async () => {
    setUrl('?StudyInstanceUIDs=1.1');
    const svc = make();
    await svc.createAndStartNewSession();
    setUrl('?StudyInstanceUIDs=2.2');
    const list = [{ clientId: '2.2', sessionId: 'b-1', createdAt: '2026-10-30T00:00:00Z' }];
    await svc.resumeLatestSessionIfNeeded(list, '2.2');
    expect(svc.getSessionId()).toBe('b-1');
  });

  describe('a prior in the active viewport', () => {
    const grid = services.viewportGridService;
    afterEach(() => {
      services.viewportGridService = grid;
      delete services.displaySetService;
    });
    const showInActiveViewport = (studyInstanceUID: string) => {
      services.viewportGridService = {
        getState: () => ({ viewports: new Map([['vp', { displaySetInstanceUIDs: ['ds'] }]]), activeViewportId: 'vp' }),
      };
      services.displaySetService = { getDisplaySetByUID: () => ({ StudyInstanceUID: studyInstanceUID }), getActiveDisplaySets: () => [] };
    };

    it("keeps the opened study's session when Generate runs with a prior active", async () => {
      setUrl('#StudyInstanceUIDs=1.1');
      const svc = make();
      await svc.ensureSession();
      showInActiveViewport('9.9');
      await svc.ensureSession();
      expect(svc.getSessionId()).toBe('new-1');
      expect(svc.getClientId()).toBe('1.1');
      expect(posted()).toEqual(['1.1']);
    });

    it('uses the viewport study only when the address names none', async () => {
      setUrl('');
      showInActiveViewport('9.9');
      expect(make().getClientId()).toBe('9.9');
    });
  });

  it('does not adopt a session that finished opening after another study was opened', async () => {
    setUrl('?StudyInstanceUIDs=1.1');
    const svc = make();
    const pending = svc.ensureSession();
    setUrl('?StudyInstanceUIDs=2.2');
    await pending;
    expect(svc.getSessionId()).toBeNull();
    await svc.ensureSession();
    expect(posted()).toEqual(['2.2']);
    expect(svc.getSessionId()).toBe(server['2.2'][0].sessionId);
  });

  it("sends a chat message to the new study's session, never the one let go", async () => {
    setUrl('?StudyInstanceUIDs=1.1');
    const svc = make();
    await svc.ensureSession();
    const agent = svc.getAgent();
    const sessionOfMessage: string[] = [];
    let agentSession = '';
    agent.setSession = (id: string) => (agentSession = id);
    agent.addMessage = () => sessionOfMessage.push(agentSession);

    setUrl('?StudyInstanceUIDs=2.2');
    svc.addMessage('hello', false);
    await new Promise(resolve => setTimeout(resolve, 0));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(sessionOfMessage).toEqual(['new-2']);
    expect(services.assistantStateService.publishActiveSessionChanged).toHaveBeenCalledWith(null, []);
  });

  it('does not let a session go when the study is unknown', async () => {
    setUrl('?StudyInstanceUIDs=1.1');
    const svc = make();
    await svc.ensureSession();
    setUrl('');
    expect(svc.forgetSessionOfOtherStudy()).toBe(false);
    expect(svc.getSessionId()).toBe('new-1');
  });
});


describe('OHIFAssistantService spoken turns in the Assistant chat', () => {
  const services = servicesManager.services as any;
  const userBubbles = () => services.assistantStateService.publishUserMessage.mock.calls.map((call: any[]) => call[0]);
  const TEXT = 'compare the prior study';

  beforeEach(() => {
    sessionStorage.setItem('_radt', 't');
    services.assistantStateService.publishUserMessage.mockClear();
    services.assistantStateService.publishAiMessage.mockClear();
  });

  function sessionsApi() {
    let n = 0;
    (global.fetch as jest.Mock).mockImplementation(async (url: string, init: any = {}) => {
      const path = new URL(url).pathname;
      if (path.endsWith('/sessions') && init.method === 'POST') {
        const sessionId = `s-${++n}`;
        return { ok: true, json: async () => ({ sessionId, reportId: `r-${sessionId}` }) };
      }
      if (path.endsWith('/sessions') && init.method === 'GET') {
        return { ok: true, json: async () => [] };
      }
      return { ok: true, json: async () => ({ messages: [] }) };
    });
    const state = services.assistantStateService;
    const notify = state.publishActiveSessionChanged;
    state.publishActiveSessionChanged = jest.fn((sessionId: string | null, messages: any[]) => {
      notify(sessionId, messages);
    });
  }

  function arm(svc: OHIFAssistantService) {
    sessionStorage.setItem('_radt', 't');
    const agent = svc.getAgent();
    svc.startListening();
    return agent;
  }

  it('shows a spoken bubble after a normal start', async () => {
    sessionsApi();
    setUrl('?StudyInstanceUIDs=1.2.3');
    const svc = make();
    await svc.ensureSession();
    const agent = svc.getAgent();
    expect(agent.getState()).toMatchObject({ isListening: false });
    expect(agent.isListening).toBeUndefined();
    svc.startListening();
    expect(agent.getState().isListening).toBe(true);
    agent.emitRecognition({ transcript: TEXT, timestamp: Date.now() });
    expect(userBubbles()).toEqual([TEXT]);
  });

  it('stays disarmed when getState is missing or isListening is not a boolean', async () => {
    sessionsApi();
    setUrl('?StudyInstanceUIDs=1.2.3');
    const svc = make();
    await svc.ensureSession();
    const agent = svc.getAgent();
    agent.getState = () => ({ isListening: 'yes' });
    svc.startListening();
    agent.emitRecognition({ transcript: TEXT, timestamp: Date.now() });
    expect(userBubbles()).toEqual([]);
    agent.getState = undefined;
    svc.stopListening();
    svc.startListening();
    agent.emitRecognition({ transcript: TEXT, timestamp: Date.now() + 1000 });
    expect(userBubbles()).toEqual([]);
  });

  it('rebounds the dictation socket on a study switch: mic stays on, the service clears the draft and rebinds, the package drops stale events from A\'s socket, new speech lands on B', async () => {
    sessionsApi();
    setUrl('?StudyInstanceUIDs=1.1');
    const svc = make();
    await svc.ensureSession();
    const agent = arm(svc);
    agent.emitRecognition({ transcript: TEXT, timestamp: Date.now() });
    expect(userBubbles()).toEqual([TEXT]);
    const sessionA = svc.getSessionId();
    const genA = agent.transportGeneration;

    setUrl('?StudyInstanceUIDs=2.2');
    await svc.ensureSession();
    expect(svc.getSessionId()).not.toBe(sessionA);
    expect(agent.getState().isListening).toBe(true);
    expect(agent.sessionId).toBe(svc.getSessionId());
    expect(agent.transportGeneration).toBe(genA + 1);
    expect(agent.maxLiveStreams).toBe(1);
    expect(agent.liveStreams).toBe(1);
    agent.emitRecognition({ transcript: TEXT, timestamp: Date.now() }, genA);
    expect(userBubbles()).toEqual([TEXT]); // the package drops a stale event from the old socket
    agent.emitRecognition({ transcript: 'describe the lesion', timestamp: Date.now() });
    expect(userBubbles()).toEqual([TEXT, 'describe the lesion']);

    setUrl('?StudyInstanceUIDs=1.1');
    expect(svc.forgetSessionOfOtherStudy()).toBe(true);
    const genB = agent.transportGeneration;
    const createdA = await svc.createAndStartNewSession();
    expect(createdA?.sessionId).not.toBe(sessionA);
    expect(agent.getState().isListening).toBe(true);
    expect(agent.transportGeneration).toBe(genB + 1);
    agent.emitRecognition({ transcript: TEXT, timestamp: Date.now() }, genB);
    expect(userBubbles()).toEqual([TEXT, 'describe the lesion']);
    agent.emitRecognition({ transcript: TEXT, timestamp: Date.now() });
    expect(userBubbles()).toEqual([TEXT, 'describe the lesion', TEXT]);
  });

  it('opens a session first when listening starts before a session existed, then listens bound to it', async () => {
    sessionsApi();
    setUrl('?StudyInstanceUIDs=1.1');
    const svc = make();
    const agent = arm(svc);
    // Recognition waits for the session, so it opens once, already bound to it.
    expect(agent.transportGeneration).toBe(0);
    await svc.ensureSession();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(agent.getState().isListening).toBe(true);
    expect(agent.transportGeneration).toBe(1);
    expect(agent.sessionId).toBe(svc.getSessionId());
    agent.emitRecognition({ transcript: TEXT, timestamp: Date.now() });
    expect(userBubbles()).toEqual([TEXT]);
  });

  it('ignores an empty final and shows a browser-fallback timeStamp', async () => {
    sessionsApi();
    setUrl('?StudyInstanceUIDs=1.2.3');
    const svc = make();
    await svc.ensureSession();
    const agent = arm(svc);
    agent.emitRecognition({ transcript: '', timestamp: 5000 });
    agent.emitRecognition({ transcript: '   \n\t', timestamp: 5001 });
    agent.emitRecognition({ transcript: TEXT, timestamp: 5000 });
    agent.emitRecognition({ transcript: TEXT, timestamp: 5000 });
    agent.emitRecognition({ transcript: TEXT, timestamp: 5050 });
    expect(userBubbles()).toEqual([TEXT]);
    agent.emitRecognition({ transcript: TEXT, timestamp: 7000 });
    expect(userBubbles()).toEqual([TEXT, TEXT]);
  });

  it('shows the same words again after a reply and after typed input', async () => {
    sessionsApi();
    setUrl('?StudyInstanceUIDs=1.2.3');
    const svc = make();
    await svc.ensureSession();
    const agent = arm(svc);
    const t = 5000;
    agent.emitRecognition({ transcript: TEXT, timestamp: t });
    agent.emitRecognition({ transcript: TEXT, timestamp: t + 50 });
    expect(userBubbles()).toEqual([TEXT]);

    agent.emitResult({ result: 'No change on the prior.' });
    agent.emitRecognition({ transcript: TEXT, timestamp: t + 60 });
    expect(userBubbles()).toEqual([TEXT, TEXT]);
    expect(services.assistantStateService.publishAiMessage).toHaveBeenCalledWith('No change on the prior.');

    agent.emitRecognition({ transcript: TEXT, timestamp: t + 80 });
    expect(userBubbles()).toEqual([TEXT, TEXT]);
    svc.addMessage('note the measurement');
    agent.emitRecognition({ transcript: TEXT, timestamp: t + 90 });
    expect(userBubbles()).toEqual([TEXT, TEXT, TEXT]);
    expect(agent.addMessage).toBeDefined();
    const add = jest.spyOn(agent, 'addMessage');
    svc.addMessage('note the measurement');
    expect(add).toHaveBeenCalledWith('note the measurement', true);
  });

  it('an A→B→C switch keeps the mic on and shows no error when B’s session is still being created', async () => {
    sessionsApi();
    const show = jest.fn();
    (servicesManager.services as any).uiNotificationService = { show };

    let releaseC: () => void = () => {};
    const holdC = new Promise<void>((resolve) => { releaseC = resolve; });
    const inner = (global.fetch as jest.Mock).getMockImplementation()!;
    (global.fetch as jest.Mock).mockImplementation(async (url: string, init: any = {}) => {
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : null;
      if (init.method === 'POST' && body?.clientId === '3.3') {
        await holdC;
      }
      return inner(url, init);
    });

    setUrl('?StudyInstanceUIDs=1.1');
    const svc = make();
    await svc.ensureSession();
    const agent = arm(svc);
    expect(agent.getState().isListening).toBe(true);

    let pendingC: Promise<boolean> | undefined;
    const state = services.assistantStateService;
    const prev = state.publishActiveSessionChanged;
    state.publishActiveSessionChanged = jest.fn((sessionId: string | null, messages: any[]) => {
      prev(sessionId, messages);
      if (sessionId && svc.getClientId() === '2.2' && !pendingC) {
        setUrl('?StudyInstanceUIDs=3.3');
        pendingC = svc.ensureSession();
      }
    });

    setUrl('?StudyInstanceUIDs=2.2');
    await svc.ensureSession();
    expect(pendingC).toBeDefined();
    expect(svc.getSessionId()).toBeNull();
    expect(agent.getState().isListening).toBe(true);
    expect(show).not.toHaveBeenCalled();

    releaseC();
    await pendingC;
    expect(svc.getClientId()).toBe('3.3');
    expect(svc.getSessionId()).toBeTruthy();
    expect(agent.getState().isListening).toBe(true);
    expect(agent.sessionId).toBe(svc.getSessionId());
    expect(show).not.toHaveBeenCalled();
    delete (servicesManager.services as any).uiNotificationService;
  });

  it('a failed reconnect on switch turns the mic off and shows the usual error', async () => {
    sessionsApi();
    setUrl('?StudyInstanceUIDs=1.1');
    const show = jest.fn();
    (servicesManager.services as any).uiNotificationService = { show };
    const svc = make();
    await svc.ensureSession();
    const agent = arm(svc);
    agent.failNextStart = true;
    setUrl('?StudyInstanceUIDs=2.2');
    await svc.ensureSession();
    // The package fails after startListening returns: wait for that async failure.
    await agent.pendingFailure;
    expect(agent.getState().isListening).toBe(false);
    expect(agent.getState().micState).toBe('error');
    expect(agent.liveStreams).toBe(0);
    expect(show).toHaveBeenCalledWith(expect.objectContaining({
      type: 'error',
      message: expect.stringMatching(/Dictation is unavailable/),
    }));
    delete (servicesManager.services as any).uiNotificationService;
  });

  it('does not open two mic streams or call getUserMedia from the host on a switch', async () => {
    const gum = jest.fn();
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: gum },
    });
    sessionsApi();
    setUrl('?StudyInstanceUIDs=1.1');
    const svc = make();
    await svc.ensureSession();
    const agent = arm(svc);
    setUrl('?StudyInstanceUIDs=2.2');
    await svc.ensureSession();
    expect(agent.getState().isListening).toBe(true);
    expect(agent.maxLiveStreams).toBe(1);
    expect(agent.liveStreams).toBe(1);
    expect(agent.getUserMediaCalls).toBe(2); // initial start + one reconnect, never concurrent
    expect(gum).not.toHaveBeenCalled();
    expect(created).toHaveLength(1);
  });

  it('still takes a reply when the client has no onRecognitionResult', () => {
    control.omitRecognition = true;
    sessionStorage.setItem('_radt', 't');
    const svc = make();
    const agent = svc.getAgent();
    expect(agent.onRecognitionResult).toBeUndefined();
    expect(() => agent.emitRecognition({ transcript: TEXT, timestamp: 5000 })).not.toThrow();
    agent.emitResult({ result: 'No change on the prior.' });
    expect(services.assistantStateService.publishUserMessage).not.toHaveBeenCalled();
    expect(services.assistantStateService.publishAiMessage).toHaveBeenCalledWith('No change on the prior.');
  });
});

describe('model input matches main', () => {
  const repo = require('path').resolve(__dirname, '../../../..');
  const file = 'extensions/ohif-assistant-extension/src/services/OHIFAssistantService/OHIFAssistantService.ts';

  function sourceOf(ref: string): string {
    if (ref === 'HEAD') {
      return require('fs').readFileSync(require('path').join(repo, file), 'utf8');
    }
    return require('child_process').execSync(`git show ${ref}:${file}`, { cwd: repo, encoding: 'utf8' });
  }

  function method(source: string, name: string): string {
    const signature = new RegExp(`\\n([ \\t]*(?:public |private )?(?:async )?${name}\\s*\\()`);
    const found = signature.exec(source);
    if (!found || found.index == null) {
      throw new Error(`missing ${name}`);
    }
    const start = found.index + 1;
    const open = source.indexOf('{', start);
    let depth = 0;
    for (let i = open; i < source.length; i++) {
      if (source[i] === '{') depth++;
      else if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
    }
    throw new Error(`unclosed ${name}`);
  }

  it('keeps session handling, error wiring, and message helpers', () => {
    const head = sourceOf('HEAD');
    // Session create, ensureSession, selectSession and _handleAgentError go through
    // viewerAuth (401 refresh / expired message) and are covered by the 401 tests below.
    const error = 'agent.onError?.((error: any) => this._handleAgentError(error));';
    expect(head).toContain('payload?.failed');
    expect(head).toContain('ASSISTANT_TURN_FAILED');
    expect(head).toContain('Updated the report.');
    expect(head).toContain(error);

    const headAdd = method(head, 'addMessage');
    expect(headAdd).toContain('if (this._viewerHidden && !this._assistantAgentInstance)');
    expect(headAdd).toContain('this._assistantAgent.addMessage(newMessage, fromAssistant)');
    const headListen = method(head, 'startListening');
    expect(headListen).toContain('this._assistantAgent?.startListening();');
    expect(headListen).not.toMatch(/stopListening|addMessage/);
  });

  it('still delivers a typed send, a study switch, and a reply the way main does', async () => {
    sessionStorage.setItem('_radt', 't');
    setUrl('?StudyInstanceUIDs=1.1');
    (global.fetch as jest.Mock).mockImplementation(async (url: string, init: any = {}) => {
      const path = new URL(url).pathname;
      if (path.endsWith('/sessions') && init.method === 'POST') {
        const clientId = JSON.parse(init.body).clientId;
        return { ok: true, json: async () => ({ sessionId: `s-${clientId}`, reportId: 'r' }) };
      }
      if (path.endsWith('/sessions')) return { ok: true, json: async () => [] };
      return { ok: true, json: async () => ({ messages: [] }) };
    });
    const state = servicesManager.services.assistantStateService as any;
    const notify = state.publishActiveSessionChanged;
    state.publishActiveSessionChanged = jest.fn((sessionId: string | null, messages: any[]) => {
      notify(sessionId, messages);
    });
    const svc = make();
    await svc.ensureSession();
    const agent = svc.getAgent();
    const stop = jest.spyOn(agent, 'stopListening');
    const add = jest.spyOn(agent, 'addMessage');
    const setSession = jest.spyOn(agent, 'setSession');

    setUrl('?StudyInstanceUIDs=2.2');
    await svc.ensureSession();
    expect(stop).not.toHaveBeenCalled();
    expect(setSession).toHaveBeenCalledWith('s-2.2');
    svc.addMessage('hello');
    expect(add).toHaveBeenCalledTimes(1);
    expect(add).toHaveBeenCalledWith('hello', true);
    agent.emitResult({ result: 'Reply.' });
    expect(state.publishAiMessage).toHaveBeenCalledWith('Reply.');
    const show = jest.fn();
    (servicesManager.services as any).uiNotificationService = { show };
    agent.emitError({ code: 'transcription-failed', message: 'library text' });
    expect(show).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Assistant',
      type: 'error',
    }));
    delete (servicesManager.services as any).uiNotificationService;
  });

  it('publishes a fixed message and ends the turn when onResult is failed', () => {
    sessionStorage.setItem('_radt', 't');
    setUrl('?StudyInstanceUIDs=1.1');
    const svc = make();
    const agent = svc.getAgent();
    const state = servicesManager.services.assistantStateService as any;
    state.publishAiMessage.mockClear();
    agent.emitResult({ result: '', toolCalls: 0, failed: true, errorCode: 'ChatCompletionFailed' });
    expect(state.publishAiMessage).toHaveBeenCalledWith(ASSISTANT_TURN_FAILED);
  });

  it('publishes Updated the report. on a successful tool-only turn, and skips an empty bubble otherwise', () => {
    sessionStorage.setItem('_radt', 't');
    setUrl('?StudyInstanceUIDs=1.1');
    const svc = make();
    const agent = svc.getAgent();
    const state = servicesManager.services.assistantStateService as any;
    state.publishAiMessage.mockClear();
    agent.emitResult({ result: '', toolCalls: 2, failed: false });
    expect(state.publishAiMessage).toHaveBeenCalledWith('Updated the report.');
    state.publishAiMessage.mockClear();
    agent.emitResult({ result: '', toolCalls: 0, failed: false });
    expect(state.publishAiMessage).toHaveBeenCalledWith('');
  });

  it('shows the fixed failure line when a tool throws and the turn has no text', () => {
    sessionStorage.setItem('_radt', 't');
    setUrl('?StudyInstanceUIDs=1.1');
    const svc = make();
    const agent = svc.getAgent();
    const state = servicesManager.services.assistantStateService as any;
    state.publishAiMessage.mockClear();
    agent.emitError({
      message: EXECUTION_ERROR_MESSAGE,
    });
    agent.emitResult({ result: '', toolCalls: 0, failed: false });
    expect(state.publishAiMessage).toHaveBeenCalledWith(ASSISTANT_TURN_FAILED);
  });

  it('does not treat a speech retry as a failed tool turn', () => {
    sessionStorage.setItem('_radt', 't');
    setUrl('?StudyInstanceUIDs=1.1');
    const svc = make();
    const agent = svc.getAgent();
    const state = servicesManager.services.assistantStateService as any;
    state.publishAiMessage.mockClear();
    agent.emitError({
      code: 'transcription-retrying',
      message: 'Dictation is retrying.',
      final: false,
    });
    agent.emitResult({ result: '', toolCalls: 0, failed: false });
    expect(state.publishAiMessage).toHaveBeenCalledWith('');
    expect(state.publishAiMessage).not.toHaveBeenCalledWith(ASSISTANT_TURN_FAILED);
  });
});

describe('OHIFAssistantService 401 refresh via viewerAuth', () => {
  const EXPIRED = 'Your session expired. Sign in again.';
  const show = jest.fn();

  function fakeViewerAuth(options: { token: string | null; refreshTo?: string | null }) {
    let current: string | null = options.token;
    const client = {
      getAccessToken: jest.fn(async () => current),
      handleUnauthorized: jest.fn(async (rejected?: string | null) => {
        if (options.refreshTo && options.refreshTo !== rejected) {
          current = options.refreshTo;
          return current;
        }
        current = null;
        return null;
      }),
      // Same contract as @hartren/auth fetch: no refresh when no bearer was sent.
      fetch: jest.fn(async (input: string, init: RequestInit = {}) => {
        const headers = new Headers(init.headers);
        const token = await client.getAccessToken();
        if (token) {
          headers.set('Authorization', `Bearer ${token}`);
        }
        const first = await (global.fetch as jest.Mock)(input, { ...init, headers });
        if (first.status !== 401 || !token) {
          return first;
        }
        const next = await client.handleUnauthorized(token);
        if (!next) {
          return first;
        }
        headers.set('Authorization', `Bearer ${next}`);
        return (global.fetch as jest.Mock)(input, { ...init, headers });
      }),
    };
    (window as any).hartrenViewerAuthClient = client;
    localStorage.setItem('_hartrent', 'stale-hartrent');
    window.config = { hartrenApiUrl: 'https://api.example/api', accessToken: async () => current };
    return client;
  }

  function sessionsFetch(handler: (auth: string | null, call: number, url: string, init: any) => any) {
    let call = 0;
    (global.fetch as jest.Mock).mockImplementation(async (url: string, init: any = {}) => {
      const headers = init.headers instanceof Headers ? init.headers : new Headers(init.headers);
      const auth = headers.get('Authorization');
      return handler(auth, ++call, url, init);
    });
  }

  beforeEach(() => {
    show.mockReset();
    (servicesManager.services as any).uiNotificationService = { show };
    setUrl('?StudyInstanceUIDs=1.1');
  });

  afterEach(() => {
    delete (servicesManager.services as any).uiNotificationService;
  });

  it('refreshes after a 401 and retries successfully', async () => {
    const auth = fakeViewerAuth({ token: 'expired-token', refreshTo: 'fresh-token' });
    sessionsFetch((header, call, url) => {
      if (String(url).includes('/sessions') && !String(url).includes('/name')) {
        if (header === 'Bearer expired-token') {
          return { status: 401, ok: false, json: async () => ({}) };
        }
        if (header === 'Bearer fresh-token') {
          return {
            status: 200,
            ok: true,
            json: async () => (String(url).includes('clientId') ? [] : { sessionId: 's-1', reportId: 'r-1' }),
          };
        }
      }
      return { status: 200, ok: true, json: async () => ({}) };
    });
    const svc = make();
    await expect(svc.ensureSession()).resolves.toBe(true);
    expect(svc.getSessionId()).toBe('s-1');
    expect(auth.handleUnauthorized).toHaveBeenCalled();
    expect(auth.getAccessToken).toHaveBeenCalled();
    expect(svc.getSessionError()).toBeNull();
  });

  it('maps a 401 that persists after a refresh to the expired-session message', async () => {
    fakeViewerAuth({ token: 'expired-token', refreshTo: null });
    sessionsFetch(() => ({ status: 401, ok: false, json: async () => ({}) }));
    const svc = make();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await expect(svc.ensureSession()).resolves.toBe(false);
    expect(svc.getSessionId()).toBeNull();
    expect(svc.getSessionError()).toBe(EXPIRED);
    expect(OHIFAssistantService.dictationUnavailableMessage('session-expired')).toBe(EXPIRED);

    const agent = svc.getAgent();
    agent.emitError({ code: 'transcription-failed', message: 'library or server text', final: true });
    expect(show).toHaveBeenCalledWith({ title: 'Assistant', message: EXPIRED, type: 'error' });
    expect(show.mock.calls[0][0].message).not.toMatch(/speech service could not be reached/);
  });

  it('offers Sign in with Hartren once a stored _hartrent token is refused, with one console hint', async () => {
    const popup = require('../../src/utils/popupSignIn');
    const install = jest.spyOn(popup, 'installPopupSignIn').mockReturnValue(null);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    localStorage.setItem('_hartrent', 'stale-hartrent');
    const svc = make();
    const agent = svc.getAgent();
    await expect(agent.options.onUnauthorized('stale-hartrent')).resolves.toBeNull();
    await agent.options.onUnauthorized('stale-hartrent');
    const hints = warn.mock.calls.filter(call => String(call[0]).includes('localStorage._hartrent was refused'));
    expect(hints).toHaveLength(1);
    expect(install).toHaveBeenCalledTimes(1);
    expect(install).toHaveBeenCalledWith(window, {}, { ignoreStoredToken: true });
  });

  it('does not touch the sign-in when a token that is not the stored _hartrent is refused', async () => {
    const popup = require('../../src/utils/popupSignIn');
    const install = jest.spyOn(popup, 'installPopupSignIn').mockReturnValue(null);
    sessionStorage.setItem('_radt', 'hand-off-token');
    const svc = make();
    await svc.getAgent().options.onUnauthorized('hand-off-token');
    expect(install).not.toHaveBeenCalled();
  });

  it('lets the refreshing getter win when _hartrent is also present', async () => {
    const auth = fakeViewerAuth({ token: 'getter-token' });
    const svc = make();
    await expect(svc.getAccessToken()).resolves.toBe('getter-token');
    expect(auth.getAccessToken).toHaveBeenCalled();
    expect(localStorage.getItem('_hartrent')).toBe('stale-hartrent');

    delete (window as any).hartrenViewerAuthClient;
    localStorage.setItem('_hartrent', 'stale-hartrent');
    window.config = { hartrenApiUrl: 'https://api.example/api', accessToken: async () => 'config-getter-token' };
    const svc2 = make();
    await expect(svc2.getAccessToken()).resolves.toBe('config-getter-token');
  });

  it('gives the speech WebSocket the fresh token from viewerAuth', async () => {
    let memory: string | null = null;
    const auth = fakeViewerAuth({ token: 'unused-initial' });
    auth.getAccessToken.mockImplementation(async () => {
      // After a reload there is no in-memory token: the first getAccessToken refreshes.
      if (!memory) {
        memory = 'fresh-ws-token';
      }
      return memory;
    });
    const svc = make();
    const agent = svc.getAgent();
    expect(agent).toBeTruthy();
    await expect(agent.options.getAccessToken()).resolves.toBe('fresh-ws-token');
    await expect(svc.getAccessToken()).resolves.toBe('fresh-ws-token');
    expect(agent.options.onUnauthorized).toEqual(expect.any(Function));
    auth.handleUnauthorized.mockResolvedValue('rotated-ws-token');
    await expect(agent.options.onUnauthorized('fresh-ws-token')).resolves.toBe('rotated-ws-token');
  });

  it('does not treat a 401 with no token as expired (tenant picker / signed-out stay visible)', async () => {
    const auth = fakeViewerAuth({ token: null });
    sessionsFetch(() => ({ status: 401, ok: false, json: async () => ({}) }));
    const svc = make();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(svc.ensureSession()).resolves.toBe(false);
    expect(svc.getSessionId()).toBeNull();
    expect(svc.getSessionError()).toBeNull();
    expect(auth.handleUnauthorized).not.toHaveBeenCalled();
    // The reporting prompt keeps the tenant picker / sign-in copy when sessionError is null.
  });

  it('does not override other dictation errors with the expired message', async () => {
    fakeViewerAuth({ token: 'expired-token', refreshTo: null });
    sessionsFetch(() => ({ status: 401, ok: false, json: async () => ({}) }));
    const svc = make();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await svc.ensureSession();
    expect(svc.getSessionError()).toBe(EXPIRED);
    svc.getAgent().emitError({ code: 'browser-speech-unsupported', message: 'library', final: true });
    expect(show).toHaveBeenCalledWith({
      title: 'Assistant',
      message: 'Dictation is unavailable in this browser.',
      type: 'error',
    });
  });

  it('re-asks the config.accessToken getter after a 401 when the global client is missing', async () => {
    delete (window as any).hartrenViewerAuthClient;
    delete (window as any).hartrenAuth;
    let calls = 0;
    window.config = {
      hartrenApiUrl: 'https://api.example/api',
      accessToken: jest.fn(async () => {
        calls += 1;
        return calls === 1 ? 'expired-token' : 'fresh-token';
      }),
    };
    sessionsFetch((header, _call, url) => {
      if (String(url).includes('/sessions') && !String(url).includes('/name')) {
        if (header === 'Bearer expired-token') {
          return { status: 401, ok: false, json: async () => ({}) };
        }
        if (header === 'Bearer fresh-token') {
          return {
            status: 200,
            ok: true,
            json: async () => (String(url).includes('clientId') ? [] : { sessionId: 's-1', reportId: 'r-1' }),
          };
        }
      }
      return { status: 200, ok: true, json: async () => ({}) };
    });
    const svc = make();
    await expect(svc.ensureSession()).resolves.toBe(true);
    expect(svc.getSessionId()).toBe('s-1');
    expect(svc.getSessionError()).toBeNull();
    expect(window.config.accessToken).toHaveBeenCalled();
    expect(calls).toBeGreaterThan(1);
    // Assistant uses the same onUnauthorized path as assistant-js 2.3.0.
    await expect(svc.getAgent().options.onUnauthorized('expired-token')).resolves.toBe('fresh-token');
  });
});

describe('OHIFAssistantService session after destroy', () => {
  it('calls setSession with the existing session when the agent is recreated after destroy', async () => {
    sessionStorage.setItem('_radt', 'user-token');
    setUrl('?StudyInstanceUIDs=1.2.3');
    let createdSessions = 0;
    (global.fetch as jest.Mock).mockImplementation(async (url: string, init: any = {}) => {
      const u = String(url);
      if (u.includes('/sessions') && !u.includes('/name')) {
        if (String(init.method || 'GET').toUpperCase() === 'POST') {
          createdSessions += 1;
          return { status: 200, ok: true, json: async () => ({ sessionId: 's-existing', reportId: 'r-1' }) };
        }
        return { status: 200, ok: true, json: async () => [] };
      }
      return { status: 200, ok: true, json: async () => ({}) };
    });
    const svc = make();
    await expect(svc.ensureSession()).resolves.toBe(true);
    expect(svc.getSessionId()).toBe('s-existing');
    expect(createdSessions).toBe(1);
    expect(created).toHaveLength(1);
    expect(created[0].sessionId).toBe('s-existing');

    const state = servicesManager.services.assistantStateService as any;
    state.publishAiMessage.mockClear();
    svc.destroy();
    expect(created).toHaveLength(1);
    expect(state.publishAiMessage).toHaveBeenCalledWith('');

    svc.startListening();
    expect(created).toHaveLength(2);
    expect(created[1]).not.toBe(created[0]);
    expect(created[1].sessionId).toBe('s-existing');
    expect(createdSessions).toBe(1);
    expect(svc.getSessionId()).toBe('s-existing');
  });

  it('getExistingAgent does not recreate after destroy, and getAgent still can', () => {
    sessionStorage.setItem('_radt', 'user-token');
    const svc = make();
    const first = svc.getExistingAgent();
    expect(first).toBeTruthy();
    svc.destroy();
    expect(svc.getExistingAgent()).toBeNull();
    expect(created).toHaveLength(1);
    expect(svc.getAgent()).toBe(created[1]);
    expect(created).toHaveLength(2);
    expect(svc.getExistingAgent()).toBe(created[1]);
  });

  it('subscribes to speech-boundary events once, not on every agent recreate', () => {
    sessionStorage.setItem('_radt', 'user-token');
    const svc = make();
    expect(created).toHaveLength(1);
    const sessionsAfterFirst = sessionListeners.length;
    const repliesAfterFirst = aiListeners.length;
    expect(sessionsAfterFirst).toBeGreaterThan(0);
    expect(repliesAfterFirst).toBeGreaterThan(0);
    svc.destroy();
    svc.getAgent();
    expect(created).toHaveLength(2);
    expect(sessionListeners).toHaveLength(sessionsAfterFirst);
    expect(aiListeners).toHaveLength(repliesAfterFirst);
  });

  it('does not rebuild the agent when addMessage runs after destroy (delayed send while hidden)', () => {
    sessionStorage.setItem('_radt', 'user-token');
    const svc = make();
    expect(svc.getAgent()).toBeTruthy();
    expect(created).toHaveLength(1);
    svc.destroy();
    expect(svc.getExistingAgent()).toBeNull();
    const state = servicesManager.services.assistantStateService as any;
    state.publishAiMessage.mockClear();
    svc.addMessage('typed just before hide');
    expect(created).toHaveLength(1);
    expect(svc.getExistingAgent()).toBeNull();
    expect(state.publishAiMessage).toHaveBeenCalledWith('');
  });

  it('says "Not sent" in the chat when a typed message is dropped while the viewer is hidden', () => {
    sessionStorage.setItem('_radt', 'user-token');
    const svc = make();
    expect(svc.getAgent()).toBeTruthy();
    svc.destroy();
    const state = servicesManager.services.assistantStateService as any;
    state.publishAiMessage.mockClear();
    state.publishTurnEnded = jest.fn();
    try {
      svc.addMessage('typed just before hide');
      expect(created).toHaveLength(1);
      // The dots still clear, then the chat gets the visible line as the turn's reply.
      expect(state.publishAiMessage.mock.calls.map((c: any[]) => c[0])).toEqual(['', NOT_SENT_VIEWER_HIDDEN]);
      expect(state.publishTurnEnded).toHaveBeenCalledTimes(2);
      expect(state.publishTurnEnded.mock.calls[0][0]).toEqual(expect.objectContaining({ abandoned: true }));
      expect(state.publishTurnEnded.mock.calls[1][0]).toEqual({
        result: NOT_SENT_VIEWER_HIDDEN,
        toolCalls: 0,
        failed: false,
        hadExecutionError: false,
        forOpenChat: true,
        notSent: true,
      });
      expect(NOT_SENT_VIEWER_HIDDEN).toBe('Not sent: the viewer was hidden.');
    } finally {
      delete state.publishTurnEnded;
    }
  });

  it('sends a message typed after returning to the viewer', () => {
    sessionStorage.setItem('_radt', 'user-token');
    const svc = make();
    const first = svc.getAgent();
    expect(created).toHaveLength(1);
    svc.destroy();
    expect(svc.getExistingAgent()).toBeNull();
    window.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    svc.addMessage('hello after return');
    expect(created).toHaveLength(2);
    expect(created[1]).not.toBe(first);
    expect(svc.getExistingAgent()).toBe(created[1]);
  });
});

// The end of each turn goes to Reporting (Auto-generate), and a generated report is
// told to the Assistant through POST /Assistant/Context.
describe('turn end and the report-generated context', () => {
  beforeEach(() => {
    sessionStorage.setItem('_radt', 't');
    setUrl('?StudyInstanceUIDs=1.1');
  });

  it('tells each listener once per turn, with tool calls, failure and whether it is this chat', () => {
    const svc = make();
    const agent = svc.getAgent();
    const turns: any[] = [];
    const stop = svc.onTurnEnd(turn => turns.push(turn));
    agent.emitResult({ result: '', toolCalls: 2, failed: false });
    agent.emitResult({ result: '', toolCalls: 0, failed: true, errorCode: 'ChatCompletionFailed' });
    stop();
    agent.emitResult({ result: 'Later.', toolCalls: 1 });
    expect(turns).toEqual([
      { toolCalls: 2, failed: false, sessionChanged: false },
      { toolCalls: 0, failed: true, sessionChanged: false },
    ]);
  });

  it('tells turn-start listeners on a typed send, before the agent gets it', () => {
    const svc = make();
    const agent = svc.getAgent();
    const order: string[] = [];
    const add = jest.spyOn(agent, 'addMessage').mockImplementation(() => order.push('sent'));
    const stop = svc.onTurnStart(() => order.push('start'));
    svc.addMessage('Is the gallbladder mentioned?');
    stop();
    svc.addMessage('Again.');
    expect(order).toEqual(['start', 'sent', 'sent']);
    add.mockRestore();
  });

  it('still publishes the reply when a listener throws', () => {
    const svc = make();
    const agent = svc.getAgent();
    const state = servicesManager.services.assistantStateService as any;
    state.publishAiMessage.mockClear();
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    svc.onTurnEnd(() => {
      throw new Error('boom');
    });
    agent.emitResult({ result: 'Reply.', toolCalls: 1 });
    expect(state.publishAiMessage).toHaveBeenCalledWith('Reply.');
    warn.mockRestore();
  });

  it('posts kind reportGenerated with the session, and nothing else', async () => {
    (global.fetch as jest.Mock).mockImplementation(async (url: string) =>
      String(url).endsWith('/sessions') ? { ok: true, json: async () => ({ sessionId: 's-1', reportId: 'r-1' }) } : { ok: true, status: 204, json: async () => ({}) }
    );
    assistantStateService.publishActiveSessionChanged = jest.fn();
    const svc = make();
    await svc.createAndStartNewSession();
    (global.fetch as jest.Mock).mockClear();
    await expect(svc.sendReportGeneratedContext()).resolves.toBe(true);
    const calls = (global.fetch as jest.Mock).mock.calls.filter(([url]) => String(url).endsWith('/Assistant/Context'));
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe('https://api.example/api/Assistant/Context');
    expect(JSON.parse(calls[0][1].body)).toEqual({ session: 's-1', kind: 'reportGenerated' });
    expect((global.fetch as jest.Mock).mock.calls.filter(([url]) => String(url).includes('StudyContext'))).toHaveLength(0);
  });

  it('is false, and throws nothing, without a session or when the call fails', async () => {
    const svc = make();
    await expect(svc.sendReportGeneratedContext()).resolves.toBe(false);
  });
});

// Turning the Assistant off must stop the microphone. assistant-js has no public
// isListening or isMuted property; the listening state is only in getState().
describe('OHIFAssistantService: turning the Assistant off stops the microphone', () => {
  const listeningAgent = async () => {
    sessionStorage.setItem('_radt', 't');
    (global.fetch as jest.Mock).mockImplementation(async (url: string, init: any = {}) =>
      String(url).endsWith('/sessions') && init.method === 'POST'
        ? { ok: true, json: async () => ({ sessionId: 's-1', reportId: 'r-1' }) }
        : { ok: true, status: 204, json: async () => [] }
    );
    const svc = make();
    await svc.ensureSession();
    const agent = svc.getAgent();
    svc.setAssistantEnabled(true);
    svc.startListening();
    expect(agent.getState().isListening).toBe(true);
    expect(agent.isListening).toBeUndefined();
    return { svc, agent };
  };

  it('turning the Assistant off while listening stops the microphone', async () => {
    const { svc, agent } = await listeningAgent();
    const stop = jest.spyOn(agent, 'stopListening');
    svc.setAssistantEnabled(false);
    expect(stop).toHaveBeenCalledWith(true);
    expect(agent.getState().isListening).toBe(false);
    expect(agent.liveStreams).toBe(0);
  });

  it('turning the Assistant off while not listening does not call stopListening', () => {
    sessionStorage.setItem('_radt', 't');
    const svc = make();
    const agent = svc.getAgent();
    svc.setAssistantEnabled(true);
    const stop = jest.spyOn(agent, 'stopListening');
    svc.setAssistantEnabled(false);
    expect(stop).not.toHaveBeenCalled();
  });
});

// When dictation fails for good and the speech client still reports listening, the
// Assistant goes back to idle, so the next click starts listening again instead of stopping.
describe('OHIFAssistantService: a final dictation failure ends listening', () => {
  const listeningAgent = async () => {
    (servicesManager.services as any).uiNotificationService = { show: jest.fn() };
    sessionStorage.setItem('_radt', 't');
    (global.fetch as jest.Mock).mockImplementation(async (url: string, init: any = {}) =>
      String(url).endsWith('/sessions') && init.method === 'POST'
        ? { ok: true, json: async () => ({ sessionId: 's-1', reportId: 'r-1' }) }
        : { ok: true, status: 204, json: async () => [] }
    );
    const svc = make();
    await svc.ensureSession();
    const agent = svc.getAgent();
    svc.setAssistantEnabled(true);
    svc.startListening();
    expect(agent.getState().isListening).toBe(true);
    return { svc, agent };
  };
  afterEach(() => {
    delete (servicesManager.services as any).uiNotificationService;
  });

  it.each([
    ['transcription-failed'],
    ['transcription-not-configured'],
    ['audio-setup-failed'],
    ['mic-denied'],
  ])('a final %s error stops the dead listening session, and one start listens again', async code => {
    const { svc, agent } = await listeningAgent();
    const opened = agent.getUserMediaCalls;
    agent.emitError({ code, message: 'x', final: true });
    expect(agent.getState().isListening).toBe(false);
    expect(agent.liveStreams).toBe(0);
    svc.startListening();
    expect(agent.getState().isListening).toBe(true);
    expect(agent.getUserMediaCalls).toBe(opened + 1);
  });

  it('a retry (final: false) keeps listening', async () => {
    const { agent } = await listeningAgent();
    const stop = jest.spyOn(agent, 'stopListening');
    agent.emitError({ code: 'transcription-failed', message: 'x', final: false });
    expect(stop).not.toHaveBeenCalled();
    expect(agent.getState().isListening).toBe(true);
  });

  it('a voice-reply error does not stop dictation', async () => {
    const { agent } = await listeningAgent();
    const stop = jest.spyOn(agent, 'stopListening');
    agent.emitError({ code: 'tts-failed', message: 'Voice reply failed', final: true });
    expect(stop).not.toHaveBeenCalled();
    expect(agent.getState().isListening).toBe(true);
  });

  it('does not re-enter when stopListening itself reports another final error', async () => {
    const { agent } = await listeningAgent();
    const original = Object.getPrototypeOf(agent).stopListening;
    let emitted = 0;
    const stop = jest.fn(function (this: any, force?: boolean) {
      original.call(this, force);
      // A client that reports the failure again, synchronously, while it is being stopped.
      if (emitted < 5) {
        emitted += 1;
        agent.emitError({ code: 'transcription-failed', message: 'x', final: true });
      }
    });
    agent.stopListening = stop;
    agent.emitError({ code: 'transcription-failed', message: 'x', final: true });
    expect(stop).toHaveBeenCalledTimes(1);
    expect(emitted).toBe(1);
    expect(agent.getState().isListening).toBe(false);
    expect((servicesManager.services as any).uiNotificationService.show).toHaveBeenCalledTimes(1);
  });

  it('does not stop again when the speech client already ended listening itself', async () => {
    const { agent } = await listeningAgent();
    agent.stopListening();
    const stop = jest.spyOn(agent, 'stopListening');
    agent.emitError({ code: 'transcription-failed', message: 'x', final: true });
    expect(stop).not.toHaveBeenCalled();
  });

  it('stops a dead session even when the same notice was shown less than 10 s ago', async () => {
    const { svc, agent } = await listeningAgent();
    agent.emitError({ code: 'transcription-failed', message: 'x', final: true });
    svc.startListening();
    expect(agent.getState().isListening).toBe(true);
    agent.emitError({ code: 'transcription-failed', message: 'x', final: true });
    expect(agent.getState().isListening).toBe(false);
  });

  it('a final transcription failure mid-utterance leaves the Assistant idle, with one notice', async () => {
    const { svc, agent } = await listeningAgent();
    const show = (servicesManager.services as any).uiNotificationService.show;
    assistantStateService.publishUserMessage.mockClear();
    agent.emitInterim({ transcript: 'there is a small nod', timestamp: Date.now() });
    agent.emitError({ code: 'transcription-failed', message: 'x', final: true });
    // The client may report the same failure again while it tears down.
    agent.emitError({ code: 'transcription-failed', message: 'x', final: true });
    expect(agent.getState().isListening).toBe(false);
    expect(agent.liveStreams).toBe(0);
    expect(show).toHaveBeenCalledTimes(1);
    expect(assistantStateService.publishUserMessage).not.toHaveBeenCalled();
    expect(svc.isAssistantEnabled()).toBe(true);
  });

  it('leaves an agent without getState alone', async () => {
    const { agent } = await listeningAgent();
    const stop = jest.spyOn(agent, 'stopListening');
    agent.getState = undefined;
    agent.emitError({ code: 'transcription-failed', message: 'x', final: true });
    expect(stop).not.toHaveBeenCalled();
  });
});

// Dictation (e.g. the mic button on mobile) can start before the Reporting panel or the chat
// panel was ever opened. It must open or resume the session of the study on screen first.
describe('OHIFAssistantService: dictation starts a session when no panel opened one', () => {
  const services = servicesManager.services as any;
  let server: Record<string, any[]>;
  let createdCount: number;
  let gate: Promise<void> | null;
  let release: () => void;
  let failList: boolean;

  beforeEach(() => {
    sessionStorage.setItem('_radt', 't');
    services.assistantStateService.publishActiveSessionChanged = jest.fn();
    services.uiNotificationService = { show: jest.fn() };
    server = {};
    createdCount = 0;
    gate = null;
    release = () => {};
    failList = false;
    (global.fetch as jest.Mock).mockImplementation(async (url: string, init: any = {}) => {
      const u = new URL(url);
      if (u.pathname.endsWith('/sessions') && init.method === 'GET') {
        if (gate) await gate;
        if (failList) return { ok: false, status: 500, json: async () => ({}) };
        return { ok: true, json: async () => server[u.searchParams.get('clientId') ?? ''] ?? [] };
      }
      if (u.pathname.endsWith('/sessions') && init.method === 'POST') {
        const { clientId } = JSON.parse(init.body);
        const entry = { clientId, sessionId: `new-${++createdCount}`, createdAt: '2026-11-01T12:00:00Z' };
        (server[clientId] ??= []).push(entry);
        return { ok: true, json: async () => ({ sessionId: entry.sessionId, reportId: `r-${entry.sessionId}` }) };
      }
      return { ok: true, json: async () => ({ messages: [] }) };
    });
  });
  afterEach(() => {
    delete services.uiNotificationService;
  });

  const holdList = () => {
    gate = new Promise<void>(resolve => { release = resolve; });
  };
  const posted = () =>
    (global.fetch as jest.Mock).mock.calls
      .filter(([url, init]) => String(url).endsWith('/sessions') && init?.method === 'POST')
      .map(([, init]) => JSON.parse(init.body).clientId);
  const settle = async () => {
    for (let i = 0; i < 10; i++) await new Promise(resolve => setTimeout(resolve, 0));
  };
  const flush = async () => {
    release();
    gate = null;
    await settle();
  };

  it('calls ensureSession, binds the session, and then starts listening', async () => {
    setUrl('?StudyInstanceUIDs=1.1');
    const svc = make();
    const ensure = jest.spyOn(svc, 'ensureSession');
    svc.startListening();
    const agent = svc.getExistingAgent();
    expect(ensure).toHaveBeenCalledTimes(1);
    expect(agent.getState().isListening).toBe(false);
    await settle();
    expect(svc.getSessionId()).toBe('new-1');
    expect(agent.sessionId).toBe('new-1');
    expect(agent.getState().isListening).toBe(true);
    expect(posted()).toEqual(['1.1']);
    agent.emitRecognition({ transcript: 'no acute finding', timestamp: Date.now() });
    expect(services.assistantStateService.publishUserMessage).toHaveBeenCalledWith('no acute finding');
  });

  it('resumes the latest session of the study instead of creating one', async () => {
    server['1.1'] = [{ clientId: '1.1', sessionId: 'old-1', createdAt: '2026-10-30T00:00:00Z' }];
    setUrl('?StudyInstanceUIDs=1.1');
    const svc = make();
    svc.startListening();
    await settle();
    expect(svc.getSessionId()).toBe('old-1');
    expect(svc.getExistingAgent().sessionId).toBe('old-1');
    expect(svc.getExistingAgent().getState().isListening).toBe(true);
    expect(posted()).toEqual([]);
  });

  it('stopping while the session is still opening does not start listening afterwards', async () => {
    setUrl('?StudyInstanceUIDs=1.1');
    const svc = make();
    holdList();
    svc.startListening();
    const agent = svc.getExistingAgent();
    svc.stopListening(true);
    await flush();
    expect(svc.getSessionId()).toBe('new-1');
    expect(agent.getState().isListening).toBe(false);
    expect(agent.transportGeneration).toBe(0);
  });

  it('a second start while the session is opening, or a panel opening, shares one session', async () => {
    setUrl('?StudyInstanceUIDs=1.1');
    const svc = make();
    holdList();
    svc.startListening();
    svc.startListening();
    const panel = svc.ensureSession();
    await flush();
    await expect(panel).resolves.toBe(true);
    const agent = svc.getExistingAgent();
    expect(posted()).toEqual(['1.1']);
    expect(agent.getState().isListening).toBe(true);
    expect(agent.sessionId).toBe('new-1');
    // Opening the Reporting panel or the chat panel afterwards reuses the same session.
    await expect(svc.ensureSession()).resolves.toBe(true);
    expect(posted()).toEqual(['1.1']);
    expect(svc.getSessionId()).toBe('new-1');
  });

  it('turning the Assistant off while the session is opening does not start listening afterwards', async () => {
    setUrl('?StudyInstanceUIDs=1.1');
    const svc = make();
    svc.setAssistantEnabled(true);
    holdList();
    svc.startListening();
    svc.setAssistantEnabled(false);
    await flush();
    expect(svc.getExistingAgent().getState().isListening).toBe(false);
  });

  it("after a study switch, opens the new study's session before listening", async () => {
    setUrl('?StudyInstanceUIDs=1.1');
    const svc = make();
    await svc.ensureSession();
    expect(svc.getSessionId()).toBe('new-1');

    setUrl('?StudyInstanceUIDs=2.2');
    expect(svc.forgetSessionOfOtherStudy()).toBe(true);
    svc.startListening();
    const agent = svc.getExistingAgent();
    expect(agent.getState().isListening).toBe(false);
    await settle();
    expect(svc.getSessionId()).toBe('new-2');
    expect(agent.sessionId).toBe('new-2');
    expect(agent.getState().isListening).toBe(true);
    expect(posted()).toEqual(['1.1', '2.2']);
  });

  it('another study opened while the session is opening does not start listening', async () => {
    setUrl('?StudyInstanceUIDs=1.1');
    const svc = make();
    holdList();
    svc.startListening();
    setUrl('?StudyInstanceUIDs=2.2');
    await flush();
    expect(svc.getExistingAgent().getState().isListening).toBe(false);
  });

  it('a failed session open leaves the mic off, shows the dictation notice, and resets the mic state', async () => {
    setUrl('?StudyInstanceUIDs=1.1');
    const svc = make();
    failList = true;
    // A list that fails is handled by ensureSession; make the create fail too, so no session opens.
    (global.fetch as jest.Mock).mockImplementation(async () => ({ ok: false, status: 500, json: async () => ({}) }));
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
    svc.startListening();
    const agent = svc.getExistingAgent();
    const stateSpy = jest.spyOn(services.assistantStateService, 'setAssistantState');
    await settle();
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
    expect(svc.getSessionId()).toBeNull();
    expect(agent.getState().isListening).toBe(false);
    expect(services.uiNotificationService.show).toHaveBeenCalledTimes(1);
    expect(stateSpy).toHaveBeenCalledWith(expect.objectContaining({ isListening: false }));

    // The next start tries again, and listens once a session opens.
    (global.fetch as jest.Mock).mockImplementation(async (url: string, init: any = {}) =>
      String(url).endsWith('/sessions') && init.method === 'POST'
        ? { ok: true, json: async () => ({ sessionId: 'retry-1', reportId: 'r-retry-1' }) }
        : { ok: true, json: async () => [] }
    );
    svc.startListening();
    await settle();
    expect(svc.getSessionId()).toBe('retry-1');
    expect(agent.getState().isListening).toBe(true);
  });

  it('isListeningPending is true only while a start waits for its session', async () => {
    setUrl('?StudyInstanceUIDs=1.1');
    const svc = make();
    expect(svc.isListeningPending()).toBe(false);
    holdList();
    svc.startListening();
    expect(svc.isListeningPending()).toBe(true);
    await flush();
    expect(svc.isListeningPending()).toBe(false);
    expect(svc.getExistingAgent().getState().isListening).toBe(true);
  });

  it('isListeningPending turns false when the start is stopped while the session is opening', async () => {
    setUrl('?StudyInstanceUIDs=1.1');
    const svc = make();
    holdList();
    svc.startListening();
    expect(svc.isListeningPending()).toBe(true);
    svc.stopListening(true);
    expect(svc.isListeningPending()).toBe(false);
    await flush();
    expect(svc.isListeningPending()).toBe(false);
    expect(svc.getExistingAgent().getState().isListening).toBe(false);
  });

  it('isListeningPending turns false when the session fails to open', async () => {
    setUrl('?StudyInstanceUIDs=1.1');
    const svc = make();
    (global.fetch as jest.Mock).mockImplementation(async () => ({ ok: false, status: 500, json: async () => ({}) }));
    svc.startListening();
    expect(svc.isListeningPending()).toBe(true);
    await settle();
    expect(svc.isListeningPending()).toBe(false);
    expect(svc.getExistingAgent().getState().isListening).toBe(false);
  });

  it('isListeningPending turns false when ensureSession rejects', async () => {
    setUrl('?StudyInstanceUIDs=1.1');
    const svc = make();
    let reject: (e: Error) => void = () => {};
    jest.spyOn(svc, 'ensureSession').mockReturnValue(new Promise<boolean>((_, rej) => { reject = rej; }));
    svc.startListening();
    expect(svc.isListeningPending()).toBe(true);
    reject(new Error('offline'));
    await settle();
    expect(svc.isListeningPending()).toBe(false);
    expect(svc.getExistingAgent().getState().isListening).toBe(false);
  });

  it('a rejected ensureSession is handled without an unhandled rejection', async () => {
    setUrl('?StudyInstanceUIDs=1.1');
    const svc = make();
    jest.spyOn(svc, 'ensureSession').mockReturnValue(Promise.reject(new Error('offline')));
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
    svc.startListening();
    await settle();
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
    expect(svc.getExistingAgent().getState().isListening).toBe(false);
  });
});

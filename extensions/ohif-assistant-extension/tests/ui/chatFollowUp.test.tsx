/**
 * Follow-up to the review fixes: spoken turns, two quick study switches, sign-out with
 * the chat open, the reopen history refresh, and tools of a turn that belongs to another study.
 * All data is synthetic; the assistant client is the mock (no microphone, no network).
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import OHIFAssistantService from '../../src/services/OHIFAssistantService/OHIFAssistantService';
import AssistantPanel from '../../src/ui/AssistantPanel/AssistantPanel';
import { created } from '../__mocks__/assistant';
import { SKIPPED_OTHER_STUDY } from '../../src/services/OHIFAssistantService/OHIFAssistantService';
import { hasUnshownUserTurn } from '../../src/ui/AssistantChatPanel/chatTranscript';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function stateBus() {
  const listeners = new Map<string, Set<(value: any) => void>>();
  const on = (event: string, fn: (value: any) => void) => {
    if (!listeners.has(event)) {
      listeners.set(event, new Set());
    }
    listeners.get(event)!.add(fn);
    return { unsubscribe: () => listeners.get(event)!.delete(fn) };
  };
  const emit = (event: string, payload: any) => {
    Array.from(listeners.get(event) ?? []).forEach(fn => fn(payload));
  };
  const EVENTS = {
    AI_RESPONDED: 'event::AssistantStateService:airesponded',
    USER_MESSAGE: 'event::AssistantStateService:usermessage',
    SESSION_HISTORY_LOADED: 'event::AssistantStateService:sessionHistoryLoaded',
    ACTIVE_SESSION_CHANGED: 'event::AssistantStateService:activeSessionChanged',
    TURN_ENDED: 'event::AssistantStateService:turnended',
    USER_MESSAGE_REVISED: 'event::AssistantStateService:usermessagerevised',
    ASSISTANT_STATE_CHANGED: 'event::AssistantStateService:assistantstatechanged',
    ASSISTANT_VOICE_STATE_CHANGED: 'event::AssistantStateService:assistantvoicestatechanged',
    STATE_CHANGED: 'event::AssistantStateService:stateChanged',
  };
  let visible = false;
  return {
    EVENTS,
    subscribe: on,
    publishAiMessage: (message: string) => emit(EVENTS.AI_RESPONDED, message),
    publishTurnEnded: (turn: any) => emit(EVENTS.TURN_ENDED, turn),
    publishUserMessage: (message: string) => emit(EVENTS.USER_MESSAGE, message),
    publishActiveSessionChanged: (sessionId: string | null, messages: Array<{ role: string; content: string }>) =>
      emit(EVENTS.ACTIVE_SESSION_CHANGED, { sessionId, messages }),
    publishSessionHistory: (messages: Array<{ role: string; content: string }>) =>
      emit(EVENTS.SESSION_HISTORY_LOADED, messages),
    setAssistantState: () => undefined,
    publishAssistantChanged: () => undefined,
    isChatPanelVisible: () => visible,
    setChatPanelVisible: (value: boolean) => {
      visible = value;
    },
  };
}

function setUrl(search: string) {
  window.history.replaceState(null, '', `/viewer${search}`);
}

/** Server history per session; sessions/load returns it. */
let serverHistory: Record<string, Array<{ role: string; content: string }>> = {};
/** Existing sessions per study; GET /sessions?clientId= returns them. */
let serverSessions: Record<string, Array<{ clientId: string; sessionId: string; createdAt: string }>> = {};
let nextSession = 1;

beforeEach(() => {
  created.length = 0;
  sessionStorage.clear();
  localStorage.clear();
  serverHistory = {};
  serverSessions = {};
  nextSession = 1;
  delete (window as any).hartrenViewerAuth;
  setUrl('?StudyInstanceUIDs=1.2.840.mri');
  sessionStorage.setItem('_radt', 't');
  window.config = { hartrenApiUrl: 'https://api.example/api' };
  (global as any).fetch = jest.fn(async (url: string, init: any = {}) => {
    const path = new URL(url).pathname;
    if (path.endsWith('/sessions') && init.method === 'POST') {
      const id = `s-${nextSession++}`;
      return { ok: true, json: async () => ({ sessionId: id, reportId: `r-${id}` }) };
    }
    if (path.endsWith('/sessions/load')) {
      const { sessionId } = JSON.parse(init.body);
      return { ok: true, json: async () => ({ messages: serverHistory[sessionId] ?? [] }) };
    }
    if (path.endsWith('/sessions')) {
      const clientId = new URL(url).searchParams.get('clientId') ?? '';
      return { ok: true, json: async () => serverSessions[clientId] ?? [] };
    }
    return { ok: true, json: async () => ({}) };
  });
});

function makeServices() {
  const assistantStateService = stateBus();
  const servicesManager: any = {
    services: {
      assistantStateService,
      viewportGridService: { getState: () => ({ viewports: new Map(), activeViewportId: null }) },
    },
  };
  const service = new OHIFAssistantService({ servicesManager, commandsManager: {} });
  servicesManager.services.ohifAssistantService = service;
  return { servicesManager, service, assistantStateService };
}

async function settle(times = 10) {
  for (let i = 0; i < times; i++) {
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0));
    });
  }
}

/**
 * Opens the chat the way the viewer does: the side panel mounts AssistantPanel. `alongside` renders
 * next to (after) the panel in the same commit, e.g. to deliver a reply between the panel's render
 * and its effects.
 */
async function openChat(servicesManager: any, alongside: React.ReactNode = null) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <>
        <AssistantPanel servicesManager={servicesManager} />
        {alongside}
      </>
    );
  });
  for (let i = 0; i < 40; i++) {
    await settle(1);
    if (container.querySelector('.composer textarea') && !container.querySelector('.rcb-session-skeleton, [class*="skeleton"]')) {
      break;
    }
  }
  await settle(5);
  const close = async () => {
    await act(async () => root.unmount());
    container.remove();
  };
  return { container, close };
}

const input = (container: HTMLElement) =>
  container.querySelector('.composer textarea') as HTMLTextAreaElement;

async function typeInto(container: HTMLElement, text: string) {
  const area = input(container);
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(area, text);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const userBubbles = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('.log .me')).map(node => node.textContent ?? '');
const botText = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('.log .ai, .log .err')).map(node => node.textContent ?? '').join(' ');

async function send(container: HTMLElement, text: string) {
  await typeInto(container, text);
  await act(async () => {
    (container.querySelector('button[type="submit"]') as HTMLElement)
      .click();
  });
  // botDelay (1000 ms in the panel) before the message goes to the agent.
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 1100));
  });
}

/** What Generate does to the Assistant: openReporting -> ensureSession (no chat calls). */
async function generate(service: OHIFAssistantService) {
  await act(async () => {
    await service.ensureSession();
  });
}

async function reply(text: string) {
  await act(async () => {
    created[created.length - 1].emitResult({ result: text });
    // the panel streams bot text at 30 ms a character
    await new Promise(resolve => setTimeout(resolve, 30 * text.length + 200));
  });
}

const agentNow = () => created[created.length - 1];
const transcriptKeys = (service: OHIFAssistantService) =>
  Array.from(((service as any)._chatTranscripts as Map<string, unknown>).keys());
/** Everything the service keeps for the chat, as text. */
const savedText = (service: OHIFAssistantService) =>
  JSON.stringify(Array.from(((service as any)._chatTranscripts as Map<string, unknown>).values()));

/** Starts a fresh listening period on the study on screen (as the mic button does). */
async function listen(service: OHIFAssistantService) {
  await act(async () => {
    service.stopListening();
    service.startListening();
  });
}

let spokenAt = 1000;
/** A final spoken line from the speech service (assistant-js then sends it as a turn by itself). */
async function speak(text: string) {
  spokenAt += 1000;
  await act(async () => {
    agentNow().emitRecognition({ transcript: text, timestamp: spokenAt });
  });
}

/** Opens another study without a reload, and lets it open its own session (as Generate does). */
async function openStudy(service: OHIFAssistantService, uid: string) {
  setUrl(`?StudyInstanceUIDs=${uid}`);
  await generate(service);
  await settle(3);
}

/** A reply delivered while the chat is open, given time to type out. */
async function replyOpen(text: string) {
  await act(async () => {
    agentNow().emitResult({ result: text });
    await new Promise(resolve => setTimeout(resolve, 30 * text.length + 300));
  });
}

describe('Spoken turns: a late reply about the previous study (PHI)', () => {
  jest.setTimeout(30000);

  it('a late spoken-turn reply from study A does not show in study B, open or reopened, and is not saved there', async () => {
    const { servicesManager, service } = makeServices();
    const chat = await openChat(servicesManager);
    await listen(service);
    await speak('synthetic left frontal lesion twelve millimetres');
    expect(userBubbles(chat.container)).toEqual(['synthetic left frontal lesion twelve millimetres']);

    await openStudy(service, '9.9.9.ct');
    expect(service.getSessionId()).not.toBeNull();
    await replyOpen('VOICE ANSWER about the previous patient');
    expect(chat.container.textContent).not.toContain('VOICE ANSWER');
    expect(savedText(service)).not.toContain('VOICE ANSWER');
    expect(transcriptKeys(service).every(key => key.startsWith('9.9.9.ct|'))).toBe(true);
    await chat.close();

    const again = await openChat(servicesManager);
    expect(again.container.textContent).not.toContain('VOICE ANSWER');
    await again.close();
  });

  it('with the chat closed, a late spoken-turn reply from study A is not kept for study B', async () => {
    const { servicesManager, service } = makeServices();
    const chat = await openChat(servicesManager);
    await listen(service);
    await speak('synthetic spoken finding for study A');
    await chat.close();

    await openStudy(service, '9.9.9.ct');
    const other = await openChat(servicesManager);
    await typeInto(other.container, 'ct draft');
    await other.close();
    await act(async () => {
      agentNow().emitResult({ result: 'VOICE ANSWER about the previous patient' });
    });
    expect(savedText(service)).not.toContain('VOICE ANSWER');
    const again = await openChat(servicesManager);
    expect(again.container.textContent).not.toContain('VOICE ANSWER');
    expect(input(again.container).value).toBe('ct draft');
    await again.close();
  });

  it('a spoken-turn reply on the same study still shows (and a second spoken group too)', async () => {
    const { servicesManager, service } = makeServices();
    const chat = await openChat(servicesManager);
    await listen(service);
    await speak('first spoken line');
    await speak('second spoken line');
    await replyOpen('answer to the spoken lines');
    expect(botText(chat.container)).toContain('answer to the spoken lines');
    // assistant-js may send the second line as a group of its own: its reply has no pending turn.
    await replyOpen('answer to the second group');
    expect(botText(chat.container)).toContain('answer to the second group');
    await chat.close();
  });

  it('a spoken reply from study A cannot take the place of a message typed in study B', async () => {
    const { servicesManager, service } = makeServices();
    const chat = await openChat(servicesManager);
    await listen(service);
    await speak('spoken in study A');
    await openStudy(service, '9.9.9.ct');
    await send(chat.container, 'typed in study B');
    // assistant-js sends text added during a turn together with it and reports one reply: it mixes
    // both studies, so it shows in neither.
    await replyOpen('MIXED ANSWER');
    expect(chat.container.textContent).not.toContain('MIXED ANSWER');
    // The next reply is study B's own.
    await send(chat.container, 'second message in study B');
    await replyOpen('answer for study B');
    expect(botText(chat.container)).toContain('answer for study B');
    expect(userBubbles(chat.container)).toEqual(['typed in study B', 'second message in study B']);
    await chat.close();
  });

  it('if the user also speaks in study B while study A\'s reply is still pending, that reply shows in neither', async () => {
    const { servicesManager, service } = makeServices();
    const chat = await openChat(servicesManager);
    await listen(service);
    await speak('spoken in study A');
    await openStudy(service, '9.9.9.ct');
    await listen(service);
    await speak('spoken in study B');
    await replyOpen('ANSWER WITH BOTH');
    expect(chat.container.textContent).not.toContain('ANSWER WITH BOTH');
    await chat.close();
  });

  it('remaining gap (needs assistant-js to report the session of a reply): a second spoken group of study A answered after the user spoke in study B shows in B', async () => {
    // Documented, not fixed here. Study A's first reply answers every line spoken so far; a further
    // group of A's lines may still be on its way. If the user then speaks in study B before that
    // reply lands, the reply cannot be told apart from B's and is taken as B's. The line is never
    // written to B's server record and is gone on reload.
    const { servicesManager, service } = makeServices();
    const chat = await openChat(servicesManager);
    await listen(service);
    await speak('first group in study A');
    await speak('second group in study A');
    await replyOpen('answer to the first group');
    await openStudy(service, '9.9.9.ct');
    await listen(service);
    await speak('spoken in study B');
    await replyOpen('LATE ANSWER TO THE SECOND GROUP');
    expect(botText(chat.container)).toContain('LATE ANSWER TO THE SECOND GROUP');
    await chat.close();
  });
});

describe('Two quick study switches', () => {
  jest.setTimeout(30000);

  it('a typed turn from study A, answered after A -> B -> C, shows in C neither open nor reopened', async () => {
    const { servicesManager, service } = makeServices();
    const chat = await openChat(servicesManager);
    await send(chat.container, 'question about study A');
    await openStudy(service, '9.9.9.ct');
    await openStudy(service, '7.7.7.us');
    await replyOpen('ANSWER FOR STUDY A');
    expect(chat.container.textContent).not.toContain('ANSWER FOR STUDY A');
    expect(chat.container.textContent).not.toContain('question about study A');
    expect(transcriptKeys(service).every(key => key.startsWith('7.7.7.us|'))).toBe(true);
    expect(savedText(service)).not.toContain('STUDY A');
    await chat.close();
    const again = await openChat(servicesManager);
    expect(again.container.textContent).not.toContain('STUDY A');
    await again.close();
  });

  it('a spoken turn from study A, answered after A -> B -> C, shows nowhere', async () => {
    const { servicesManager, service } = makeServices();
    const chat = await openChat(servicesManager);
    await listen(service);
    await speak('spoken about study A');
    await chat.close();
    await openStudy(service, '9.9.9.ct');
    await openStudy(service, '7.7.7.us');
    const other = await openChat(servicesManager);
    await replyOpen('VOICE ANSWER FOR STUDY A');
    expect(other.container.textContent).not.toContain('VOICE ANSWER');
    expect(savedText(service)).not.toContain('VOICE ANSWER');
    await other.close();
  });
});

describe('Sign-out with the chat open', () => {
  jest.setTimeout(30000);

  function signInWatcher() {
    const ref: { listener: ((status: string) => void) | null } = { listener: null };
    (window as any).hartrenViewerAuth = {
      getStatus: () => 'signed-in',
      subscribe: (fn: (status: string) => void) => {
        ref.listener = fn;
        return () => undefined;
      },
    };
    return ref;
  }

  it('clears the open chat (bubbles and unsent text), and nothing is saved again', async () => {
    const auth = signInWatcher();
    const { servicesManager, service } = makeServices();
    const chat = await openChat(servicesManager);
    await send(chat.container, 'synthetic question before sign-out');
    await replyOpen('synthetic answer before sign-out');
    await typeInto(chat.container, 'unsent before sign-out');

    await act(async () => auth.listener!('signed-out'));
    await settle(3);
    expect(userBubbles(chat.container)).toEqual([]);
    expect(chat.container.textContent).not.toContain('before sign-out');
    expect(input(chat.container).value).toBe('');
    expect(savedText(service)).not.toContain('before sign-out');
    await chat.close();
    expect(savedText(service)).not.toContain('before sign-out');
  });

  it('a reply to a turn sent before sign-out does not show after it', async () => {
    const auth = signInWatcher();
    const { servicesManager, service } = makeServices();
    const chat = await openChat(servicesManager);
    await send(chat.container, 'question before sign-out');
    await act(async () => auth.listener!('signed-out'));
    await settle(3);
    await replyOpen('ANSWER AFTER SIGN-OUT');
    expect(chat.container.textContent).not.toContain('ANSWER AFTER SIGN-OUT');
    expect(savedText(service)).not.toContain('ANSWER AFTER SIGN-OUT');
    await chat.close();
  });

  it('a tenant change (another status) clears the open chat too', async () => {
    const auth = signInWatcher();
    const { servicesManager } = makeServices();
    const chat = await openChat(servicesManager);
    await send(chat.container, 'question for tenant one');
    await act(async () => auth.listener!('choose-tenant'));
    await settle(3);
    expect(chat.container.textContent).not.toContain('question for tenant one');
    await chat.close();
  });
});

describe('A send that never got its reply', () => {
  jest.setTimeout(30000);

  it('does not hide the next study\'s reply (assistant-js answers everything sent so far in one reply)', async () => {
    const { servicesManager, service } = makeServices();
    const chat = await openChat(servicesManager);
    await send(chat.container, 'first question');
    await send(chat.container, 'second question, sent while the first was pending');
    await replyOpen('one combined answer');
    expect(botText(chat.container)).toContain('one combined answer');

    await openStudy(service, '9.9.9.ct');
    await send(chat.container, 'question in study B');
    await replyOpen('answer in study B');
    expect(botText(chat.container)).toContain('answer in study B');
    await chat.close();
  });

  it('a failed turn answers only the oldest send; the reply after it still shows', async () => {
    const { servicesManager } = makeServices();
    const chat = await openChat(servicesManager);
    await send(chat.container, 'first question');
    await send(chat.container, 'second question');
    await act(async () => {
      agentNow().emitResult({ result: '', failed: true } as any);
      await new Promise(resolve => setTimeout(resolve, 1500));
    });
    expect(botText(chat.container)).toContain('The assistant could not complete that turn.');
    await replyOpen('answer to the second question');
    expect(botText(chat.container)).toContain('answer to the second question');
    await chat.close();
  });
});

describe('Tools of a turn that belongs to another study (PHI)', () => {
  jest.setTimeout(30000);

  function guardedFinding(service: OHIFAssistantService) {
    const recordFinding = jest.fn(() => 'Recorded.');
    const commands = service.guardCommandsForStudyOnScreen({ recordFinding: { commandFn: recordFinding } });
    return { recordFinding, run: () => commands.recordFinding.commandFn({ finding: 'synthetic finding' }) };
  }

  it('runs for a typed turn of the study on screen', async () => {
    const { servicesManager, service } = makeServices();
    const chat = await openChat(servicesManager);
    const { recordFinding, run } = guardedFinding(service);
    await send(chat.container, 'add a finding');
    expect(run()).toBe('Recorded.');
    expect(recordFinding).toHaveBeenCalledTimes(1);
    await chat.close();
  });

  it('is skipped when a typed turn from study A runs its tools after study B was opened', async () => {
    const { servicesManager, service } = makeServices();
    const chat = await openChat(servicesManager);
    const { recordFinding, run } = guardedFinding(service);
    await send(chat.container, 'add a finding for study A');
    await openStudy(service, '9.9.9.ct');
    expect(run()).toBe(SKIPPED_OTHER_STUDY);
    expect(recordFinding).not.toHaveBeenCalled();
    // Once B has a turn of its own (A's reply arrived), B's tools run.
    await replyOpen('done');
    await send(chat.container, 'add a finding for study B');
    expect(run()).toBe('Recorded.');
    await chat.close();
  });

  it('is skipped while study B has no session of its own yet (the agent is still on A\'s)', async () => {
    const { servicesManager, service } = makeServices();
    const chat = await openChat(servicesManager);
    await chat.close();
    const { recordFinding, run } = guardedFinding(service);
    setUrl('?StudyInstanceUIDs=9.9.9.ct');
    service.forgetSessionOfOtherStudy();
    expect(run()).toBe(SKIPPED_OTHER_STUDY);
    expect(recordFinding).not.toHaveBeenCalled();
  });

  it('is skipped when a spoken turn from study A runs its tools after study B was opened', async () => {
    const { servicesManager, service } = makeServices();
    const chat = await openChat(servicesManager);
    const { recordFinding, run } = guardedFinding(service);
    await listen(service);
    await speak('add a finding for study A');
    expect(run()).toBe('Recorded.');
    await openStudy(service, '9.9.9.ct');
    expect(run()).toBe(SKIPPED_OTHER_STUDY);
    // Still skipped for a later spoken group of A's after A's first reply.
    await replyOpen('done');
    expect(run()).toBe(SKIPPED_OTHER_STUDY);
    expect(recordFinding).toHaveBeenCalledTimes(1);
    await chat.close();
  });
});

describe('Reopen: picking up what the session gained elsewhere', () => {
  jest.setTimeout(30000);

  it('hasUnshownUserTurn compares text in order, not counts', () => {
    const u = (content: string) => ({ sender: 'user', content });
    const b = (content: string) => ({ sender: 'bot', content });
    // Same count, but the server has a turn that is not shown (one shown line never reached it).
    expect(hasUnshownUserTurn([u('q1'), u('from the standalone report editor')], [u('q1'), u('dropped send')])).toBe(true);
    // Nothing new: the server has fewer turns, or the same ones.
    expect(hasUnshownUserTurn([u('q1')], [u('q1'), u('still on its way')])).toBe(false);
    expect(hasUnshownUserTurn([u('q1'), b('a1')], [u('q1'), b('a1'), b('Updated the report.')])).toBe(false);
    // Lines sent together are one turn on the server.
    expect(hasUnshownUserTurn([u('first line second line')], [u('first line'), u('second line')])).toBe(false);
    expect(hasUnshownUserTurn([u('q2'), u('q1')], [u('q1'), u('q2')])).toBe(true);
  });

  it('a local "Updated the report." line stays when the server has nothing new', async () => {
    const { servicesManager, service } = makeServices();
    const first = await openChat(servicesManager);
    await send(first.container, 'add the finding');
    await act(async () => {
      agentNow().emitResult({ result: '', toolCalls: 1 } as any);
      await new Promise(resolve => setTimeout(resolve, 1200));
    });
    expect(botText(first.container)).toContain('Updated the report.');
    await first.close();
    serverHistory[service.getSessionId() as string] = [{ role: 'user', content: 'add the finding' }];
    const again = await openChat(servicesManager);
    await settle(5);
    expect(botText(again.container)).toContain('Updated the report.');
    await again.close();
  });

  it('picks up a standalone report editor turn even when the shown count already matches', async () => {
    const { servicesManager, service } = makeServices();
    const first = await openChat(servicesManager);
    await send(first.container, 'question in the chat');
    await send(first.container, 'a second line that never reached the server');
    await first.close();
    serverHistory[service.getSessionId() as string] = [
      { role: 'user', content: 'question in the chat' },
      { role: 'user', content: 'asked from the standalone report editor' },
      { role: 'assistant', content: 'answered there' },
    ];
    const again = await openChat(servicesManager);
    await settle(5);
    expect(userBubbles(again.container)).toContain('asked from the standalone report editor');
    expect(botText(again.container)).toContain('answered there');
    await again.close();
  });
});

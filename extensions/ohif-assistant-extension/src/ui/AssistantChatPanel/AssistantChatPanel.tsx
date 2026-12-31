import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AssistantChat, useAssistantChatSession } from '@hartren/reporting-ui';
import type { AssistantChatLine, AssistantChatSession } from '@hartren/reporting-ui';

import SessionSwitcher from '../SessionSwitcher/SessionSwitcher';
import ChatSessionSkeleton from './ChatSessionSkeleton';
import AssistantHelp from '../AssistantHelp/AssistantHelp';
import { SessionEntry, ChatTranscriptMessage, ASSISTANT_CONTENT_FILTERED, CONTENT_FILTERED_ERROR_CODE } from '../../services/OHIFAssistantService/OHIFAssistantService';
import type { AssistantTurnEnded } from '../../services/AssistantStateService/AssistantStateService';
import { getReportId, mapHistoryMessages, SessionMessage } from '../../utils/sessionUtils';
import { userMessageOf } from '../../utils/reviseUserBubble';
import { isAudioFile, NOT_AUDIO_MESSAGE } from '../../utils/audioFile';
import { fitComposer, isSendKey, observeComposer, revealCaret } from '../../utils/composerAutoGrow';
import {
  emitHostViewerEvent,
  isHostBridgeEnabled,
  registerHostComposer,
  type HostComposerReceiver,
} from '../../utils/hostBridge';
import { errorLabel } from '../../utils/errorLabel';
import { resolveHartrenConfig } from '../../utils/hartrenConfig';
import { openReportHasData } from '../../utils/openReportHasData';
import { useNewReportGuard } from '../../../../ohif-reporting-extension/src/hooks/useNewReportGuard';
import { readReportLocked, SignedReportNotice, useReportLocked } from '../Assistant/SignedReport';
import ConfirmDialog from '../../../../ohif-reporting-extension/src/reporting/ui/ConfirmDialog';
import '../../../../ohif-reporting-extension/src/reporting/ui/reporting.css';
import { hasUnshownUserTurn, isOtherSession } from './chatTranscript';
import '../AssistantWidget/assistantWidget.css';
import './AssistantChatPanel.css';

/** The + New question, asked when the open report has data. */
export const NEW_SESSION_CONFIRM_TITLE = 'Start a new report?';
export const NEW_SESSION_CONFIRM_BODY =
  'This report has data. Starting a new report leaves it in the session list and opens an empty report.';
export const NEW_SESSION_CONFIRM_LABEL = 'Start new report';

/** Shown under the conversation while a reply is on its way. */
export const REPLY_PENDING = 'Working on it…';
/** Milliseconds per letter of a typed-out reply. */
export const TYPE_OUT_STEP_MS = 30;

type Bubble = { sender: string; content: unknown; type?: string };

/** Saved bubbles (or server history) as chat lines. Elements (an upload placeholder) are skipped. */
export function toLines(bubbles: readonly Bubble[] | null | undefined): AssistantChatLine[] {
  return (bubbles ?? [])
    .filter(bubble => typeof bubble.content === 'string' && bubble.content.trim() !== '')
    .map(bubble => ({
      who: bubble.type === 'err' ? 'err' : bubble.sender === 'user' ? 'me' : 'ai',
      text: bubble.content as string,
    }));
}

/** Chat lines as the bubbles the service keeps while the chat is closed. */
export function toBubbles(lines: readonly AssistantChatLine[]): ChatTranscriptMessage[] {
  return lines.map(line => ({
    sender: line.who === 'me' ? 'user' : 'bot',
    content: line.text,
    ...(line.who === 'err' ? { type: 'err' } : {}),
  }));
}

/** Everything on screen: the loaded conversation, then this visit's lines. */
function shownLines(session: AssistantChatSession): AssistantChatLine[] {
  return [...session.state.history, ...session.state.lines];
}

/** Replaces what the chat shows with these lines (or clears it). */
function showOnly(session: AssistantChatSession, lines: readonly AssistantChatLine[] | null): void {
  if (!lines || lines.length === 0) {
    session.loadHistory(null);
    return;
  }
  session.loadHistory(() => Promise.resolve(lines));
}

/**
 * The OHIF viewer's Assistant chat: the shared Reporting UI chat (AssistantChatSession and
 * AssistantChat) fed by OHIFAssistantService. The viewer keeps the agent, sessions, study ownership,
 * the session switcher and the transcript kept while the chat is closed. Replies are typed out and
 * the composer waits for each reply.
 */
const AssistantChatPanel = ({
  servicesManager,
  typeOutReplies = true,
  typeOutStepMs = TYPE_OUT_STEP_MS,
}: {
  servicesManager: any;
  /** Reveal replies a letter at a time (on in the viewer; tests may turn it off). */
  typeOutReplies?: boolean;
  typeOutStepMs?: number;
}) => {
  const { ohifAssistantService: service, assistantStateService: state } = servicesManager.services;

  // What the chat showed when it was last closed (this study and session), read once.
  const [kept] = useState(() => service.getChatTranscript?.() ?? null);
  const [pendingHistory] = useState<SessionMessage[] | null>(() => service.getPendingHistoryMessages?.() ?? null);
  const restored = !!kept && toLines(kept.messages).length > 0;

  const study = service.getClientId();
  const { reportingStateService } = servicesManager.services;
  const reportLocked = useReportLocked(reportingStateService);
  const replaceComposer = reportLocked && resolveHartrenConfig().reporting.presentation.signedPresentation === 'compact';
  const chat = useAssistantChatSession(
    {
      sendToAssistant: (text: string) => {
        emitHostViewerEvent({ type: 'assistant.submitted', textLength: text.length });
        return service.addMessage(text);
      },
      transcribeAudio: (file: File) => service.transcribeAudio(file),
      typeOutReplies,
      typeOutStepMs,
      typeOutChars: 1,
      lockWhileReplying: true,
      isLocked: () =>
        readReportLocked(reportingStateService) && resolveHartrenConfig().reporting.presentation.signedPresentation === 'compact',
      dropLateReplies: true,
      failSilentToolError: true,
      historyPending: restored || !!pendingHistory,
    },
    study,
  );
  const { session, state: chatState, chatProps } = chat;
  const sessionRef = useRef(session);
  sessionRef.current = session;

  const [sessions, setSessions] = useState<SessionEntry[]>([]);
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const activeSessionRef = useRef(activeSessionId);
  activeSessionRef.current = activeSessionId;
  // When hostBridge is enabled, start loading before passive effects run so a queued host insertion
  // cannot be applied before the initial session has loaded.
  const [isLoadingSession, setIsLoadingSession] = useState(
    () => isHostBridgeEnabled() && !pendingHistory && !(!!kept && toLines(kept.messages).length > 0)
  );
  // The study the lines on screen belong to (the viewer can open another study without a reload).
  const transcriptStudyRef = useRef<string>(study);
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  /** Events can arrive before React re-renders: the session always checks the study on screen. */
  const current = useCallback(() => {
    const s = sessionRef.current;
    s.setOwner(service.getClientId());
    return s;
  }, [service]);

  // Restore on mount: what the chat showed when it was closed, or history loaded before it mounted,
  // and the unsent text. While mounted, this panel (not the service) records replies and speech.
  useLayoutEffect(() => {
    const detach = service.attachChatPanel?.();
    const s = sessionRef.current;
    const transcript = service.getChatTranscript?.() ?? kept;
    if (restored) {
      service.clearPendingHistoryMessages?.();
      showOnly(s, toLines(transcript?.messages));
      setActiveSessionId(service.getSessionId() ?? null);
    } else if (pendingHistory) {
      service.clearPendingHistoryMessages?.();
      showOnly(s, toLines(mapHistoryMessages(pendingHistory)));
      setActiveSessionId(service.getSessionId() ?? null);
    }
    if (transcript?.draft) {
      s.setDraft(transcript.draft);
    }
    return () => {
      detach?.();
      // A reply still typing out is kept in full.
      s.finishTyping();
      service.saveChatMessages?.(toBubbles(shownLines(s)));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [service]);

  // Keep the lines and the unsent text with the service, so closing and reopening shows the same chat.
  useEffect(() => {
    if (chatState.historyPending) {
      return;
    }
    service.saveChatMessages?.(toBubbles([...chatState.history, ...chatState.lines]));
  }, [service, chatState.history, chatState.lines, chatState.historyPending]);
  useEffect(() => {
    service.saveChatDraft?.(chatState.draft);
  }, [service, chatState.draft]);

  // The agent's events, fed into the session.
  useEffect(() => {
    const events = state.EVENTS ?? {};
    const subs: Array<{ unsubscribe: () => void } | null> = [];
    const on = (event: string | undefined, fn: (payload: any) => void) => {
      subs.push(event ? state.subscribe(event, fn) : null);
    };
    on(events.TURN_ENDED, (turn: AssistantTurnEnded) => {
      const s = current();
      if (turn && turn.forOpenChat === false && !turn.abandoned) {
        // Not shown in this chat. It still ends the turns it answered: when one of them was sent from
        // this chat (a message typed here joined the previous study's turn), this chat stops waiting.
        // A reply that answered only the previous study's turns leaves this chat's own turn waiting.
        if (turn.endsOpenChatTurn) {
          s.receiveReply({});
        }
        return;
      }
      if (!turn || turn.abandoned) {
        // No reply will come: stop waiting, show nothing.
        s.receiveReply({});
        return;
      }
      if (turn.failed && turn.errorCode === CONTENT_FILTERED_ERROR_CODE) {
        // Blocked by the safety filter: say so, word for word, instead of the generic failure line.
        // The notice ends the turn without adding the generic line (see showNotice).
        s.showNotice(ASSISTANT_CONTENT_FILTERED);
        s.receiveReply({ result: '', toolCalls: 0, failed: false });
        return;
      }
      if (turn.hadExecutionError) {
        s.receiveError(null);
      }
      s.receiveReply({ result: turn.result, toolCalls: turn.toolCalls, failed: turn.failed });
    });
    on(events.USER_MESSAGE, (payload: unknown) => {
      const { text, turnId } = userMessageOf(payload);
      const s = current();
      if (!text.trim()) {
        return;
      }
      s.markTurnStart();
      if (typeof turnId === 'number') {
        s.showTurn({ spokenText: text });
      } else {
        s.showHeard(text);
      }
    });
    // A spoken turn resent with clearLast replaces its own bubble instead of adding one.
    on(events.USER_MESSAGE_REVISED, (revision: { text?: string } | null) => {
      const text = typeof revision?.text === 'string' ? revision.text.trim() : '';
      if (text) {
        current().showTurn({ spokenText: text, clearLast: true });
      }
    });
    on(events.SESSION_HISTORY_LOADED, (messages: SessionMessage[]) => {
      service.clearPendingHistoryMessages?.();
      const s = current();
      s.finishTyping();
      showOnly(s, [...shownLines(s), ...toLines(mapHistoryMessages(messages ?? []))]);
      setActiveSessionId(service.getSessionId() ?? null);
    });
    // Another session (or study) opened: its history replaces the chat.
    on(events.ACTIVE_SESSION_CHANGED, ({ sessionId, messages }: { sessionId: string | null; messages: SessionMessage[] }) => {
      const s = current();
      const mapped = toLines(mapHistoryMessages(messages ?? []));
      const nowStudy = service.getClientId();
      if (nowStudy !== transcriptStudyRef.current) {
        // Another study: none of the previous study's lines or unsent text stay on screen.
        transcriptStudyRef.current = nowStudy;
        s.finishTyping();
        showOnly(s, mapped);
        s.setDraft('');
      } else if (mapped.length > 0 || isOtherSession(activeSessionRef.current, sessionId)) {
        // Another session of this study shows its own history, even an empty one. Empty history for
        // the first session is skipped, so it does not wipe a message on its way.
        s.finishTyping();
        showOnly(s, mapped);
      }
      // Set now, not only on the next render: a second event before the re-render compares against this session.
      activeSessionRef.current = sessionId;
      setActiveSessionId(sessionId);
      setIsLoadingSession(false);
      // A session started outside the chat (Reporting's New report) is not in the list yet.
      if (sessionId && !sessionsRef.current.some(entry => entry.sessionId === sessionId)) {
        void Promise.resolve(service.fetchSessions(service.getClientId()))
          .then((list: SessionEntry[]) => {
            if (Array.isArray(list)) {
              setSessions(list);
            }
          })
          .catch(() => undefined);
      }
    });
    return () => subs.forEach(sub => sub?.unsubscribe());
  }, [state, service, current]);

  // Signed out, or another tenant: the service dropped every saved chat, and so does this panel.
  useEffect(() => {
    const unsubscribe = service.onChatCleared?.(() => {
      const s = sessionRef.current;
      s.finishTyping();
      s.loadHistory(null);
      s.setDraft('');
      s.receiveReply({});
    });
    return () => unsubscribe?.();
  }, [service]);

  // Read this study's sessions and open one (shared with Reporting, which starts one on load too).
  useEffect(() => {
    let live = true;
    const init = async () => {
      const clientId = service.getClientId();
      service.forgetSessionOfOtherStudy(clientId);
      const hasHistory = !!pendingHistory || restored;
      if (!hasHistory) {
        setIsLoadingSession(true);
      }
      try {
        const list = await service.fetchSessions(clientId);
        if (live) setSessions(list);
        await service.ensureSession({ resumeLatest: !hasHistory });
        const active = service.getSessionId();
        if (active && !list.some((entry: SessionEntry) => entry.sessionId === active)) {
          const fresh = await service.fetchSessions(clientId);
          if (live && Array.isArray(fresh)) setSessions(fresh);
        }
        // Reopened from saved lines: the session may have gained messages elsewhere (the standalone
        // report editor) meanwhile. When the server has a user turn not shown, its history replaces
        // the saved lines. Lines only this chat shows ("Updated the report.") never trigger that.
        const restoredSession = service.getSessionId();
        if (restored && restoredSession && service.fetchSessionMessages) {
          const history = await service.fetchSessionMessages(restoredSession);
          if (live && history && service.getSessionId() === restoredSession && service.getClientId() === clientId) {
            const s = sessionRef.current;
            const server = mapHistoryMessages(history);
            if (hasUnshownUserTurn(server, toBubbles(shownLines(s)))) {
              // A reply still typing out keeps its full text, once.
              const typing = s.state.typing;
              s.finishTyping();
              const last = shownLines(s).at(-1);
              const lines = toLines(server);
              if (typing && last && !lines.some(line => line.who === 'ai' && line.text.trim() === last.text.trim())) {
                lines.push(last);
              }
              showOnly(s, lines);
            }
          }
        }
        if (live) setActiveSessionId(service.getSessionId() ?? null);
      } finally {
        if (live) setIsLoadingSession(false);
      }
    };
    void init();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [service]);

  const beginSessionTransition = useCallback(() => {
    setIsLoadingSession(true);
    const s = sessionRef.current;
    s.finishTyping();
    s.loadHistory(null);
  }, []);

  const handleSessionSelect = useCallback(async (entry: SessionEntry) => {
    if (entry.sessionId === activeSessionId) {
      return;
    }
    beginSessionTransition();
    try {
      await service.selectSession(entry.sessionId, getReportId(entry));
    } catch (error) {
      console.error('Failed to switch session:', errorLabel(error));
      setIsLoadingSession(false);
    }
  }, [service, activeSessionId, beginSessionTransition]);

  const { starting: startingNew, isStarting, run: runNewSession } = useNewReportGuard(service);
  const startNewSession = useCallback(() => runNewSession(async () => {
    beginSessionTransition();
    try {
      const entry = await service.createAndStartNewSession();
      const list = await service.fetchSessions(service.getClientId());
      setSessions(list);
      if (entry) {
        setActiveSessionId(entry.sessionId);
      }
    } catch (error) {
      console.error('Failed to create new session:', errorLabel(error));
      setIsLoadingSession(false);
    }
  }), [service, beginSessionTransition, runNewSession]);

  // + New: when the open report has data, ask first; Cancel keeps the report as it is.
  const [confirmNewSession, setConfirmNewSession] = useState(false);
  const handleNewSession = useCallback(() => {
    if (isStarting()) {
      return;
    }
    if (openReportHasData(servicesManager?.services?.reportingDataService)) {
      setConfirmNewSession(true);
      return;
    }
    void startNewSession();
  }, [servicesManager, startNewSession, isStarting]);
  const confirmStartNewSession = useCallback(() => {
    setConfirmNewSession(false);
    void startNewSession();
  }, [startNewSession]);

  // The text box grows with the text, then scrolls.
  useLayoutEffect(() => {
    fitComposer(inputRef.current);
  }, [chatState.draft, replaceComposer]);
  useEffect(() => observeComposer(inputRef.current, () => fitComposer(inputRef.current)), [replaceComposer]);
  // Passive semantic slot attribute on the composer container.
  useEffect(() => {
    const input = inputRef.current;
    const composerHost = (input?.closest?.('.composer') as HTMLElement | null) ?? input;
    composerHost?.setAttribute('data-hartren-slot', 'assistant.composer');
  }, [replaceComposer, isLoadingSession]);

  // Host composer.insert: only when hostBridge is enabled. The persistent bridge keeps one insertion
  // while this panel is closed or its session is loading.
  const loadStateRef = useRef({ isLoadingSession, historyPending: chatState.historyPending });
  loadStateRef.current = {
    isLoadingSession,
    historyPending: Boolean(chatState.historyPending),
  };
  const receiveComposerRef = useRef<HostComposerReceiver>(() => 'ignored');
  receiveComposerRef.current = ({ text, submit }) => {
    if (readReportLocked(reportingStateService) || service.isReportLocked?.()) {
      return 'ignored';
    }
    if (loadStateRef.current.isLoadingSession || loadStateRef.current.historyPending) {
      return 'deferred';
    }
    const s = current();
    const draft = s.state.draft;
    if (draft.trim().length > 0) {
      // Keep unsent text the user wrote. Never submit it on the host's behalf.
      inputRef.current?.focus();
      return 'ignored';
    }
    if (s.state.inputDisabled || s.state.replying) {
      return 'ignored';
    }
    s.setDraft(text);
    if (submit) {
      s.sendDraft();
    } else {
      inputRef.current?.focus();
    }
    return 'applied';
  };
  const composerConnection = useRef<ReturnType<typeof registerHostComposer> | null>(null);
  useEffect(() => {
    if (!isHostBridgeEnabled()) return undefined;
    const connection = registerHostComposer(insertion => receiveComposerRef.current(insertion));
    composerConnection.current = connection;
    return () => {
      connection.unregister();
      composerConnection.current = null;
    };
  }, [service]);
  useEffect(() => {
    composerConnection.current?.flush();
  }, [isLoadingSession, chatState.historyPending, replaceComposer]);

  useEffect(() => {
    const log = logRef.current;
    if (log) {
      log.scrollTop = log.scrollHeight;
    }
  }, [chatState.lines, chatState.history, chatState.pending, chatState.replying]);

  const onComposerKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!isSendKey(event)) {
      return; // Shift+Enter adds a line
    }
    event.preventDefault();
    session.sendDraft();
  };
  const onComposerPaste = () => {
    const el = inputRef.current;
    const settle = () => {
      fitComposer(el);
      revealCaret(el);
    };
    if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(settle);
    else setTimeout(settle, 0);
  };
  const onAudio = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    void session.uploadAudio(file, isAudioFile, NOT_AUDIO_MESSAGE);
  };

  // Suggestion chips: address fragment first, then window.config.hartren. Read again on hashchange.
  const [, setSuggestionsTick] = useState(0);
  useEffect(() => {
    const onHashChange = () => setSuggestionsTick(tick => tick + 1);
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);
  const suggestions = resolveHartrenConfig().reporting.suggestions;

  const waiting = chatState.replying && !chatState.typing;
  const pending = chatState.pending || (waiting ? REPLY_PENDING : '');
  const empty = !isLoadingSession && chatProps.empty && !waiting;

  return (
    <div className="htrn-viewer-chat" data-testid="assistant-chat" data-hartren-slot="assistant.chat">
      {confirmNewSession && (
        <ConfirmDialog
          title={NEW_SESSION_CONFIRM_TITLE}
          body={NEW_SESSION_CONFIRM_BODY}
          confirmLabel={NEW_SESSION_CONFIRM_LABEL}
          onConfirm={confirmStartNewSession}
          onCancel={() => setConfirmNewSession(false)}
        />
      )}
      <div className="rcb-chat-header-section">
        <div className="rcb-chat-header-container">
          <div className="rcb-chat-header">Assistant</div>
          <div className="rcb-chat-header">
            <AssistantHelp />
          </div>
        </div>
        <SessionSwitcher
          sessions={sessions}
          activeSessionId={activeSessionId}
          onSessionSelect={handleSessionSelect}
          onNewSession={handleNewSession}
          disabled={isLoadingSession}
        />
      </div>
      {isLoadingSession && <ChatSessionSkeleton />}
      <div className="htrn-aw htrn-viewer-chat-body" hidden={isLoadingSession}>
        <AssistantChat
          {...chatProps}
          pending={pending}
          empty={empty}
          onComposerKeyDown={onComposerKeyDown}
          onComposerPaste={onComposerPaste}
          onAudio={onAudio}
          suggestions={suggestions}
          logRef={logRef}
          inputRef={inputRef}
          {...(replaceComposer
            ? { locked: true, composerReplacement: <SignedReportNotice starting={startingNew} onStartNew={handleNewSession} /> }
            : {})}
        />
      </div>
    </div>
  );
};

export default AssistantChatPanel;

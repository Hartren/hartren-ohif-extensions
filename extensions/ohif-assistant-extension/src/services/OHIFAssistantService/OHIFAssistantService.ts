import Assistant from "@hartren/assistant-js";
import AssistantStateService from "../AssistantStateService";
import {
    getLatestSessionEntry,
    getReportId,
    parseSessionLoadMessages,
} from '../../utils/sessionUtils';
import { errorLabel } from '../../utils/errorLabel';
import { sessionNameOf } from '../../utils/sessionName';
import {
    getViewerAuthClient,
    isSessionExpiredError,
    SESSION_EXPIRED_MESSAGE,
    SessionExpiredError,
    type ViewerAuthClient,
} from '../../utils/viewerAuthClient';
import { resolveHartrenApiUrl } from '../../utils/hartrenApiUrl';
import { installPopupSignIn } from '../../utils/popupSignIn';
import { reviseUserBubble, userMessageOf } from '../../utils/reviseUserBubble';
import { studyContextFieldsOf, type StudyContextFields } from './studyContext';
import { resolveHartrenConfig } from '../../utils/hartrenConfig';

declare global {
    interface Window {
        config: any;
    }
}

export interface SessionEntry {
    userId?: string;
    clientId: string;
    sessionId: string;
    createdAt: string;
    sessionMetaData?: string;
}

/** Fixed "Dictation is unavailable" texts per Assistant speech error code. */
const DICTATION_UNAVAILABLE_MESSAGES: Record<string, string> = {
    'session-expired': SESSION_EXPIRED_MESSAGE,
    'transcription-failed': 'Dictation is unavailable: the speech service could not be reached. Please try again later.',
    'transcription-not-configured': 'Dictation is unavailable: no speech service is set up for this viewer.',
    'browser-speech-unsupported': 'Dictation is unavailable in this browser.',
    'audio-setup-failed': 'Dictation is unavailable: the microphone could not be started.',
};
const DICTATION_MIC_MESSAGE =
    "Dictation is unavailable: the microphone could not be used. Check the browser's microphone permission.";

/**
 * The browser's reason for a microphone start failure, in plain words, shown after the
 * "could not be started" text so a phone screenshot says why. Keyed by the error name assistant-js
 * passes in `detail` (never the browser's raw message). Track* names are assistant-js's own, for a
 * stream that died while listening.
 */
const MIC_FAILURE_REASONS: Record<string, string> = {
    NotReadableError: 'the microphone is in use or was interrupted',
    TrackStartError: 'the microphone is in use or was interrupted',
    AbortError: 'starting the microphone was interrupted',
    TrackEndedError: 'the microphone was cut off, for example when the app went to the background',
    TrackMutedError: 'the system muted the microphone, for example when the app went to the background',
    InvalidStateError: 'the audio system was not ready',
    NotFoundError: 'no microphone was found',
    OverconstrainedError: 'the microphone could not use the requested settings',
};
/** Permission denials keep their own message, with no reason added. */
const MIC_DENIAL_NAMES = new Set(['NotAllowedError', 'PermissionDeniedError', 'SecurityError']);

/**
 * Two finals this close, with the same text, are one utterance delivered twice
 * (assistant-js 2.3.0 can surface the same final again). A later timestamp is a new turn.
 */
const SAME_UTTERANCE_MS = 250;

/** getClientId() when neither the address nor the viewport names a study. */
const UNKNOWN_STUDY = 'unknown-study-instance-uid';

/** A chat bubble as the chat panel keeps it (content may be a React element, e.g. an upload). */
export type ChatTranscriptMessage = { content: any; sender: string; type?: string; turnId?: number };

/** The end of one Assistant turn, for Reporting's Auto-generate. */
export interface AssistantTurnEnd {
    toolCalls: number;
    failed: boolean;
    /** The turn answered another study or session than the one on screen. */
    sessionChanged: boolean;
}

/** Fixed chat line for a failed assistant turn (ErrorCode or a thrown engage error). */
export const ASSISTANT_TURN_FAILED = 'The assistant could not complete that turn.';
/** Shown as an Assistant line when a typed message is dropped because the viewer is hidden. */
export const NOT_SENT_VIEWER_HIDDEN = 'Not sent: the viewer was hidden.';
/** Shown when the AI service's safety filter blocked the request (error code ContentFiltered). */
export const ASSISTANT_CONTENT_FILTERED =
    "The AI service's safety filter blocked this request. Try rephrasing.";
/** The assistant client's error code for a request blocked by the AI service's safety filter. */
export const CONTENT_FILTERED_ERROR_CODE = 'ContentFiltered';

/**
 * The chat line for a failed turn: the safety-filter message when the turn failed with
 * ContentFiltered, otherwise the generic failure line.
 */
export function failedTurnMessage(errorCode: unknown): string {
    return errorCode === CONTENT_FILTERED_ERROR_CODE ? ASSISTANT_CONTENT_FILTERED : ASSISTANT_TURN_FAILED;
}
/** Same text assistant-js uses for a thrown tool or engage error. */
export const EXECUTION_ERROR_MESSAGE =
    'An error occurred while executing the function. Please try again or contact support if the issue continues.';

/** What a skipped tool answers when the turn belongs to a study that is no longer on screen. */
export const SKIPPED_OTHER_STUDY = 'Skipped: another study is open now, so nothing was changed.';

/**
 * Wraps each commandFn so it runs only while the turn that called it belongs to the study on
 * screen (see OHIFAssistantService.isTurnForStudyOnScreen). A turn started on study A whose tools run
 * after study B was opened would otherwise act on B (its open report, its viewports).
 */
export function guardCommandsForStudyOnScreen(
    commands: Record<string, any>,
    service: { isTurnForStudyOnScreen?: () => boolean },
): Record<string, any> {
    const wrapped: Record<string, any> = {};
    for (const [name, def] of Object.entries(commands || {})) {
        const fn = def?.commandFn;
        wrapped[name] = {
            ...def,
            commandFn: (...args: any[]) => {
                if (service.isTurnForStudyOnScreen?.() === false) {
                    return SKIPPED_OTHER_STUDY;
                }
                return typeof fn === 'function' ? fn(...args) : undefined;
            },
        };
    }
    return wrapped;
}

type TurnOwner = { study: string; sessionId: string | null };
/** assistant-js 2.6.0 onUserTurn payload (UserTurn): one per turn sent. */
type UserTurnEvent = { text?: string; spokenText?: string; fromVoice?: boolean; clearLast?: boolean; sessionId?: string | null };
/** Owner of a turn whose reply must show in no chat (another study's mix, or one from before a sign-out). */
const NO_CHAT: TurnOwner = { study: '', sessionId: null };



export default class OHIFAssistantService {
    private _servicesManager: any;
    private _assistantStateService: AssistantStateService;
    private _assistantAgentInstance: any = null;
    /** Speech-boundary subscriptions are bound once per service, not on every agent recreate. */
    private _speechBoundariesWatched = false;
    private _commandsManager: any;
    private _loggedNoCredentials = false;
    /** The stored developer token (_hartrent) was refused and the console hint was shown. */
    private _storedTokenHintShown = false;
    private _loggedInitError = false;
    /** True once setAssistantEnabled() has been called, so a late-created agent gets that state. */
    private _enabledStateSet = false;
    private assistantEnabled = false;
    private speakGreetingMessage = true;
    private _sessionId: string | null = null;
    private _reportId: string | null = null;
    private _pendingHistoryMessages: Array<{ role: string; content: string }> | null = null;
    private _sessionHistoryLoaded = false;
    private _ensureSessionPromise: Promise<boolean> | null = null;
    /** The study (clientId) the active session belongs to. */
    private _sessionStudy: string | null = null;
    /** The agent may still point at a session let go for another study (see forgetSessionOfOtherStudy). */
    private _agentOnOtherStudy = false;
    private _lastDictationNotice: { code: string; at: number } | null = null;
    /**
     * The microphone was started by the host page on load, not by the user. While true, a dictation
     * failure of that automatic start shows no toast; the user's own mic click clears it.
     */
    private _micStartedAutomatically = false;
    /** The user used the mic button (start or stop) in this viewer document. */
    private _userUsedMic = false;
    /**
     * Ownership captured when listening starts: study, session, and a period id.
     * A study or session change retires it, then, if the mic is on, a new period is
     * armed after the dictation socket is rebound to the new session. Null means no
     * bubble until the next startListening (or a successful rebind).
     */
    private _speechPeriod: { id: number; study: string; sessionId: string } | null = null;
    private _speechSerial = 0;
    /** Number of the latest start that waits for a session; a stop or a newer start retires it. */
    private _sessionListenSerial = 0;
    private _sessionListenPending: number | null = null;

    /** Timestamps already shown in this period. Compared only with each other, never with Date.now. */
    private _spokenTimestamps = new Set<number>();
    /** Same-utterance window. Cleared by a reply, a typed send, or a new listening period. */
    private _utteranceText: string | null = null;
    private _utteranceAt: number | null = null;
    /** Set when a 401 persists after one refresh; Reporting and dictation show SESSION_EXPIRED_MESSAGE. */
    private _sessionError: string | null = null;
    /** True after destroy() until the user interacts with a visible viewer again. */
    private _viewerHidden = false;
    private _viewerReturnBound = false;
    private _clearViewerReturn: (() => void) | null = null;
    /** A tool or engage onError that is not a dictation notice, for an empty result line. */
    private _hadExecutionError = false;
    /**
     * The chat's bubbles and unsent text, per study and session. Closing the chat unmounts the
     * panel (and with it React state); reopening it restores them from here. Memory only: a reload
     * starts from the server history, and nothing typed is written to storage.
     */
    private _chatTranscripts = new Map<string, { messages: ChatTranscriptMessage[]; draft: string }>();
    /** How many chat panels are mounted and listening (see attachChatPanel). */
    private _chatPanelsAttached = 0;
    /**
     * Study and session of each typed send and spoken line not yet answered, oldest first. Spoken
     * lines are included because assistant-js sends them as turns of their own (grouped), with no
     * study attached: a reply to one may arrive after another study was opened.
     */
    private _pendingTurns: Array<TurnOwner & { voice: boolean }> = [];
    /**
     * The study (and session, when known) of the last spoken line, kept after its reply. A reply
     * with no pending turn goes here when the last thing sent was spoken (see _takeReplyOwner).
     */
    private _lastSpokenTurn: TurnOwner | null = null;
    /** The bubble the last spoken turn drew: its turn id and text, replaced by a clearLast resend. */
    private _lastTurnBubble: { turnId: number; text: string } | null = null;
    /** Numbers spoken turns, so a resend revises its own bubble even when the same words were said twice. */
    private _turnSerial = 0;
    /** True when the most recent input was spoken, false when it was typed. */
    private _lastInputWasVoice = false;
    /** The study on screen when listening last started (kept after the speech period is retired). */
    private _listeningStudy: string | null = null;
    /** Called when every saved chat is dropped (sign-out, another tenant), so an open panel clears too. */
    private _chatClearedListeners = new Set<() => void>();
    /** Study and session of the reply being published right now (see isReplyForOpenChat). */
    private _lastReplyOwner: { study: string; sessionId: string | null } | null = null;
    /** Last viewer sign-in status seen; a change (sign-out, another tenant) clears saved chats. */
    private _lastAuthStatus: string | null = null;

    public static REGISTRATION = {
        name: 'ohifAssistantService',
        create: ({ servicesManager, commandsManager }: any) => {
            return new OHIFAssistantService({ servicesManager, commandsManager });
        },
    };

    constructor({
        servicesManager,
        commandsManager,
    }: {
        servicesManager: any;
        commandsManager: any;
    }) {
        this._servicesManager = servicesManager;
        this._assistantStateService = servicesManager.services.assistantStateService;

        this._commandsManager = commandsManager;

        // The user token (`_radt`, or the viewer's HartrenAuth session) may only be available after a
        // React effect runs, i.e. after this service starts. So the agent is created lazily, on first
        // use, as soon as any credential is available (see `_assistantAgent`).
        this._watchAuthStatus();
        this._watchClosedChat();
        this._ensureAgent();
    }

    /** The study on screen and, when it belongs to that study, the open session. */
    private _chatOwner(): { study: string; sessionId: string | null } {
        const study = this.getClientId();
        const sessionOfStudy = this._sessionId && (this._sessionStudy == null || this._sessionStudy === study)
            ? this._sessionId
            : null;
        return { study, sessionId: sessionOfStudy };
    }

    private static _transcriptKey(study: string, sessionId: string | null): string {
        return `${study}|${sessionId ?? ''}`;
    }

    /** The key of the chat transcript for the study on screen and its open session. */
    private _chatKey(): string {
        const { study, sessionId } = this._chatOwner();
        return OHIFAssistantService._transcriptKey(study, sessionId);
    }

    /**
     * Stores a transcript. Only the study on screen is kept: every other study's bubbles and unsent
     * text are dropped here (the server history restores them when that study is opened again).
     */
    private _writeTranscript(key: string, value: { messages: ChatTranscriptMessage[]; draft: string }): void {
        const study = key.slice(0, key.lastIndexOf('|'));
        this._dropTranscriptsExcept(study);
        this._chatTranscripts.set(key, {
            messages: value.messages.map(message => ({ ...message })),
            draft: value.draft ?? '',
        });
    }

    /** Drops every saved transcript that is not of `study`. */
    private _dropTranscriptsExcept(study: string): void {
        for (const key of Array.from(this._chatTranscripts.keys())) {
            if (key.slice(0, key.lastIndexOf('|')) !== study) {
                this._chatTranscripts.delete(key);
            }
        }
    }

    /**
     * Drops every saved chat (sign-out, another tenant, an expired session). Replies still owed to
     * earlier turns show in no chat, and an open chat panel clears its bubbles and unsent text.
     */
    public clearChatTranscripts(): void {
        this._chatTranscripts.clear();
        this._pendingTurns = this._pendingTurns.map(() => ({ ...NO_CHAT, voice: false }));
        if (this._lastSpokenTurn) {
            this._lastSpokenTurn = { ...NO_CHAT };
        }
        this._lastReplyOwner = null;
        for (const listener of Array.from(this._chatClearedListeners)) {
            try {
                listener();
            } catch {
                // a panel that is going away
            }
        }
    }

    /** The chat panel listens here to clear itself when every saved chat is dropped. */
    public onChatCleared(listener: () => void): () => void {
        this._chatClearedListeners.add(listener);
        return () => {
            this._chatClearedListeners.delete(listener);
        };
    }

    /**
     * Once the study on screen has a session, the bubbles and unsent text kept before it existed
     * (key `study|`) move to that session, once. No other session of the study picks them up later.
     */
    private _adoptEarlyTranscript(study: string, sessionId: string): void {
        const earlyKey = OHIFAssistantService._transcriptKey(study, null);
        const early = this._chatTranscripts.get(earlyKey);
        if (!early) {
            return;
        }
        this._chatTranscripts.delete(earlyKey);
        const key = OHIFAssistantService._transcriptKey(study, sessionId);
        if (!this._chatTranscripts.has(key)) {
            this._writeTranscript(key, early);
        }
    }

    /**
     * The chat's saved bubbles and unsent text for the study on screen and its open session, or null.
     * Each call returns copies, so the panel never edits what is kept here.
     */
    public getChatTranscript(): { messages: ChatTranscriptMessage[]; draft: string } | null {
        const saved = this._chatTranscripts.get(this._chatKey());
        if (!saved) {
            return null;
        }
        return { messages: saved.messages.map(message => ({ ...message })), draft: saved.draft };
    }

    /** Saves the chat's bubbles for the study on screen and its open session. */
    public saveChatMessages(messages: ChatTranscriptMessage[]): void {
        const key = this._chatKey();
        const saved = this._chatTranscripts.get(key);
        this._writeTranscript(key, { messages, draft: saved?.draft ?? '' });
    }

    /**
     * Saves the chat's unsent text for the study on screen and its open session. The chat input calls
     * this on every keystroke (memory only, never storage), so closing the chat cannot lose it.
     */
    public saveChatDraft(draft: string): void {
        const key = this._chatKey();
        const saved = this._chatTranscripts.get(key);
        this._writeTranscript(key, { messages: saved?.messages ?? [], draft: draft ?? '' });
    }

    /**
     * The chat panel registers while it is mounted (and listening for replies). While none is, the
     * service keeps replies and spoken text in the transcript; while one is, the panel does. Exactly
     * one of the two records each line, so nothing shows twice.
     */
    public attachChatPanel(): () => void {
        this._chatPanelsAttached += 1;
        let attached = true;
        return () => {
            if (attached) {
                attached = false;
                this._chatPanelsAttached = Math.max(0, this._chatPanelsAttached - 1);
            }
        };
    }

    /**
     * Records which study and session a typed turn was sent from, so its reply can be filed there
     * even when it arrives after another study (or session) was opened.
     */
    private _noteTurnOwner(): void {
        this._pendingTurns.push({ ...this._chatOwner(), voice: false });
        this._lastInputWasVoice = false;
    }

    /**
     * Records the study of a spoken line (assistant-js sends it by itself, with no study). The
     * study is the one listening started on: a line still arriving from study A after study B was
     * opened is A's. With no listening period, it is the study listening last started on, else the
     * study on screen.
     */
    private _noteSpokenTurn(): void {
        const period = this._speechPeriod;
        const owner: TurnOwner = period
            ? { study: period.study, sessionId: period.sessionId }
            : { study: this._listeningStudy ?? this.getClientId(), sessionId: null };
        this._lastSpokenTurn = owner;
        this._lastInputWasVoice = true;
        this._pendingTurns.push({ ...owner, voice: true });
    }

    /**
     * The study and session the reply now being published belongs to (null: unknown, shown nowhere).
     *
     * assistant-js reports a successful reply only when nothing else is waiting: text typed or spoken
     * during a turn is sent together with it, and only that combined reply is reported. So a success
     * answers every pending turn; if those turns span two studies, it shows in neither. A failed turn
     * is reported even when more is waiting, so it answers only the oldest.
     */
    private _takeReplyOwner(failed = false): TurnOwner | null {
        if (this._pendingTurns.length > 0) {
            if (failed) {
                const { study, sessionId } = this._pendingTurns.shift()!;
                return { study, sessionId };
            }
            const turns = this._pendingTurns.splice(0);
            const study = turns[0].study;
            if (turns.some(turn => turn.study !== study)) {
                return null;
            }
            return { study, sessionId: turns[turns.length - 1].sessionId };
        }
        if (this._agentOnOtherStudy || (this._sessionStudy && this._sessionStudy !== this.getClientId())) {
            // The agent may still be on the previous study's session: not this study's reply.
            return null;
        }
        if (this._lastInputWasVoice && this._lastSpokenTurn) {
            // A later reply to speech (e.g. a second spoken group): the study it was spoken on, which
            // may no longer be on screen. Remaining gap: if the user also speaks on the new study
            // before the previous study's reply lands, that reply is taken as the new study's.
            return { ...this._lastSpokenTurn };
        }
        return this._chatOwner();
    }

    /**
     * The same commands, each skipped (answering SKIPPED_OTHER_STUDY) while the turn that calls it
     * belongs to another study than the one on screen. Other extensions wrap the commands they
     * register on the agent with this (e.g. the report commands).
     */
    public guardCommandsForStudyOnScreen<T extends Record<string, any>>(commands: T): T {
        return guardCommandsForStudyOnScreen(commands, this) as T;
    }

    /**
     * True unless the turn now running belongs to a study that is no longer on screen. Tools check
     * this before they act, so a turn started on study A never writes into study B's report.
     * Unknown (nothing pending, last input typed) is true.
     */
    public isTurnForStudyOnScreen(): boolean {
        const study = this.getClientId();
        if (this._agentOnOtherStudy) {
            // The agent is still on the previous study's session (this study's is not open yet).
            return false;
        }
        if (this._pendingTurns.length > 0) {
            return this._pendingTurns.every(turn => turn.study === study);
        }
        if (this._lastInputWasVoice && this._lastSpokenTurn) {
            return this._lastSpokenTurn.study === study;
        }
        return true;
    }

    /** The raw end of a turn for the chat panel's session, with whose turn it answers. */
    private _publishTurnEnded(
        payload: { result?: string; toolCalls?: number; failed?: boolean; errorCode?: string } | undefined,
        owner: { study: string; sessionId: string | null } | null,
        hadExecutionError: boolean,
        answered: ReadonlyArray<{ study: string; sessionId: string | null }> = [],
    ): void {
        this._lastReplyOwner = owner ? { ...owner } : { study: '', sessionId: null };
        let forOpenChat = true;
        try {
            forOpenChat = this.isReplyForOpenChat();
        } finally {
            this._lastReplyOwner = null;
        }
        try {
            this._assistantStateService?.publishTurnEnded?.({
                result: typeof payload?.result === 'string' ? payload.result : '',
                toolCalls: payload?.toolCalls ?? 0,
                failed: !!payload?.failed,
                ...(payload?.failed && typeof payload?.errorCode === 'string' ? { errorCode: payload.errorCode } : {}),
                hadExecutionError,
                forOpenChat,
                ...(forOpenChat ? {} : { endsOpenChatTurn: this._endsOpenChatTurn(answered) }),
            });
        } catch (err) {
            console.warn('[OHIFAssistantService] a turn-end subscriber failed:', errorLabel(err));
        }
    }

    /**
     * A reply not shown in the open chat still ended the open chat's wait when it answered a turn sent
     * from the open chat in the open chat's own session: text typed there joined the previous study's
     * turn, and assistant-js answers both in this one reply. A reply that answered only the previous
     * study's turns, or turns of another session, leaves the open chat's own turn waiting.
     */
    private _endsOpenChatTurn(answered: ReadonlyArray<TurnOwner>): boolean {
        const current = this._chatOwner();
        return answered.some(
            turn =>
                this._ownsOpenChat(turn) &&
                answered.some(other => other.study !== current.study && !!other.sessionId && other.sessionId !== turn.sessionId),
        );
    }

    /** No reply will come for the turns in flight: the chat stops waiting (typing dots, input lock). */
    private _publishTurnAbandoned(): void {
        try {
            this._assistantStateService?.publishTurnEnded?.({
                result: '', toolCalls: 0, failed: false, hadExecutionError: false, forOpenChat: true, abandoned: true,
            });
        } catch {
            // state service may already be gone
        }
    }

    /** Publishes a reply, remembering whose turn it answers (see isReplyForOpenChat). */
    private _publishReply(text: string, owner: { study: string; sessionId: string | null } | null): void {
        this._lastReplyOwner = owner ? { ...owner } : { study: '', sessionId: null };
        try {
            this._assistantStateService?.publishAiMessage(text);
        } finally {
            this._lastReplyOwner = null;
        }
    }

    /** The chat reply for one finished turn: its text, the tool-only fallback, or the failure line. */
    private _publishTurnResult(
        payload: { result?: string; toolCalls?: number; failed?: boolean; errorCode?: string } | undefined,
        owner: TurnOwner | null,
        hadExecutionError: boolean,
        answered: ReadonlyArray<TurnOwner> = [],
    ): void {
        this._publishTurnEnded(payload, owner, hadExecutionError, answered);
        if (payload?.failed) {
            this._publishReply(failedTurnMessage(payload.errorCode), owner);
            return;
        }
        const text = (payload?.result ?? '').trim();
        if (text) {
            this._publishReply(text, owner);
            return;
        }
        // Tool-only success: show the same fallback as the reporting tray.
        // A tool throw with no follow-up text is failed: false, toolCalls: 0:
        // show the fixed failure line, not an empty bubble.
        // Otherwise publish '' so injectMessage clears the typing dots.
        if ((payload?.toolCalls ?? 0) > 0) {
            this._publishReply('Updated the report.', owner);
        } else if (hadExecutionError) {
            this._publishReply(ASSISTANT_TURN_FAILED, owner);
        } else {
            this._publishReply('', owner);
        }
    }

    /** Listeners for the end of each Assistant turn (Reporting's Auto-generate). */
    private _turnEndListeners = new Set<(turn: AssistantTurnEnd) => void>();

    /** Called once at the end of every Assistant turn. Returns an unsubscribe function. */
    public onTurnEnd(listener: (turn: AssistantTurnEnd) => void): () => void {
        this._turnEndListeners.add(listener);
        return () => {
            this._turnEndListeners.delete(listener);
        };
    }

    /** Listeners for the start of each Assistant turn (a typed send or a spoken line). */
    private _turnStartListeners = new Set<() => void>();

    /**
     * Called when a turn is sent: a typed message or a final spoken line. Reporting notes the report data
     * then, so only a turn that changes it regenerates. Returns an unsubscribe function.
     */
    public onTurnStart(listener: () => void): () => void {
        this._turnStartListeners.add(listener);
        return () => {
            this._turnStartListeners.delete(listener);
        };
    }

    private _notifyTurnStart(): void {
        for (const listener of [...this._turnStartListeners]) {
            try {
                listener();
            } catch (err) {
                console.warn('[OHIFAssistantService] a turn-start listener failed:', errorLabel(err));
            }
        }
    }

    private _notifyTurnEnd(turn: AssistantTurnEnd): void {
        for (const listener of [...this._turnEndListeners]) {
            try {
                listener(turn);
            } catch (err) {
                console.warn('[OHIFAssistantService] a turn-end listener failed:', errorLabel(err));
            }
        }
    }

    /** True when `owner` is the study and session on screen. A null owner answers another study. */
    private _ownsOpenChat(owner: { study: string; sessionId: string | null } | null): boolean {
        if (!owner) {
            return false;
        }
        const current = this._chatOwner();
        if (owner.study !== current.study) {
            return false;
        }
        return !owner.sessionId || !current.sessionId || owner.sessionId === current.sessionId;
    }

    /**
     * While a reply is being published: true when it answers a turn of the study and session on
     * screen. A reply to another study (or session) must not show in this chat. Outside a published
     * reply (typing dots cleared on destroy, a dropped send) this is true.
     */
    public isReplyForOpenChat(): boolean {
        const owner = this._lastReplyOwner;
        if (!owner) {
            return true;
        }
        const current = this._chatOwner();
        if (owner.study !== current.study) {
            return false;
        }
        return !owner.sessionId || !current.sessionId || owner.sessionId === current.sessionId;
    }

    /**
     * While the chat is closed its panel is unmounted, so nothing listens for replies or spoken
     * text. Keep them in the transcript so they are there when the chat is opened again. A reply
     * goes to the study and session of the turn it answers: a reply to another study is dropped
     * (never shown in this one), and a reply to another session of this study is added to that
     * session's saved chat only if it has one (otherwise its server history shows it).
     */
    private _watchClosedChat(): void {
        const state = this._assistantStateService;
        if (typeof state?.subscribe !== 'function') {
            return;
        }
        const keep = (content: unknown, sender: 'bot' | 'user') => {
            const { text: raw, turnId } = sender === 'user' ? userMessageOf(content) : { text: typeof content === 'string' ? content : '', turnId: undefined };
            const text = raw.trim();
            if (!text) {
                return;
            }
            const current = this._chatOwner();
            let key = OHIFAssistantService._transcriptKey(current.study, current.sessionId);
            if (sender === 'bot' && this._lastReplyOwner) {
                const owner = this._lastReplyOwner;
                if (owner.study !== current.study) {
                    return;
                }
                if (owner.sessionId && current.sessionId && owner.sessionId !== current.sessionId) {
                    key = OHIFAssistantService._transcriptKey(owner.study, owner.sessionId);
                    if (this._chatPanelsAttached > 0 && !this._chatTranscripts.has(key)) {
                        return;
                    }
                } else if (this._chatPanelsAttached > 0) {
                    return; // the open panel shows it and saves it
                }
            } else if (this._chatPanelsAttached > 0) {
                return;
            }
            const saved = this._chatTranscripts.get(key);
            if (!saved) {
                // Never start a saved chat from a lone line: on reopen it would hide the session's
                // own history. The server history shows this line instead.
                return;
            }
            this._writeTranscript(key, {
                messages: [...saved.messages, { content: text, sender, ...(turnId === undefined ? {} : { turnId }) }],
                draft: saved.draft,
            });
        };
        const replyEvent = state.EVENTS?.AI_RESPONDED;
        if (replyEvent) {
            state.subscribe(replyEvent, (message: unknown) => keep(message, 'bot'));
        }
        const userEvent = state.EVENTS?.USER_MESSAGE;
        if (userEvent) {
            state.subscribe(userEvent, (message: unknown) => keep(message, 'user'));
        }
        // A resent spoken turn replaces its bubble in the saved chat too.
        const revisedEvent = state.EVENTS?.USER_MESSAGE_REVISED;
        if (revisedEvent) {
            state.subscribe(revisedEvent, (revision: { turnId?: unknown; previous?: unknown; text?: unknown } | null) => {
                const text = typeof revision?.text === 'string' ? revision.text.trim() : '';
                if (!text || this._chatPanelsAttached > 0) {
                    return; // the open panel shows it and saves it
                }
                const current = this._chatOwner();
                const key = OHIFAssistantService._transcriptKey(current.study, current.sessionId);
                const saved = this._chatTranscripts.get(key);
                if (!saved) {
                    return;
                }
                const messages = reviseUserBubble(saved.messages, revision ?? {}, text);
                this._writeTranscript(key, { messages, draft: saved.draft });
            });
        }
        // Another study opened (forgetSessionOfOtherStudy, or a session of it selected): the previous
        // study's saved chats and unsent text are dropped at once.
        const sessionEvent = state.EVENTS?.ACTIVE_SESSION_CHANGED;
        if (sessionEvent) {
            state.subscribe(sessionEvent, () => this._dropTranscriptsExcept(this.getClientId()));
        }
    }

    /**
     * The server's messages of `sessionId`, or null when they cannot be read. The chat uses this on
     * reopen to pick up messages the session gained elsewhere (e.g. the standalone report editor) meanwhile.
     */
    public async fetchSessionMessages(sessionId: string): Promise<Array<{ role: string; content: string }> | null> {
        try {
            return await this._loadSessionMessages(sessionId);
        } catch (error) {
            if (isSessionExpiredError(error)) {
                this._markSessionExpired();
            }
            return null;
        }
    }

    /**
     * True when a user token is available (sync check; the token itself is resolved later). There is no PAT
     * path in the browser any more: a PAT never belongs in a browser config.
     */
    private _hasCredential(): boolean {
        try {
            if (localStorage.getItem('_hartrent')?.trim()) {
                return true;
            }
        } catch {
            // storage unavailable
        }
        const configToken = window?.config?.accessToken;
        if (typeof configToken === 'function' || (typeof configToken === 'string' && configToken.trim())) {
            return true;
        }
        return !!OHIFAssistantService.readRadtToken();
    }

    /** Creates the Assistant once a credential exists. Safe to call repeatedly. */
    private _ensureAgent(): any {
        if (this._assistantAgentInstance) {
            return this._assistantAgentInstance;
        }
        if (!this._hasCredential()) {
            if (!this._loggedNoCredentials) {
                this._loggedNoCredentials = true;
                console.log('Deferring Assistant initialization: no access token available yet');
            }
            return null;
        }

        try {
            // Reporting registers the report tools once the agent exists (registerCommands).
            const agent = new Assistant({
                apiUrl: resolveHartrenApiUrl(window.config),
                clientId: this.getClientId(),
                commands: {},
                threshold: 1000,
                getAccessToken: () => this.getAccessToken(),
                onUnauthorized: (rejected: string) => this._handleUnauthorized(rejected),
                // Speaker is off by default and never changes mic state.
                muted: true,
            } as any);

            agent.onResult((payload: {
                result?: string;
                toolCalls?: number;
                failed?: boolean;
                errorCode?: string;
            }) => {
                const hadExecutionError = this._hadExecutionError;
                this._hadExecutionError = false;
                // Whose turn this answers: it may come after another study or session was opened.
                // Which turns this reply answers, before they are taken.
                const answered = payload?.failed ? this._pendingTurns.slice(0, 1) : this._pendingTurns.slice();
                const owner = this._takeReplyOwner(!!payload?.failed);
                try {
                    this._publishTurnResult(payload, owner, hadExecutionError, answered);
                } finally {
                    // Reporting regenerates once per turn that changed Report data.
                    this._notifyTurnEnd({
                        toolCalls: payload?.toolCalls ?? 0,
                        failed: !!payload?.failed,
                        sessionChanged: !this._ownsOpenChat(owner),
                    });
                }
            });

            agent.onStateChange((state: any) => {
                // Once an automatic start is listening, later dictation failures are shown as usual.
                if (this._micStartedAutomatically && state?.isListening === true) {
                    this._micStartedAutomatically = false;
                }
                this._assistantStateService?.setAssistantState(state);
            });

            // The speech service could not start (or stopped for good): say so instead of failing silently.
            agent.onError?.((error: any) => this._handleAgentError(error));

            // assistant-js 2.6.0+: one bubble per turn sent, with the exact grouped text.
            // An older client has no onUserTurn: then each final speech piece shows, as before.
            const turnsFromAgent = typeof agent.onUserTurn === 'function';
            if (turnsFromAgent) {
                agent.onUserTurn((turn: UserTurnEvent) => this._publishUserTurn(turn));
            }
            // Display only. Older clients have no onRecognitionResult. Nothing here is sent.
            agent.onRecognitionResult?.((spoken: { transcript?: string; timestamp?: number } | null) => {
                this._publishSpokenTranscript(spoken, !turnsFromAgent);
            });
            // Interim (partial) results are not subscribed to: nothing shows while the user is
            // still talking, and only finals reach the chat.
            this._watchSpeechBoundaries();

            // Created late (after setAssistantEnabled ran with no agent): apply the requested state.
            if (this._enabledStateSet && typeof agent.enable === 'function') {
                agent.enable(this.assistantEnabled);
            }
            this._assistantAgentInstance = agent;
            // Recreate after destroy() (remount, reopen, bfcache) must keep the existing session.
            if (this._sessionId) {
                agent.setSession(this._sessionId);
            }
        } catch (error) {
            // Retried on the next access (e.g. after the token arrives); log the failure only once.
            if (!this._loggedInitError) {
                this._loggedInitError = true;
                console.error('[OHIFAssistantService] Assistant initialization failed:', errorLabel(error));
            }
        }
        return this._assistantAgentInstance;
    }

    /**
     * Shows "Dictation is unavailable" when dictation cannot start or has stopped for good, in our own
     * fixed words per error code (never the library's or the server's text); the same code is shown at
     * most once every 10 seconds. Retries and voice-reply errors are not shown.
     */
    private _handleAgentError(error: any): void {
        const rawCode = typeof error?.code === 'string' ? error.code : '';
        // A rejected speech-socket token surfaces as transcription-failed, not a speech outage.
        // Other dictation codes keep their own text even if a session earlier expired.
        const code =
            this._sessionError && rawCode === 'transcription-failed' ? 'session-expired' : rawCode;
        const base = OHIFAssistantService.dictationUnavailableMessage(code);
        const message = base && code === 'audio-setup-failed'
            ? OHIFAssistantService.withMicFailureReason(base, error?.detail, error?.reason)
            : base;
        if (!message) {
            // Only a tool / engage ExecutionError should mark the turn. Speech
            // retries and speak errors also have a message but must not.
            if (error?.message === EXECUTION_ERROR_MESSAGE) {
                this._hadExecutionError = true;
            }
            return;
        }
        // Dictation stopped for good (not a retry). If the speech client still reports listening,
        // end that dead session, so the Assistant shows idle and the next click starts listening
        // again instead of stopping. A client that already ended it is not stopped twice.
        // Read before stopping: stopping clears the automatic-start flag.
        const automaticStart = this._micStartedAutomatically;
        if (error?.final !== false && this._recognitionIsActive() === true) {
            this.stopListening(true);
        }
        // An automatic start on load that fails is not something the user asked for: stay quiet.
        if (automaticStart) {
            return;
        }
        const now = Date.now();
        if (this._lastDictationNotice && this._lastDictationNotice.code === code && now - this._lastDictationNotice.at < 10000) {
            return;
        }
        this._lastDictationNotice = { code, at: now };
        this._servicesManager?.services?.uiNotificationService?.show?.({
            title: 'Assistant',
            message,
            type: 'error',
        });
    }

    /**
     * Our own fixed user-facing text for each dictation error code, or null when it is not shown.
     * The library's message is never shown.
     */
    public static dictationUnavailableMessage(code: string): string | null {
        if (Object.prototype.hasOwnProperty.call(DICTATION_UNAVAILABLE_MESSAGES, code)) {
            return DICTATION_UNAVAILABLE_MESSAGES[code];
        }
        return code.startsWith('mic-') ? DICTATION_MIC_MESSAGE : null;
    }

    /**
     * Adds the browser's reason to the microphone start failure text, e.g.
     * "... could not be started (NotReadableError: the microphone is in use or was interrupted)."
     * A permission denial, a missing or odd-looking name and anything else unknown add nothing but the
     * bare name; the browser's raw message is never shown.
     */
    public static withMicFailureReason(message: string, detail?: unknown, reason?: unknown): string {
        const name = typeof detail === 'string' && /^[A-Za-z]{1,40}$/.test(detail) ? detail : '';
        if (!name || MIC_DENIAL_NAMES.has(name)) {
            return message;
        }
        const words = reason === 'vad-asset-failed'
            ? 'the speech detection model could not be loaded'
            : MIC_FAILURE_REASONS[name];
        const suffix = words ? `${name}: ${words}` : name;
        return message.replace(/\.?$/, ` (${suffix}).`);
    }

    /** The agent, created on first access once a credential is available. */
    private get _assistantAgent(): any {
        return this._ensureAgent();
    }

    /**
     * The hosted viewer's user token. The viewer takes `_radt` out of the address bar at startup and
     * keeps it in sessionStorage (or in memory when storage is unavailable). The URL (fragment, then
     * query string for older links) is still checked first, for the moment before that runs.
     */
    public static readRadtToken(): string | null {
        try {
            const fromUrl =
                new URLSearchParams(window.location.hash.replace(/^#/, '')).get('_radt')?.trim() ||
                new URLSearchParams(window.location.search).get('_radt')?.trim();
            if (fromUrl) {
                return fromUrl;
            }
        } catch {
            // no usable location
        }
        try {
            const stored = sessionStorage.getItem('_radt')?.trim();
            if (stored) {
                return stored;
            }
        } catch {
            // storage unavailable
        }
        const inMemory = (window as any).__hartrenLaunchToken;
        return typeof inMemory === 'string' && inMemory.trim() ? inMemory.trim() : null;
    }

    private _getApiBase(): string {
        return resolveHartrenApiUrl(window.config);
    }

    private async _resolveBearerToken(): Promise<string | null> {
        return this._resolveTokenFromConfig();
    }

    private async _loadSessionMessages(
        sessionId: string
    ): Promise<Array<{ role: string; content: string }>> {
        const loadRes = await this._authorizedFetch(`${this._getApiBase()}/sessions/load`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sessionId, includeMessages: true }),
        });

        if (!loadRes.ok) {
            console.warn(`[OHIFAssistantService] sessions/load failed: ${loadRes.status}`);
            return [];
        }

        const payload = await loadRes.json();
        return parseSessionLoadMessages(payload?.messages);
    }

    /**
     * Makes sure there is an active session (and so a report), the same way the chat panel does:
     * resume the latest one for this study, otherwise create one. Reporting needs this because the
     * chat panel may never have been opened. Concurrent callers share one attempt, and so do the
     * chat panel and Reporting when both start on load: every automatic start goes through here.
     * `resumeLatest: false` (the chat panel, when it shows saved bubbles) never resumes an existing
     * session over them, and creates one only when there is none. It does not change an attempt
     * that is already running.
     */
    public ensureSession(options: { resumeLatest?: boolean } = {}): Promise<boolean> {
        const resumeLatest = options.resumeLatest !== false && resolveHartrenConfig().sessionStartMode !== 'new';
        this.forgetSessionOfOtherStudy();
        if (this._sessionId) {
            return Promise.resolve(true);
        }
        if (!this._assistantAgent) {
            return Promise.resolve(false);
        }
        if (!this._ensureSessionPromise) {
            const attempt: Promise<boolean> = (async () => {
                try {
                    const clientId = this.getClientId();
                    const sessions = await this.fetchSessions(clientId);
                    if (this.getClientId() !== clientId) {
                        return false; // another study was opened meanwhile; its own call opens its session
                    }
                    if (resumeLatest) {
                        await this.resumeLatestSessionIfNeeded(sessions, clientId);
                    }
                    if (!this._sessionId && this.getClientId() === clientId) {
                        await this.createAndStartNewSession();
                    }
                } catch (error) {
                    console.error('[OHIFAssistantService] ensureSession failed:', errorLabel(error));
                    if (isSessionExpiredError(error)) {
                        this._markSessionExpired();
                    }
                } finally {
                    // A study switch may have started a newer attempt: leave that one alone.
                    // Only the current attempt may turn the mic off; a superseded A→B→C
                    // attempt must not stop C's reconnect with a false error.
                    if (this._ensureSessionPromise === attempt) {
                        this._ensureSessionPromise = null;
                        if (!this._sessionId) this._stopListeningIfUnbound();
                    }
                }
                return !!this._sessionId;
            })();
            this._ensureSessionPromise = attempt;
        }
        return this._ensureSessionPromise;
    }

    /**
     * A session belongs to one study (its clientId is the StudyInstanceUID). When the viewer now shows
     * another study (opened without reloading the page), the previous study's session is let go, so
     * this study's own latest session is resumed, or a new one created for it. Returns true when it
     * let one go.
     */
    public forgetSessionOfOtherStudy(clientId: string = this.getClientId()): boolean {
        const known = (id: string | null | undefined) => !!id && id !== UNKNOWN_STUDY;
        if (!known(clientId) || !known(this._sessionStudy) || clientId === this._sessionStudy) {
            return false;
        }
        this._sessionId = null;
        this._reportId = null;
        this._pendingHistoryMessages = null;
        this._sessionHistoryLoaded = false;
        this._sessionStudy = null;
        this._ensureSessionPromise = null;
        this._agentOnOtherStudy = true;
        this._assistantStateService.publishActiveSessionChanged?.(null, []);
        return true;
    }

    /** A published reply or a typed send ends the utterance, so the same words can show again. */
    private _endUtterance(): void {
        this._utteranceText = null;
        this._utteranceAt = null;
    }

    /**
     * Session adoption does not start a listening period. It only retires the one already
     * captured, including when the viewer later comes back to the same study.
     */
    private _watchSpeechBoundaries(): void {
        if (this._speechBoundariesWatched) return;
        this._speechBoundariesWatched = true;
        const state = this._assistantStateService;
        const sessionEvent = state?.EVENTS?.ACTIVE_SESSION_CHANGED;
        if (typeof state?.subscribe === 'function' && sessionEvent) {
            state.subscribe(sessionEvent, ({ sessionId }: { sessionId: string | null }) => {
                if (this._speechPeriod && sessionId !== this._speechPeriod.sessionId) {
                    this._speechPeriod = null;
                }
            });
        }
        const replyEvent = state?.EVENTS?.AI_RESPONDED;
        if (typeof state?.subscribe === 'function' && replyEvent) {
            state.subscribe(replyEvent, () => this._endUtterance());
        }
    }

    /** Records study, session, and a new period id. Unknown study or no session does not arm. */
    private _captureSpeechOwnership(): void {
        this._endUtterance();
        this._spokenTimestamps = new Set();
        const study = this.getClientId();
        this._listeningStudy = study && study !== UNKNOWN_STUDY ? study : null;
        const sessionId = this._sessionId;
        if (!sessionId || !study || study === UNKNOWN_STUDY) {
            this._speechPeriod = null;
            return;
        }
        this._speechSerial += 1;
        this._speechPeriod = { id: this._speechSerial, study, sessionId };
    }

    /** Drops the captured period. A later final cannot revive it. */
    private _retireSpeechPeriod(): void {
        this._speechPeriod = null;
        this._lastTurnBubble = null;
    }

    /**
     * While the mic is on, close the current dictation socket and open a new one on the
     * same agent, bound to the session already set on the agent. assistant-js
     * startRecognition is a no-op while a transport is already open, so we stop first.
     * The host does not call getUserMedia; a second one can only happen inside the package.
     * If starting the new socket fails, the mic turns off and the usual dictation error is shown.
     */
    private _rebindDictationIfListening(): void {
        if (this._recognitionIsActive() !== true) return;
        const agent = this._assistantAgentInstance;
        if (!agent) return;
        this._retireSpeechPeriod();
        try {
            agent.stopListening(true);
            this._captureSpeechOwnership();
            agent.startListening();
        } catch (error) {
            this._retireSpeechPeriod();
            try { agent.stopListening?.(true); } catch { /* already stopped */ }
            this._handleAgentError({ code: 'transcription-failed', message: (error as Error)?.message });
            return;
        }
        if (this._recognitionIsActive() !== true) {
            this._retireSpeechPeriod();
            this._handleAgentError({ code: 'transcription-failed' });
        }
    }

    /** After a failed session open, a live mic has nothing to bind to: turn it off with the usual error. */
    private _stopListeningIfUnbound(): void {
        if (this._sessionId) return;
        if (this._recognitionIsActive() !== true) return;
        this.stopListening(true);
        this._handleAgentError({ code: 'transcription-failed' });
    }

    /**
     * Shows one user bubble for a final from the listening period that was started and not
     * since closed. Empty text is ignored. The same timestamp, or the same text inside a short
     * window, is one utterance. Timestamps are never compared to the epoch or to the page clock.
     * Nothing is sent to the API.
     */
    private _publishSpokenTranscript(spoken: { transcript?: string; timestamp?: number } | null | undefined, show = true): void {
        const transcript = typeof spoken?.transcript === 'string' ? spoken.transcript.trim() : '';
        if (!transcript) {
            return;
        }
        // Every spoken line is a turn assistant-js sends, shown here or not: note whose study it is.
        this._noteSpokenTurn();
        this._notifyTurnStart();
        const period = this._speechPeriod;
        if (!period) {
            return;
        }
        if (this.getClientId() !== period.study || this._sessionId !== period.sessionId) {
            this._retireSpeechPeriod();
            return;
        }
        if (!show) {
            return; // the bubble comes from onUserTurn
        }
        const at = spoken?.timestamp;
        if (typeof at === 'number' && Number.isFinite(at)) {
            if (this._spokenTimestamps.has(at)) {
                return;
            }
            const sameUtterance = this._utteranceText === transcript
                && this._utteranceAt != null
                && at >= this._utteranceAt
                && at - this._utteranceAt < SAME_UTTERANCE_MS;
            this._spokenTimestamps.add(at);
            if (sameUtterance) {
                return;
            }
            this._utteranceText = transcript;
            this._utteranceAt = at;
        }
        this._assistantStateService?.publishUserMessage?.(transcript);
    }

    /**
     * One user bubble per spoken turn assistant-js sent, with the exact grouped text, not one
     * per final speech piece. Typed text already has its bubble, so only the spoken part shows. The
     * same ownership rules as a final: the listening period that was started and not since closed,
     * on the study and session it started on. A resend with clearLast (the dropped turn's text plus
     * newer speech) replaces the previous turn's bubble. Nothing is sent from here.
     */
    private _publishUserTurn(turn: UserTurnEvent | null | undefined): void {
        const text = typeof turn?.spokenText === 'string' ? turn.spokenText.trim() : '';
        const previous = this._lastTurnBubble;
        this._lastTurnBubble = null;
        if (!text) {
            return;
        }
        const period = this._speechPeriod;
        if (!period) {
            return;
        }
        if (this.getClientId() !== period.study || this._sessionId !== period.sessionId) {
            this._retireSpeechPeriod();
            return;
        }
        const state = this._assistantStateService;
        if (turn?.clearLast && previous && typeof state?.publishUserMessageRevised === 'function') {
            this._lastTurnBubble = { turnId: previous.turnId, text };
            state.publishUserMessageRevised(previous.text, text, previous.turnId);
            return;
        }
        const turnId = ++this._turnSerial;
        this._lastTurnBubble = { turnId, text };
        state?.publishUserMessage?.(text, turnId);
    }

    /** Resumes the latest of `sessions` (this study's), unless a session of this study is already open. */
    public async resumeLatestSessionIfNeeded(sessions: SessionEntry[], clientId: string = this.getClientId()): Promise<void> {
        this.forgetSessionOfOtherStudy(clientId);
        if (this._sessionHistoryLoaded) {
            return;
        }

        const latest = getLatestSessionEntry(sessions);
        if (!latest) {
            return;
        }

        await this.selectSession(latest.sessionId, getReportId(latest));
    }

    public addMessage(newMessage: string, fromAssistant = true): void {
        this._endUtterance();
        // A send queued with botDelay (~1s) can land after destroy() while the
        // iframe is still CSS-hidden. Do not rebuild the agent in that window.
        if (this._viewerHidden && !this._assistantAgentInstance) {
            // Clear typing dots set at 400 ms when the send is dropped in the hidden window.
            try {
                this._assistantStateService?.publishAiMessage('');
            } catch {
                // state service may already be gone
            }
            this._publishTurnAbandoned();
            // The typed message stays in the chat as a user bubble with no reply: say that it was not sent.
            if (newMessage.trim()) {
                try {
                    this._assistantStateService?.publishTurnEnded?.({
                        result: NOT_SENT_VIEWER_HIDDEN,
                        notSent: true,
                        toolCalls: 0,
                        failed: false,
                        hadExecutionError: false,
                        forOpenChat: true,
                    });
                    this._assistantStateService?.publishAiMessage(NOT_SENT_VIEWER_HIDDEN);
                } catch {
                    // state service may already be gone
                }
            }
            return;
        }
        if (!this._assistantAgent) {
            return;
        }
        this.forgetSessionOfOtherStudy();
        if (!this._sessionId && this._agentOnOtherStudy) {
            // Never into the other study's session: open this study's first, then send.
            void this.ensureSession().then(ok => {
                if (ok) {
                    this.addMessage(newMessage, fromAssistant);
                } else {
                    console.warn('[OHIFAssistantService] message not sent: no session for this study');
                }
            });
            return;
        }
        if (this._sessionId) {
            this._assistantAgent.setSession(this._sessionId);
        }
        this._noteTurnOwner();
        this._notifyTurnStart();
        this._assistantAgent.addMessage(newMessage, fromAssistant);
    }

    public async transcribeAudio(file: File): Promise<string> {
        const formData = new FormData();
        formData.append('audioFile', file);

        const transcribeUrl = `${this._getApiBase()}/speech/filetranscription`;
        const response = await this._authorizedFetch(transcribeUrl, {
            method: 'POST',
            body: formData,
        });

        if (!response.ok) {
            throw new Error(`Transcription failed: ${response.status} ${response.statusText}`);
        }

        const responseText = await response.text();
        try {
            const parsed = JSON.parse(responseText);
            return parsed?.transcript ?? responseText;
        } catch {
            return responseText;
        }
    }

    /** True when the open report is signed and cannot accept dictation or edits. */
    public isReportLocked(): boolean {
        return this._servicesManager?.services?.reportingStateService?.getState?.()?.status === 'signed';
    }

    /**
     * The user asked for the microphone (the mic button): later dictation failures are shown again.
     */
    public noteUserMicRequest(): void {
        this._userUsedMic = true;
        this._micStartedAutomatically = false;
    }

    /**
     * Starts the microphone because the host page asked on load, not because the user clicked it.
     * A dictation failure of this start shows no toast; the mic state still shows it is unavailable.
     *
     * The host request can arrive after the user already used the mic. Then the mic session is the
     * user's own, so it is not marked automatic: when the user used the mic button, when recognition
     * is already active (or its state is unknown), or while a start still waits for its session.
     */
    public startListeningAutomatically(): void {
        const userSession =
            this._userUsedMic || this._recognitionIsActive() !== false || this.isListeningPending();
        if (!userSession) {
            this._micStartedAutomatically = true;
        }
        this.startListening();
    }

    public startListening(): void {
        if (this.isReportLocked()) {
            return;
        }
        // Dictation can start (e.g. the mic button) before the Reporting panel or the chat panel
        // was ever opened. Without a session of the study on screen, open or resume one first, so
        // the dictated turns attach to a real session. See _startListeningWithSession.
        if (this._assistantAgent && this._recognitionIsActive() === false) {
            this.forgetSessionOfOtherStudy();
            if (!this._sessionId) {
                this._startListeningWithSession();
                return;
            }
        }
        // assistant-js startRecognition does nothing while recognition is already in
        // progress. A study or session switch rebinds first (see _rebindDictationIfListening),
        // so a call here while already listening only keeps the current transport. Unknown
        // state stays disarmed.
        if (this._recognitionIsActive() !== false) {
            this._assistantAgent?.startListening();
            return;
        }
        this._captureSpeechOwnership();
        this._assistantAgent?.startListening();
    }

    /**
     * Opens (or resumes) the session of the study on screen, then starts listening bound to it.
     * A stop, a newer start, turning the Assistant off, destroy, or another study opened meanwhile
     * retires this start, so listening never begins afterwards. A failed session open leaves the
     * mic off and shows the usual dictation notice; the optimistic mic state of the UI is reset.
     */
    private _startListeningWithSession(): void {
        if (this._sessionListenPending !== null) {
            return; // already waiting for the session
        }
        const start = ++this._sessionListenSerial;
        this._sessionListenPending = start;
        const study = this.getClientId();
        this.ensureSession().then(
            ok => {
                if (this._sessionListenPending !== start) return;
                this._sessionListenPending = null;
                if (this._viewerHidden || this.getClientId() !== study) return;
                if (ok && this._sessionId) {
                    if (this.isReportLocked()) {
                        this.stopListening(true);
                        return;
                    }
                    this._assistantAgentInstance?.setSession(this._sessionId);
                    this.startListening();
                    return;
                }
                this._handleAgentError({ code: 'transcription-failed' });
                const agent = this._assistantAgentInstance;
                if (agent && typeof agent.getState === 'function') {
                    this._assistantStateService?.setAssistantState?.(agent.getState());
                }
            },
            () => {
                if (this._sessionListenPending === start) this._sessionListenPending = null;
            }
        );
    }

    /**
     * True while a start waits for its session to open. Recognition has not started yet, so the
     * agent's isListening is still false; the UI treats this as listening so a second mic tap or
     * hiding the widget can cancel the start.
     */
    public isListeningPending(): boolean {
        return this._sessionListenPending !== null;
    }

    /** Retires a start that is still waiting for its session. */
    private _cancelSessionListen(): void {
        if (this._sessionListenPending === null) return;
        this._sessionListenPending = null;
        this._sessionListenSerial += 1;
    }

    /**
     * assistant-js 2.3.0 keeps listening in a private field and returns it from
     * getState().isListening. There is no public isListening. Missing getState, or a
     * value that is not a boolean, stays disarmed.
     */
    private _recognitionIsActive(): boolean | null {
        const agent = this._assistantAgent;
        if (!agent || typeof agent.getState !== 'function') {
            return null;
        }
        let state: { isListening?: unknown } | null = null;
        try {
            state = agent.getState();
        } catch {
            return null;
        }
        if (!state || typeof state.isListening !== 'boolean') {
            return null;
        }
        return state.isListening;
    }

    public stopListening(forceStop = false): void {
        // A stopped start is no longer pending, so a later failure is not that automatic start's.
        this._micStartedAutomatically = false;
        this._cancelSessionListen();
        this._assistantAgent?.stopListening(forceStop);
    }

    public async speak(message: string, onCompleteEvt: (() => void) | null = null): Promise<void> {
        await this._assistantAgent?.speak(message, onCompleteEvt);
    }

    public mute(): void {
        this._assistantAgent?.mute();
    }

    public unMute(): void {
        this._assistantAgent?.unMute();
    }

    public cancelMute(): void {
        this.unMute();
    }

    public turnOffGreeting(): void {
        this.speakGreetingMessage = false;
    }

    public speakGreeting(): boolean {
        return this.speakGreetingMessage;
    }

    public isAssistantEnabled(): boolean {
        return this.assistantEnabled;
    }

    public setAssistantEnabled(assistantEnable: boolean): void {
        this.assistantEnabled = assistantEnable;
        this._enabledStateSet = true;
        if (!assistantEnable) {
            this._cancelSessionListen();
        }

        if (!this._assistantAgent?.enable) {
            this._assistantStateService?.publishAssistantChanged();
            return;
        }

        this._assistantAgent.enable(assistantEnable);
        this._assistantStateService.publishAssistantChanged();

        if (!this.assistantEnabled && this._recognitionIsActive()) {
            this._assistantAgent.stopListening(true);
        }
    }

    // Intentionally no-op: SDK stopSession issues DELETE /sessions/{id}, which we avoid.
    public stopSession(): void {}

    /**
     * Tears down mic tracks, VAD, speech sockets, AudioContext and speechSynthesis.
     * Does not DELETE the server session. Idempotent. The next access recreates the agent.
     */
    public destroy(): void {
        this._viewerHidden = true;
        this._cancelSessionListen();
        this._hadExecutionError = false;
        this._clearViewerReturn?.();
        this._listenForViewerReturn();
        const agent = this._assistantAgentInstance;
        this._assistantAgentInstance = null;
        // The destroyed agent drops in-flight results, so no reply is owed to those turns.
        this._pendingTurns = [];
        try {
            agent?.destroy?.();
        } catch {
            // already torn down
        }
        // If the viewer is hidden mid-reply, the in-flight result will never
        // arrive (the destroyed agent drops it). End the turn so typing dots clear.
        try {
            this._assistantStateService?.publishAiMessage('');
        } catch {
            // state service may already be gone
        }
        this._publishTurnAbandoned();
    }

    /**
     * The iframe stays mounted (CSS-hidden) so timers can still fire. The next
     * real user gesture means the viewer is showing again and the agent may be rebuilt.
     */
    private _listenForViewerReturn(): void {
        if (this._viewerReturnBound) return;
        this._viewerReturnBound = true;
        const onReturn = () => {
            this._viewerHidden = false;
            this._clearViewerReturn?.();
        };
        window.addEventListener('pointerdown', onReturn, true);
        window.addEventListener('keydown', onReturn, true);
        this._clearViewerReturn = () => {
            window.removeEventListener('pointerdown', onReturn, true);
            window.removeEventListener('keydown', onReturn, true);
            this._viewerReturnBound = false;
            this._clearViewerReturn = null;
        };
    }

    public getAgent() {
        return this._assistantAgent;
    }

    /**
     * The current agent, or null. Does not create one. Use this for read-only UI
     * (speaker, mic state, level) so a pagehide destroy is not immediately undone.
     */
    public getExistingAgent() {
        return this._assistantAgentInstance;
    }

    public getSessionId(): string | null {
        return this._sessionId;
    }

    public getReportId(): string | null {
        return this._reportId;
    }

    public getPendingHistoryMessages(): Array<{ role: string; content: string }> | null {
        return this._pendingHistoryMessages;
    }

    public clearPendingHistoryMessages(): void {
        this._pendingHistoryMessages = null;
    }

    /** User-facing text when a 401 persisted after a refresh, or null. */
    public getSessionError(): string | null {
        return this._sessionError;
    }

    private _viewerAuth(): ViewerAuthClient | null {
        return getViewerAuthClient();
    }

    private _markSessionExpired(): void {
        this._sessionError = SESSION_EXPIRED_MESSAGE;
        // Signed out in effect: no earlier conversation stays in memory.
        this.clearChatTranscripts();
        this._assistantStateService?.publishActiveSessionChanged(null, []);
    }

    private _clearSessionError(): void {
        if (!this._sessionError) {
            return;
        }
        this._sessionError = null;
        this._assistantStateService?.publishActiveSessionChanged(
            this._sessionId,
            this._pendingHistoryMessages ?? []
        );
    }

    /**
     * Drop a stale expired flag when the viewer signs in again or the status otherwise changes.
     * Any change of sign-in status (sign-out, picking another tenant, signing in as someone else)
     * also drops every saved chat and unsent text.
     */
    private _watchAuthStatus(): void {
        const api = (typeof window !== 'undefined' ? (window as any).hartrenViewerAuth : null);
        if (typeof api?.subscribe !== 'function') {
            return;
        }
        try {
            this._lastAuthStatus = typeof api.getStatus === 'function' ? (api.getStatus() ?? null) : null;
        } catch {
            this._lastAuthStatus = null;
        }
        api.subscribe((status?: string) => {
            let next: string | null = typeof status === 'string' ? status : null;
            if (next === null && typeof api.getStatus === 'function') {
                try {
                    next = api.getStatus() ?? null;
                } catch {
                    next = null;
                }
            }
            if (next !== this._lastAuthStatus || next === 'signed-out') {
                this.clearChatTranscripts();
            }
            this._lastAuthStatus = next;
            this._clearSessionError();
        });
    }

    /**
     * After a 401: one shared refresh, or null when the session is gone.
     * Assistant (Assistant.onUnauthorized) and session fetch use this.
     * With no viewerAuth client, re-ask the accessToken getter (assistant-js 2.3.0 would
     * otherwise skip that fallback because onUnauthorized is always passed).
     */
    private async _handleUnauthorized(rejectedToken?: string | null): Promise<string | null> {
        this._offerSignInAfterStoredTokenRefused(rejectedToken);
        const auth = this._viewerAuth();
        const next = auth
            ? await auth.handleUnauthorized(rejectedToken)
            : await this._resolveBearerToken();
        const usable = typeof next === 'string' && next && next !== rejectedToken ? next : null;
        if (usable) {
            this._clearSessionError();
            return usable;
        }
        // Only "expired after a refresh" when a bearer was actually sent and could not be replaced.
        if (rejectedToken) {
            this._sessionError = SESSION_EXPIRED_MESSAGE;
            this.clearChatTranscripts();
        }
        return null;
    }

    /**
     * A refused token that came from localStorage._hartrent (a developer override) would otherwise
     * leave the panels saying the session expired, with no way to sign in. Say once in the console
     * what happened and, when there is no other sign-in, install Sign in with Hartren.
     */
    private _offerSignInAfterStoredTokenRefused(rejectedToken?: string | null): void {
        if (!rejectedToken || this._storedTokenHintShown || this._viewerAuth()) {
            return;
        }
        let stored: string | null = null;
        try {
            stored = localStorage.getItem('_hartrent')?.trim() || null;
        } catch {
            return;
        }
        if (!stored || stored !== rejectedToken) {
            return;
        }
        this._storedTokenHintShown = true;
        console.warn('[OHIFAssistantService] localStorage._hartrent was refused; remove it to use Sign in with Hartren.');
        try {
            installPopupSignIn(window, {}, { ignoreStoredToken: true });
        } catch (error) {
            console.warn('[OHIFAssistantService] Sign in with Hartren could not be set up:', errorLabel(error));
        }
    }

    /**
     * fetch for /api/sessions (and file transcription): viewerAuth.fetch when present (bearer,
     * one refresh + retry on 401), otherwise getAccessToken plus one handleUnauthorized retry.
     * A 401 that remains after a token was sent throws SessionExpiredError. A 401 with no
     * token (signed out, tenant not picked) is returned as-is so the sign-in prompt can show.
     */
    private async _authorizedFetch(input: string, init: RequestInit = {}): Promise<Response> {
        const auth = this._viewerAuth();
        if (auth) {
            const token = await auth.getAccessToken();
            const response = await auth.fetch(input, init);
            if (response.status === 401) {
                if (token) {
                    throw new SessionExpiredError();
                }
                return response;
            }
            if (token) {
                this._clearSessionError();
            }
            return response;
        }

        const token = await this._resolveBearerToken();
        const headers = new Headers(init.headers);
        if (token) {
            headers.set('Authorization', `Bearer ${token}`);
        }
        let response = await fetch(input, { ...init, headers });
        if (response.status === 401) {
            const next = await this._handleUnauthorized(token);
            if (next && next !== token) {
                headers.set('Authorization', `Bearer ${next}`);
                response = await fetch(input, { ...init, headers });
            }
        }
        if (response.status === 401) {
            if (token) {
                throw new SessionExpiredError();
            }
            return response;
        }
        if (token) {
            this._clearSessionError();
        }
        return response;
    }

    public getAccessToken = async (): Promise<string> => {
        try {
            return (await this._resolveBearerToken()) ?? '';
        } catch (error) {
            console.error('[OHIFAssistantService] access token error:', errorLabel(error));
            throw error;
        }
    };

    public async fetchSessions(clientId: string): Promise<SessionEntry[]> {
        const url = `${this._getApiBase()}/sessions?clientId=${encodeURIComponent(clientId)}`;

        try {
            const res = await this._authorizedFetch(url, { method: 'GET' });
            if (!res.ok) {
                console.warn(`[OHIFAssistantService] fetchSessions failed: ${res.status}`);
                return [];
            }
            return await res.json() as SessionEntry[];
        } catch (err) {
            if (isSessionExpiredError(err)) {
                throw err;
            }
            console.error('[OHIFAssistantService] fetchSessions error:', errorLabel(err));
            return [];
        }
    }

    public async selectSession(sessionId: string, reportId: string | null): Promise<void> {
        const clientId = this.getClientId();
        const messages = await this._loadSessionMessages(sessionId);
        if (this.getClientId() !== clientId) {
            // Another study was opened meanwhile: this session is not its report.
            return;
        }

        this._sessionId = sessionId;
        this._reportId = reportId;
        this._sessionHistoryLoaded = true;
        this._sessionStudy = clientId;
        this._agentOnOtherStudy = false;
        this._sessionError = null;
        this._pendingHistoryMessages = messages.length > 0 ? messages : null;
        this._adoptEarlyTranscript(clientId, sessionId);

        this._assistantAgent?.setSession(sessionId);
        void this._sendStudyContext(sessionId, clientId);

        this._assistantStateService.publishActiveSessionChanged(sessionId, messages);
        // Publish retires the old period; rebind keeps the mic on and opens a new socket.
        this._rebindDictationIfListening();
    }

    private _failNewSession(): null {
        this._assistantStateService.publishActiveSessionChanged(null, []);
        return null;
    }

    public async createAndStartNewSession(): Promise<SessionEntry | null> {
        const clientId = this.getClientId();

        this._sessionId = null;
        this._reportId = null;
        this._pendingHistoryMessages = null;
        this._sessionHistoryLoaded = false;
        this._sessionStudy = null;
        this._sessionError = null;

        try {
            const createRes = await this._authorizedFetch(`${this._getApiBase()}/sessions`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ clientId }),
            });

            if (!createRes.ok) {
                console.error(`[OHIFAssistantService] createAndStartNewSession failed: ${createRes.status}`);
                return this._failNewSession();
            }

            const payload = await createRes.json();
            const newSessionId: string | null = payload?.sessionId ?? null;
            const newReportId: string | null = payload?.reportId ?? null;

            if (!newSessionId) {
                return this._failNewSession();
            }

            if (this.getClientId() !== clientId) {
                // Another study was opened meanwhile. The session stays on the server for its own
                // study and is resumed when that study is opened again.
                return null;
            }

            this._sessionId = newSessionId;
            this._reportId = newReportId;
            this._sessionHistoryLoaded = true;
            this._sessionStudy = clientId;
            this._agentOnOtherStudy = false;
            this._adoptEarlyTranscript(clientId, newSessionId);

            // Named after the study, so the session is recognisable in the standalone report editor. Best effort:
            // a session without a name still works.
            void this._nameSession(newSessionId, clientId);
            void this._sendStudyContext(newSessionId, clientId);

            this._assistantAgent?.setSession(newSessionId);
            this._assistantStateService.publishActiveSessionChanged(newSessionId, []);
            this._rebindDictationIfListening();

            return {
                clientId,
                sessionId: newSessionId,
                createdAt: payload?.session?.createdAt ?? new Date().toISOString(),
                sessionMetaData: newReportId ? JSON.stringify({ report_id: newReportId }) : undefined,
            };
        } catch (err) {
            console.error('[OHIFAssistantService] createAndStartNewSession error:', errorLabel(err));
            if (isSessionExpiredError(err)) {
                this._markSessionExpired();
            }
            return this._failNewSession();
        }
    }

    /** Gives a new session the study's name (patient · study description · date), if the study has one. */
    private async _nameSession(sessionId: string, studyInstanceUID: string): Promise<boolean> {
        const name = sessionNameOf(this._getStudyInstance(studyInstanceUID));
        if (!name) {
            return false;
        }
        try {
            const nameUrl = `${this._getApiBase()}/sessions/${encodeURIComponent(sessionId)}/name`;
            const res = await this._authorizedFetch(nameUrl, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name }),
            });
            if (!res.ok) {
                console.warn(`[OHIFAssistantService] naming the session failed: ${res.status}`);
            }
            return res.ok;
        } catch (err) {
            console.warn('[OHIFAssistantService] naming the session failed:', errorLabel(err));
            return false;
        }
    }

    /** Sessions that already have the study context, so it is sent once per session. */
    private _studyContextSent = new Set<string>();

    /** The confirmed order's exam reason and the report it belongs to, set by the Reporting panel. */
    private _orderIndication: { reportId: string; reason: string } | null = null;

    /** Per session, the number of the latest Study context started: an older one still waiting is dropped. */
    private _studyContextSeq = new Map<string, number>();

    /** Study context sends run one at a time, so the server always ends with the newest one. */
    private _studyContextChain: Promise<unknown> = Promise.resolve();

    /**
     * The exam reason of the order(s) a report answers (null: none) changed. The server reads the report's confirmed orders
     * itself and lets the order's reason win over the DICOM indication, so this only sends the Study context again
     * for a session of that same report, for the server to refresh the statement and the order items. Best effort.
     */
    public setOrderIndication(reason: string | null, reportId: string | null): void {
        const text = reason && reason.trim() ? reason : null;
        if (text === null || !reportId) {
            const previous = this._orderIndication;
            if (previous && (!reportId || previous.reportId === reportId)) {
                this._orderIndication = null;
                this._resendStudyContextForReport(previous.reportId);
            }
            return;
        }
        if (this._orderIndication?.reportId === reportId && this._orderIndication.reason === text) {
            return;
        }
        this._orderIndication = { reportId, reason: text };
        this._resendStudyContextForReport(reportId);
    }

    private _resendStudyContextForReport(reportId: string | null): void {
        const sessionId = this.getSessionId();
        if (!sessionId || !this._sessionStudy) {
            return;
        }
        if (reportId && this._reportId !== reportId) {
            return;
        }
        this._studyContextSent.delete(sessionId);
        void this._sendStudyContext(sessionId, this._sessionStudy);
    }

    /**
     * Sends the study's clinical header values (age, sex, modality, descriptions, body part, contrast,
     * indication; never name or MRN) for the Assistant to read. Best effort,
     * once per session: the chat works without it.
     */
    private async _sendStudyContext(sessionId: string, studyInstanceUID: string): Promise<boolean> {
        if (this._studyContextSent.has(sessionId)) {
            return false;
        }
        // DICOM values only: the server merges the report's confirmed order, so a new order reason is a resend trigger.
        const fieldsNow = () =>
            studyContextFieldsOf(this._getStudyInstance(studyInstanceUID), this._getSeriesDescriptions(studyInstanceUID));
        if (!fieldsNow()) {
            return false;
        }
        this._studyContextSent.add(sessionId);
        const seq = (this._studyContextSeq.get(sessionId) ?? 0) + 1;
        this._studyContextSeq.set(sessionId, seq);
        const latest = () => this._studyContextSeq.get(sessionId) === seq;

        const post = async (): Promise<boolean> => {
            if (!latest()) {
                // A newer context for this session was started while this one waited: it carries the newest values.
                return false;
            }
            // Built when it is sent, not when it was asked for, so it holds the newest reason.
            const fields = fieldsNow();
            if (!fields) {
                if (latest()) {
                    this._studyContextSent.delete(sessionId);
                }
                return false;
            }
            // The study context belongs to the report: it goes to the Report API for the session's report.
            const reportId = this._reportId;
            if (!reportId || this._sessionId !== sessionId) {
                if (latest()) {
                    this._studyContextSent.delete(sessionId);
                }
                return false;
            }
            try {
                const res = await this._setStudyContext(sessionId, reportId, fields);
                if (!res.ok) {
                    if (latest()) {
                        this._studyContextSent.delete(sessionId);
                    }
                    console.warn(`[OHIFAssistantService] sending the study context failed: ${res.status}`);
                } else {
                    this._reloadReportItems();
                }
                return res.ok;
            } catch (err) {
                if (latest()) {
                    this._studyContextSent.delete(sessionId);
                }
                console.warn('[OHIFAssistantService] sending the study context failed:', errorLabel(err));
                return false;
            }
        };
        const result = this._studyContextChain.then(post, post);
        this._studyContextChain = result.catch(() => undefined);
        return result;
    }

    /** The server saved the study context items; the Reporting panel reads the report again so they show now, not at Generate or reload. Best effort. */
    private _reloadReportItems(): void {
        try {
            void Promise.resolve(this._servicesManager.services.reportingDataService?.reloadItems?.()).catch(() => undefined);
        } catch {
            // The items are saved; the panel shows them at the next load.
        }
    }

    /**
     * The Report API study context call, in the shape of the SDK core's reports.setStudyContext(reportId, fields):
     * POST /StructuredReport/StudyContext?session&structuredReportId with { fields }.
     */
    private _setStudyContext(sessionId: string, reportId: string, fields: StudyContextFields): Promise<Response> {
        const query = new URLSearchParams({ session: sessionId, structuredReportId: reportId });
        return this._authorizedFetch(`${this._getApiBase()}/StructuredReport/StudyContext?${query.toString()}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ fields }),
        });
    }

    /**
     * Tells the Assistant a report was generated: POST /Assistant/Context with kind "reportGenerated".
     * The server adds a fixed context line, once per session. Best effort.
     */
    public async sendReportGeneratedContext(): Promise<boolean> {
        const sessionId = this.getSessionId();
        if (!sessionId) {
            return false;
        }
        try {
            const res = await this._authorizedFetch(`${this._getApiBase()}/Assistant/Context`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ session: sessionId, kind: 'reportGenerated' }),
            });
            if (!res.ok) {
                console.warn(`[OHIFAssistantService] sending the report-generated context failed: ${res.status}`);
            }
            return res.ok;
        } catch (err) {
            console.warn('[OHIFAssistantService] sending the report-generated context failed:', errorLabel(err));
            return false;
        }
    }

    /** The series descriptions of a loaded study's display sets. */
    private _getSeriesDescriptions(studyInstanceUID: string): unknown[] {
        try {
            const services = this._servicesManager.services;
            const displaySetService = services.displaySetService ?? services.DisplaySetService;
            const sets: any[] = displaySetService?.getActiveDisplaySets?.() ?? [];
            // As _getStudyInstance: the named study's series, else the only loaded study's.
            const ofStudy = sets.filter(ds => ds?.StudyInstanceUID === studyInstanceUID);
            const onlyStudy = new Set(sets.map(ds => ds?.StudyInstanceUID)).size === 1;
            return (ofStudy.length || !onlyStudy ? ofStudy : sets)
                .map(ds => ds?.SeriesDescription ?? ds?.instances?.[0]?.SeriesDescription ?? ds?.instance?.SeriesDescription);
        } catch {
            return [];
        }
    }

    /** One naturalised instance of a loaded study: the active viewport's, else any display set of it. */
    private _getStudyInstance(studyInstanceUID: string): unknown {
        try {
            const services = this._servicesManager.services;
            const displaySetService = services.displaySetService ?? services.DisplaySetService;
            if (!displaySetService) {
                return null;
            }
            const sets: any[] = displaySetService.getActiveDisplaySets?.() ?? [];
            // Only that study: with several studies loaded, another one's patient must not name it.
            const onlyStudy = new Set(sets.map(ds => ds?.StudyInstanceUID)).size === 1 ? sets[0] : null;
            const set = sets.find(ds => ds?.StudyInstanceUID === studyInstanceUID) ?? onlyStudy;
            return set?.instances?.[0] ?? set?.instance ?? null;
        } catch {
            return null;
        }
    }

    /**
     * Resolves the bearer token. The refreshing viewerAuth getter (or config.accessToken function)
     * wins over localStorage._hartrent, a stale static copy that must not shadow it in prod.
     */
    private async _resolveTokenFromConfig(): Promise<string | null> {
        const auth = this._viewerAuth();
        if (auth) {
            const token = await auth.getAccessToken();
            return typeof token === 'string' && token.trim() ? token.trim() : null;
        }

        let fromConfig: unknown = null;
        if (typeof window?.config?.accessToken === 'function') {
            fromConfig = await window.config.accessToken();
            if (typeof fromConfig === 'string' && fromConfig.trim()) {
                return fromConfig.trim();
            }
            // A getter is present: do not fall back to _hartrent even when it returned nothing.
            return OHIFAssistantService.readRadtToken();
        }
        fromConfig = window?.config?.accessToken ?? null;
        if (typeof fromConfig === 'string' && fromConfig.trim()) {
            return fromConfig.trim();
        }

        try {
            const fromStorage = localStorage.getItem('_hartrent')?.trim() || null;
            if (fromStorage) {
                return fromStorage;
            }
        } catch {
            // storage unavailable
        }

        return OHIFAssistantService.readRadtToken();
    }

    /** The StudyInstanceUID of the study shown in the active viewport, if there is one. */
    private _getActiveStudyInstanceUID(): string | undefined {
        try {
            const services = this._servicesManager.services;
            // OHIF registers the display set service under both names.
            const displaySetService = services.displaySetService ?? services.DisplaySetService;
            const { viewports, activeViewportId } = services.viewportGridService.getState();
            if (activeViewportId == null) {
                return undefined;
            }
            const displaySetInstanceUID = viewports.get(activeViewportId)?.displaySetInstanceUIDs?.[0];
            if (!displaySetInstanceUID) {
                return undefined;
            }
            return displaySetService.getDisplaySetByUID(displaySetInstanceUID)?.StudyInstanceUID;
        } catch {
            return undefined;
        }
    }

    /**
     * The study this session was opened for. Unlike `getClientId()`, this does not follow a prior
     * dragged into the active viewport when the address has no `StudyInstanceUIDs`.
     */
    public getSessionStudy(): string | null {
        return this._sessionStudy;
    }

    /**
     * The study the report is for (sessions use it as their clientId): the first `StudyInstanceUIDs`
     * of the address the viewer was opened on, else the study in the active viewport. The address
     * comes first, so a prior dragged into the active viewport does not take the report away.
     */
    public getClientId(): string {
        // The site puts the study UID in the fragment; older links use the query string.
        const uid =
            new URLSearchParams(window.location.hash.replace(/^#/, '')).get('StudyInstanceUIDs') ||
            new URLSearchParams(window.location.search).get('StudyInstanceUIDs');
        const fromAddress = uid ? uid.split(',')[0].trim() : '';
        return fromAddress || this._getActiveStudyInstanceUID() || UNKNOWN_STUDY;
    }
}

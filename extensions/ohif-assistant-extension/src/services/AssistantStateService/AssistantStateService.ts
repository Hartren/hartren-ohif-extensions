import { PubSubService } from '@ohif/core';

/** One finished Assistant turn (see EVENTS.TURN_ENDED). */
export interface AssistantTurnEnded {
    result: string;
    toolCalls: number;
    failed: boolean;
    /** The assistant client's error code of a failed turn (for example ContentFiltered), when it gave one. */
    errorCode?: string;
    /** A tool or engage error was reported during the turn. */
    hadExecutionError: boolean;
    /** False when the turn belongs to another study or session than the one on screen. */
    forOpenChat: boolean;
    /**
     * When the turn is not for the open chat: true when it still answered a turn sent from the open
     * chat (text typed there joined the previous study's turn), so the open chat stops waiting.
     */
    endsOpenChatTurn?: boolean;
    /** No reply will come (the agent was torn down, or the send was dropped). */
    abandoned?: boolean;
    /** The message was not sent; the result is a notice, not an Assistant reply. */
    notSent?: boolean;
}

export default class AssistantStateService extends PubSubService {
    static EVENTS = {
        STATE_CHANGED: 'event::AssistantStateService:stateChanged',
        AI_RESPONDED: 'event::AssistantStateService:airesponded',
        /**
         * The end of one Assistant turn, as the agent reported it: { result, toolCalls, failed,
         * hadExecutionError, forOpenChat, abandoned? }. The chat panel's session applies the reply rules.
         */
        TURN_ENDED: 'event::AssistantStateService:turnended',
        USER_MESSAGE: 'event::AssistantStateService:usermessage',
        /** { previous, text }: a resent turn (clearLast) replaces the bubble of the turn it re-sends. */
        USER_MESSAGE_REVISED: 'event::AssistantStateService:usermessagerevised',
        ASSISTANT_STATE_CHANGED: 'event::AssistantStateService:assistantstatechanged',
        ASSISTANT_VOICE_STATE_CHANGED: 'event::AssistantStateService:assistantvoicestatechanged',
        SESSION_HISTORY_LOADED: 'event::AssistantStateService:sessionHistoryLoaded',
        ACTIVE_SESSION_CHANGED: 'event::AssistantStateService:activeSessionChanged',
        CHAT_PANEL_REQUEST: 'event::AssistantStateService:chatPanelRequest',
        CHAT_PANEL_VISIBILITY_CHANGED: 'event::AssistantStateService:chatPanelVisibilityChanged',
        ASSISTANT_WIDGET_VISIBILITY_CHANGED: 'event::AssistantStateService:assistantWidgetVisibilityChanged',
    };

    /** Remembered show/hide for the floating Assistant widget (toolbar Assistant button). */
    static WIDGET_VISIBLE_KEY = 'hartren.assistant.widgetVisible';

    public static REGISTRATION = {
        // Note the canonical name of lower camel case backEndService
        name: 'assistantStateService',
        create: ({
            servicesManager,
            commandsManager,
            configuration,
            extensionManager }) => {
            return new AssistantStateService({
                servicesManager,
                commandsManager,
                configuration,
                extensionManager
            });
        },
    };

    constructor(_options: {
        servicesManager?: unknown;
        commandsManager?: unknown;
        configuration?: unknown;
        extensionManager?: unknown;
    } = {}) {
        super(AssistantStateService.EVENTS);
    }

    public publishAiMessage(message) {
        this._broadcastEvent(AssistantStateService.EVENTS.AI_RESPONDED, message);
    }
    /** A turn ended: its reply, or that no reply will come. The chat panel feeds it into the chat session. */
    public publishTurnEnded(turn: AssistantTurnEnded) {
        this._broadcastEvent(AssistantStateService.EVENTS.TURN_ENDED, turn);
    }

    /**
     * A user bubble, same string the chat panel appends for typed text. A spoken turn also
     * passes its turn id, and the payload is then `{ text, turnId }` (see userMessageOf).
     */
    public publishUserMessage(message: string, turnId?: number) {
        this._broadcastEvent(AssistantStateService.EVENTS.USER_MESSAGE, typeof turnId === 'number' ? { text: message, turnId } : message);
    }
    /** The bubble of spoken turn `turnId`, which read `previous`, now reads `text` (a dropped turn resent with newer speech). */
    public publishUserMessageRevised(previous: string, text: string, turnId?: number) {
        this._broadcastEvent(AssistantStateService.EVENTS.USER_MESSAGE_REVISED, { previous, text, ...(typeof turnId === 'number' ? { turnId } : {}) });
    }
    public publishAssistantChanged() {
        this._broadcastEvent(AssistantStateService.EVENTS.ASSISTANT_STATE_CHANGED, {});
    }
    public setAssistantState(state) {
        this._broadcastEvent(AssistantStateService.EVENTS.ASSISTANT_VOICE_STATE_CHANGED, { state });
    }
    public publishSessionHistory(messages: Array<{ role: string; content: string }>) {
        this._broadcastEvent(AssistantStateService.EVENTS.SESSION_HISTORY_LOADED, messages);
    }

    public publishActiveSessionChanged(
        sessionId: string | null,
        messages: Array<{ role: string; content: string }>
    ) {
        this._broadcastEvent(AssistantStateService.EVENTS.ACTIVE_SESSION_CHANGED, { sessionId, messages });
    }

    /** True only while the Assistant chat tab is mounted (the active tab in the right panel). */
    private _chatPanelVisible = false;

    public isChatPanelVisible(): boolean {
        return this._chatPanelVisible;
    }

    /** AssistantPanel sets this on mount and clears it on unmount. */
    public setChatPanelVisible(visible: boolean): void {
        if (this._chatPanelVisible === visible) return;
        this._chatPanelVisible = visible;
        // The Assistant logo shows open or closed from this.
        this._broadcastEvent(AssistantStateService.EVENTS.CHAT_PANEL_VISIBILITY_CHANGED, { visible });
    }

    /** Ask the layout to open or close the Assistant chat panel. Visibility follows the tab mount. */
    public requestChatPanel(open: boolean): void {
        this._broadcastEvent(AssistantStateService.EVENTS.CHAT_PANEL_REQUEST, { open });
    }

    /** The floating Assistant widget starts shown. A stored '0' hides it until the toolbar button is used again. */
    private _assistantWidgetVisible = readAssistantWidgetVisible();

    public isAssistantWidgetVisible(): boolean {
        return this._assistantWidgetVisible;
    }

    public setAssistantWidgetVisible(visible: boolean): void {
        if (this._assistantWidgetVisible === visible) return;
        this._assistantWidgetVisible = visible;
        writeAssistantWidgetVisible(visible);
        this._broadcastEvent(AssistantStateService.EVENTS.ASSISTANT_WIDGET_VISIBILITY_CHANGED, { visible });
    }

}

function readAssistantWidgetVisible(): boolean {
    try {
        const raw = localStorage.getItem(AssistantStateService.WIDGET_VISIBLE_KEY);
        if (raw === '0') return false;
        if (raw === '1') return true;
    } catch {
        // private mode / blocked storage
    }
    return true;
}

function writeAssistantWidgetVisible(visible: boolean): void {
    try {
        localStorage.setItem(AssistantStateService.WIDGET_VISIBLE_KEY, visible ? '1' : '0');
    } catch {
        // private mode / blocked storage
    }
}

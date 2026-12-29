// The parts of the Reporting UI package this extension uses. The package ships a UMD bundle without
// type declarations, so they are declared here.
declare module '@hartren/reporting-ui' {
  import type * as React from 'react';

  export interface AssistantChatLine {
    readonly who: string;
    readonly text: string;
  }
  export interface AssistantChatSessionLine extends AssistantChatLine {
    readonly who: 'me' | 'ai' | 'err';
    readonly turnId?: number;
  }
  export interface AssistantTurnResult {
    readonly result?: string | null;
    readonly toolCalls?: number;
    readonly failed?: boolean;
    readonly sessionChanged?: boolean;
  }
  export interface AssistantTurnEnd {
    readonly toolCalls?: number;
    readonly failed?: boolean;
    readonly sessionChanged?: boolean;
  }
  export interface AssistantUserTurn {
    readonly spokenText?: string | null;
    readonly clearLast?: boolean;
  }
  export interface AssistantChatSessionOptions {
    readonly sendToAssistant?: (text: string) => void;
    readonly transcribeAudio?: (file: File) => Promise<string | null | undefined>;
    readonly isLocked?: () => boolean;
    readonly onTurnStart?: () => void;
    readonly onTurnEnd?: (turn: AssistantTurnEnd) => void;
    readonly onReplyShown?: (text: string) => void;
    readonly typeOutReplies?: boolean;
    readonly typeOutStepMs?: number;
    readonly typeOutChars?: number;
    readonly lockWhileReplying?: boolean;
    readonly dropLateReplies?: boolean;
    readonly failSilentToolError?: boolean;
    readonly historyPending?: boolean;
  }
  export interface AssistantChatSessionState {
    readonly lines: readonly AssistantChatSessionLine[];
    readonly history: readonly AssistantChatLine[];
    readonly historyShown: number;
    readonly historyFailed: boolean;
    readonly historyPending: boolean;
    readonly draft: string;
    readonly pending: string;
    readonly busy: boolean;
    readonly replying: boolean;
    readonly typing: boolean;
    readonly inputDisabled: boolean;
  }
  export class AssistantChatSession {
    constructor(options?: AssistantChatSessionOptions, owner?: string);
    readonly ownerRef: { current: string };
    readonly state: AssistantChatSessionState;
    readonly empty: boolean;
    setOptions(options: AssistantChatSessionOptions): void;
    setOwner(key: string): void;
    setDraft(draft: string): void;
    showEarlier(): void;
    showError(text?: string | null): void;
    receiveError(text?: string | null): void;
    showNotice(text?: string | null): void;
    receiveReply(turn?: AssistantTurnResult): void;
    showHeard(transcript?: string | null): void;
    showTurn(turn?: AssistantUserTurn | null): void;
    markTurnStart(): void;
    send(text: string): boolean;
    sendDraft(): boolean;
    pickWelcome(text: string): boolean;
    uploadAudio(file: File | null | undefined, isAudio: (file: File) => boolean, notAudioMessage: string): Promise<void>;
    loadHistory(load: (() => Promise<readonly AssistantChatLine[]>) | null): () => void;
    finishTyping(): void;
    dispose(): void;
  }
  export interface AssistantChatProps {
    readonly history: readonly AssistantChatLine[];
    readonly historyShown: number;
    readonly onShowEarlier: () => void;
    readonly historyFailed?: boolean;
    readonly log: readonly AssistantChatLine[];
    readonly pending?: string | null;
    readonly empty: boolean;
    readonly locked?: boolean;
    readonly inputDisabled?: boolean;
    readonly onWelcomePick?: (text: string) => void;
    /** Suggestion chips under the empty-chat greeting. None (the default) hides the chip row. */
    readonly suggestions?: readonly string[];
    readonly draft: string;
    readonly onDraftChange: (text: string) => void;
    readonly onSend: (event: React.FormEvent<HTMLFormElement>) => void;
    readonly onComposerKeyDown?: (event: React.KeyboardEvent<HTMLTextAreaElement>) => void;
    readonly onComposerPaste?: (event: React.ClipboardEvent<HTMLTextAreaElement>) => void;
    readonly onAudio?: (event: React.ChangeEvent<HTMLInputElement>) => void;
    /** Host content shown in place of the whole composer. The message history stays visible. */
    readonly composerReplacement?: React.ReactNode;
    readonly busy?: boolean;
    readonly logRef?: React.Ref<HTMLDivElement>;
    readonly inputRef?: React.Ref<HTMLTextAreaElement>;
  }
  export function AssistantChat(props: AssistantChatProps): React.ReactElement;
  export type AssistantChatSessionProps = Pick<
    AssistantChatProps,
    'history' | 'historyShown' | 'onShowEarlier' | 'historyFailed' | 'log' | 'pending' | 'empty' | 'draft' | 'onDraftChange' | 'onSend' | 'onWelcomePick' | 'busy' | 'inputDisabled'
  >;
  export function useAssistantChatSession(
    options?: AssistantChatSessionOptions,
    owner?: string,
  ): { session: AssistantChatSession; state: AssistantChatSessionState; chatProps: AssistantChatSessionProps };
}

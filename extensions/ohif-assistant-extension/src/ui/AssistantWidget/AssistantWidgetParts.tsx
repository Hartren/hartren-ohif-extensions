/**
 * Small pieces of the one Assistant widget that both hosts render: the optional name label
 * and the "suggestion waiting" dot beside the logo, the empty-chat suggestions, and the nudge.
 *
 * Kept byte-for-byte the same in the standalone report editor and in the OHIF viewer's Assistant
 * extension (src/ui/AssistantWidget/AssistantWidgetParts.tsx). Change both.
 */
import React from "react";
import {
  ASSISTANT_MOVE_HINT,
  ASSISTANT_MOVE_KEYS_TITLE,
  ASSISTANT_MOVE_LABEL,
  ASSISTANT_NAME,
  ASSISTANT_WAITING_LABEL,
  NUDGE_DISMISS_LABEL,
  NUDGE_GENERATE,
  NUDGE_RECORD,
  NUDGE_TEXT,
  WELCOME_DISMISS_LABEL,
  WELCOME_GREETING,
  WELCOME_SUGGESTIONS,
} from "./assistantWidget";

const CloseIcon = () => (
  <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false">
    <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

/** The X in the chat header. */
export function AssistantCloseButton({ onClose, label }: { onClose: () => void; label: string }) {
  return (
    <button type="button" className="htrn-aw-close" aria-label={label} title={label} onClick={onClose}>
      <CloseIcon />
    </button>
  );
}

/**
 * A focusable grip in the icon group: drag it like the rest of the group, or move the widget with
 * the arrow keys while it has focus.
 */
export function AssistantMoveHandle({
  onKeyDown,
  onClick,
  announcement = "",
}: {
  onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void;
  onClick?: (event: React.MouseEvent<HTMLElement>) => void;
  /** Read out politely after each arrow-key move. */
  announcement?: string;
}) {
  const hintId = `${React.useId()}-hint`;
  return (
    <>
      <button
        type="button"
        className="htrn-aw-move"
        aria-label={ASSISTANT_MOVE_LABEL}
        aria-describedby={hintId}
        title={ASSISTANT_MOVE_KEYS_TITLE}
        onKeyDown={onKeyDown}
        onClick={onClick}
      >
        <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false">
          <g fill="currentColor"><circle cx="9" cy="6" r="1.6" /><circle cx="15" cy="6" r="1.6" /><circle cx="9" cy="12" r="1.6" /><circle cx="15" cy="12" r="1.6" /><circle cx="9" cy="18" r="1.6" /><circle cx="15" cy="18" r="1.6" /></g>
        </svg>
      </button>
      <span id={hintId} className="htrn-aw-sr">{ASSISTANT_MOVE_HINT}</span>
      <span className="htrn-aw-sr" aria-live="polite" aria-atomic="true">{announcement}</span>
    </>
  );
}

/** The red dot on the logo while a suggestion waits (shown only while the chat is closed). */
export function AssistantWaitingDot({ show }: { show: boolean }) {
  if (!show) return null;
  return <span className="htrn-aw-dot" role="status" aria-label={ASSISTANT_WAITING_LABEL} />;
}

/** Optional "Assistant" text beside the closed logo. Hosts leave this off by default. */
export function AssistantNameLabel({ show }: { show: boolean }) {
  if (!show) return null;
  return <span className="htrn-aw-label" aria-hidden="true">{ASSISTANT_NAME}</span>;
}

/** Greeting and action chips, shown by the host whenever the chat is empty. */
export function AssistantWelcome({ onPick, onDismiss }: { onPick: (text: string) => void; onDismiss?: () => void }) {
  return (
    <div className="htrn-aw-welcome" role="group" aria-label="Assistant suggestions">
      <div className="htrn-aw-welcome-top">
        <p className="htrn-aw-welcome-text">{WELCOME_GREETING}</p>
        {onDismiss ? (
          <button type="button" className="htrn-aw-close" aria-label={WELCOME_DISMISS_LABEL} title={WELCOME_DISMISS_LABEL} onClick={onDismiss}>
            <CloseIcon />
          </button>
        ) : null}
      </div>
      <div className="htrn-aw-suggestions">
        {WELCOME_SUGGESTIONS.map((text) => (
          <button key={text} type="button" className="htrn-aw-chip" onClick={() => onPick(text)}>{text}</button>
        ))}
      </div>
    </div>
  );
}

/** The bubble from the logo after typing in Report data. */
export function AssistantNudge({ onGenerate, onRecord, onDismiss, generateDisabled = false, recordDisabled = false }: {
  onGenerate: () => void;
  onRecord: () => void;
  onDismiss: () => void;
  generateDisabled?: boolean;
  recordDisabled?: boolean;
}) {
  return (
    <div className="htrn-aw-nudge" role="status" aria-live="polite">
      <div className="htrn-aw-welcome-top">
        <p className="htrn-aw-nudge-text">{NUDGE_TEXT}</p>
        <button type="button" className="htrn-aw-close" aria-label={NUDGE_DISMISS_LABEL} title={NUDGE_DISMISS_LABEL} onClick={onDismiss}>
          <CloseIcon />
        </button>
      </div>
      <div className="htrn-aw-suggestions">
        <button type="button" className="htrn-aw-chip primary" onClick={onGenerate} disabled={generateDisabled}>{NUDGE_GENERATE}</button>
        <button type="button" className="htrn-aw-chip" onClick={onRecord} disabled={recordDisabled}>{NUDGE_RECORD}</button>
      </div>
    </div>
  );
}

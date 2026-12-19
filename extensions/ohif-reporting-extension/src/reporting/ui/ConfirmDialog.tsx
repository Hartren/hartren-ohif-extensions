import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';

interface Props {
  title: string;
  body: React.ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  /** The action is running: both buttons wait. */
  busy?: boolean;
  /** `danger` for deleting: the confirm button is red, not the gold of the panel's other actions. */
  tone?: 'default' | 'danger';
  /** The action cannot run yet (Sign with empty required fields): the confirm button stays off. */
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

const FOCUSABLE = 'button:not(:disabled)';

/**
 * Asks before something that cannot be taken back (signing) or that may overwrite work (Generate after
 * hand edits). A modal dialog: focus starts on Cancel, Tab stays inside, Escape and a click outside
 * cancel, and focus goes back to the button that opened it.
 */
export default function ConfirmDialog({
  title,
  body,
  confirmLabel,
  cancelLabel = 'Cancel',
  busy = false,
  tone = 'default',
  confirmDisabled = false,
  onConfirm,
  onCancel,
}: Props) {
  const titleId = useId();
  const bodyId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    cancelRef.current?.focus();
    return () => opener?.focus?.();
  }, []);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      if (!busy) {
        onCancel();
      }
      return;
    }
    if (event.key !== 'Tab') {
      return;
    }
    const buttons = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
    if (buttons.length === 0) {
      event.preventDefault();
      return;
    }
    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const overlay = (
    <div className="rr-dialog-overlay" onMouseDown={event => event.target === event.currentTarget && !busy && onCancel()}>
      <div
        ref={dialogRef}
        className={`rr-dialog rr-dialog--confirm${tone === 'danger' ? ' rr-dialog--danger' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        onKeyDown={onKeyDown}
      >
        <h3 id={titleId} className="rr-dialog-title">
          {title}
        </h3>
        <div id={bodyId} className="rr-dialog-body">
          {typeof body === 'string' ? <p>{body}</p> : body}
        </div>
        <div className="rr-dialog-actions">
          <button ref={cancelRef} type="button" className="rpt-outline-button" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </button>
          <button type="button" className="rpt-primary-button" onClick={onConfirm} disabled={busy || confirmDisabled}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
  return typeof document !== 'undefined' && document.body ? createPortal(overlay, document.body) : overlay;
}

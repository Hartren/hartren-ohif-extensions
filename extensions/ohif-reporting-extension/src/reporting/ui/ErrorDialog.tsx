import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { RenderFailure } from '../types';

interface Props {
  failure: RenderFailure;
  onClose: () => void;
  /** When set (Generate / Update failed), offers Regenerate without clearing the report. */
  onRegenerate?: () => void;
}

/** A failed request, shown over the report. Closes with the button or Escape. */
export default function ErrorDialog({ failure, onClose, onRegenerate }: Props) {
  const titleId = useId();
  const bodyId = useId();
  const primaryRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    primaryRef.current?.focus();
  }, []);

  const overlay = (
    <div className="rr-dialog-overlay">
      <div
        className="rr-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        onKeyDown={event => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            onClose();
          }
        }}
      >
        <h3 id={titleId} className="rr-dialog-title">
          {failure.title}
        </h3>
        <div id={bodyId} className="rr-dialog-body">
          {failure.messages.map((message, index) => (
            <p key={index}>{message}</p>
          ))}
        </div>
        <div className="rr-dialog-actions">
          {onRegenerate ? (
            <button ref={primaryRef} type="button" className="rpt-primary-button" onClick={onRegenerate}>
              Regenerate
            </button>
          ) : null}
          <button
            ref={onRegenerate ? undefined : primaryRef}
            type="button"
            className="rpt-outline-button"
            onClick={onClose}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
  return typeof document !== 'undefined' && document.body ? createPortal(overlay, document.body) : overlay;
}

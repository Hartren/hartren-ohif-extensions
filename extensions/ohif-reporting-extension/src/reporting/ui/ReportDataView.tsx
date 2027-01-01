import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useWheelScrollX } from '../../hooks/useWheelScrollX';
import LesionComparisonSection from './LesionComparisonSection';
import { priorLesionsFromItem, type PriorComparisonRow, type PriorLesion } from '../priorComparison';
import { toFailure } from '../api/ReportApiError';
import {
  DRAFT_GROUPS,
  ItemGroupDefinition,
  LETTER_GROUPS,
  NUMBERED_TYPES,
  describeMeasurement,
  formatMeasurement,
  groupItems,
  isImageItem,
  itemKey,
  itemNoun,
  OTHER_GROUP,
  itemSourceLabel,
  otherItems,
  otherTypes,
  measurementContextLine,
  parseMeasurement,
  isHubMeasurement,
  REPORT_INSTRUCTION_TYPE,
} from '../itemGroups';
import type { CurrentImageSource, ViewportImageAvailability } from '../currentImage';
import { ADD_IMAGE_ANSWERS } from '../assistant/commands';
import { PRIOR_ACCEPT, priorReportLabel } from '../priorReport';
import {
  formatImagePosition,
  formatMeasurementDisplay,
  groupMeasurementCandidatesByLesion,
  imageReferenceFromItem,
  srSourceKeyOfItem,
} from '../measurementDisplay';
import { priorReportSourceLabel, priorReportSourceMark } from '../autoLoadPriors';
import {
  DICOM_SR_BADGE_LABEL,
  buildDicomSrReportItems,
  filterNewDicomSrItems,
  isDicomSrItem,
  normalizeDicomSrPriorText,
  type DetectedDicomSr,
} from '../dicomSr';
import {
  candidateDraftText,
  candidateProvenanceLabel,
  candidateProvenanceTooltip,
  candidateReviewState,
  candidateViewportTarget,
  isExternalAiCandidateItem,
} from '../externalAi';
import type { CandidateViewportBridge } from '../../sdk/CandidateViewportBridge';
import { REPORTING_EVENTS } from '../service/events';
import { organForFinding } from '../template/findingOrgan';
import type ReportingDataService from '../service/ReportingDataService';
import type { EvidenceLink, EvidenceLinkChange, ReportItem } from '../types';
import { canLinkMeasurement, linkLabel, linkMeasurementChanged } from '../findingLinks';
import ConfirmDialog from './ConfirmDialog';
import { REPORT_ITEM_DRAG_TYPE } from './RichEditor';
import { SHOW_JUMP_BAR } from './features';
import { resolveHartrenConfig } from '../../sdk/hartrenConfig';
import { useServiceVersion } from './useServiceVersion';
import { MAX_IMAGE_BYTES } from '../imageLimits';

const EVENTS = [
  REPORTING_EVENTS.ITEMS_CHANGED,
  REPORTING_EVENTS.PRIOR_NOTICE_CHANGED,
  REPORTING_EVENTS.CITED_ITEMS_CHANGED,
  REPORTING_EVENTS.BUSY_CHANGED,
  REPORTING_EVENTS.INIT_STATE_CHANGED,
  REPORTING_EVENTS.KEY_IMAGES_CHANGED,
  REPORTING_EVENTS.LETTER_CHANGED,
  REPORTING_EVENTS.REMOVAL_QUESTION_CHANGED,
] as const;

type OnError = (message: string | null) => void;

/** A request to delete a report item. The view asks the user first, and only then deletes it. */
interface RemoveRequest {
  item: ReportItem;
  /** What it is called in the question: "finding", "measurement", ... */
  noun: string;
  /** A short look at it, so it is clear which one is meant. None for an image, which has no text. */
  preview?: string;
  /** What to say when the server refuses. */
  failure: string;
}

interface ViewProps {
  service: ReportingDataService;
  onError: OnError;
  /** A signed report: nothing here can be changed. */
  locked: boolean;
  /** Every delete button asks through this, so one dialog and one way of deleting serve them all. */
  requestRemove: (request: RemoveRequest) => void;
  /** Bridges external-AI / DICOM SR candidate clicks to viewport navigation and overlays. */
  candidateBridge?: CandidateViewportBridge;
}

/** The start of a text, for a question about it: a long item is not poured into the dialog. */
const glimpse = (text: string): string => {
  const trimmed = text.trim();
  return trimmed.length > 240 ? `${trimmed.slice(0, 240).trimEnd()}…` : trimmed;
};

function message(error: unknown, fallback: string): string {
  const failure = toFailure(error, fallback);
  return failure.messages[0] || failure.title;
}

/**
 * The writes of one component, one at a time. A call made while one runs is ignored: a ref is read for
 * that, not state, because state is not re-read between two key events in the same tick (so a double
 * Enter writes once). When the write succeeds the error banner is cleared; when it fails the banner shows
 * `failure`. `after` is then told which, and is not called for an ignored call. `writing` is true while
 * a write runs, for a disabled button or a label.
 */
function useWrite(onError: OnError) {
  const [writing, setWriting] = useState(false);
  const running = useRef(false);

  const write = useCallback(
    async (failure: string, action: () => Promise<unknown>, after?: (succeeded: boolean) => void) => {
      if (running.current) {
        return;
      }
      running.current = true;
      setWriting(true);
      let succeeded = false;
      try {
        await action();
        onError(null);
        succeeded = true;
      } catch (error) {
        onError(message(error, failure));
      } finally {
        running.current = false;
        setWriting(false);
      }
      after?.(succeeded);
    },
    [onError]
  );

  return [writing, write] as const;
}

/**
 * The save of an open add or edit row. `perform` returns `true`/`false` when there is nothing to
 * write (the row just closes, or stays), or the promise of the write. A commit made while one runs gets
 * that same promise, so Enter, the check and leaving the row write once. While the row is open the
 * service can ask for it (Generate does), so typed text is saved before the report is rendered.
 */
function useRowCommit(service: ReportingDataService, open: boolean, perform: () => boolean | Promise<boolean>) {
  const [saving, setSaving] = useState(false);
  const inflight = useRef<Promise<boolean> | null>(null);
  const latest = useRef(perform);
  latest.current = perform;

  const commit = useCallback((): Promise<boolean> => {
    if (inflight.current) {
      return inflight.current;
    }
    const result = latest.current();
    if (typeof result === 'boolean') {
      return Promise.resolve(result);
    }
    setSaving(true);
    const run = result.finally(() => {
      inflight.current = null;
      setSaving(false);
    });
    inflight.current = run;
    return run;
  }, []);

  useEffect(() => (open ? service.registerPendingEdit?.(commit) : undefined), [open, service, commit]);

  return [saving, commit] as const;
}

/** Enter saves the row; Shift+Enter is a new line; Enter that confirms an IME composition is left alone. */
const isSaveKey = (event: React.KeyboardEvent) =>
  event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229;

/**
 * Focus left the row for good: not to its own buttons, and not because the window lost focus (the
 * box keeps its focus then, and nothing is half-typed into another app's field).
 */
function leftRow(event: React.FocusEvent, row: HTMLElement | null, input: HTMLElement | null): boolean {
  const next = event.relatedTarget as Node | null;
  if (next && row?.contains(next)) {
    return false;
  }
  return !(input && document.activeElement === input);
}

/**
 * The check and the X of an open row. A mousedown on them keeps the focus in the box, so a click on
 * the X cancels without the blur saving first, and a click on the check saves once.
 */
function RowButtons({ saveLabel, saving, onSave, onCancel }: { saveLabel: string; saving: boolean; onSave: () => void; onCancel: () => void }) {
  const keepFocus = (event: React.MouseEvent) => event.preventDefault();
  return (
    <span className="rr-row-buttons">
      <button
        type="button"
        className="rpt-icon-button rr-confirm"
        aria-label={saveLabel}
        title={`${saveLabel} (Enter)`}
        disabled={saving}
        onMouseDown={keepFocus}
        onClick={onSave}
      >
        {saving ? <span className="rr-row-spinner" aria-hidden="true" /> : <CheckIcon />}
      </button>
      <button
        type="button"
        className="rpt-icon-button rr-danger rr-cancel"
        aria-label="Cancel"
        title="Cancel (Esc)"
        disabled={saving}
        onMouseDown={keepFocus}
        onClick={onCancel}
      >
        <CrossIcon />
      </button>
    </span>
  );
}

function CheckIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 8.5 6.5 12 13 4.5" />
    </svg>
  );
}

function CrossIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  );
}

/** Item text clamped to two lines, with a toggle when it is longer. */
function ExpandableText({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflowing, setOverflowing] = useState(false);

  useLayoutEffect(() => {
    const element = ref.current;
    if (element && !expanded) {
      setOverflowing(element.scrollHeight > element.clientHeight + 1);
    }
  }, [text, expanded]);

  return (
    <div className="rr-item-text">
      <p ref={ref} className={`rr-item-body${expanded ? '' : ' rr-clamp'}`}>
        {text}
      </p>
      {(overflowing || expanded) && (
        <button type="button" className="rr-link" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
          {expanded ? 'Show less' : 'Show more'}
        </button>
      )}
    </div>
  );
}

function useImageUrl(service: ReportingDataService, item: ReportItem): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    setUrl(null);
    service.getImageUrl(item).then(next => {
      if (current) {
        setUrl(next);
      }
    });
    return () => {
      current = false;
    };
  }, [service, item.itemID, item.itemText]);
  return url;
}

/**
 * The key image the Assistant asked to delete, as "Key image n" (its place among the report's key
 * images, the number the Assistant uses) with the same thumbnail Report data shows, so a wrong pick
 * can be caught. Only the screen sees the picture.
 */
function DeleteImagePreview({ service, item, position }: { service: ReportingDataService; item: ReportItem; position: number }) {
  const url = useImageUrl(service, item);
  return (
    <figure className="rr-dialog-image" data-testid="delete-image">
      {url ? <img src={url} alt="" /> : null}
      <figcaption>Key image {position}</figcaption>
    </figure>
  );
}

// ---- finding links -------------------------------------------------------------------

function linkNotes(link: EvidenceLink, items: ReportItem[]): string {
  return [
    link.edited ? 'edited' : null,
    linkMeasurementChanged(link, items) ? 'measurement changed' : null,
    link.measurementRemoved ? 'measurement removed' : null,
  ]
    .filter(Boolean)
    .join(', ');
}

/**
 * The measurements a finding is linked to, as chips: a linked one shows its measurement in the viewer, a suggested one can
 * be accepted or rejected, and a finding can always be linked to another measurement by hand (including one that was
 * rejected earlier: the server turns that tombstone back into a link). A decision sends only `{ linkId, state }`.
 * Nothing here changes the letter text.
 */
export function FindingLinks({ item, locked, service, onError }: ViewProps & { item: ReportItem }) {
  const [busy, setBusy] = useState(false);
  const allItems = service.getItems();
  const links = (Array.isArray(item.links) ? item.links : []).filter(link => link && link.state !== 'rejected');
  // Rejected tombstones stay on the finding so they are not auto-suggested again, but they do not block a hand pick.
  const taken = new Set(links.map(link => link?.measurementItemId));
  const reportStudy = service.getReportStudy?.() ?? null;
  const measurements = allItems.filter(
    each => each.itemType === 'Measurement' && !taken.has(each.itemID) && canLinkMeasurement(each, reportStudy)
  );

  const change = (changes: EvidenceLinkChange[]) => {
    setBusy(true);
    service.changeFindingLinks(item.itemID, changes).then(
      () => {
        onError(null);
        setBusy(false);
      },
      error => {
        onError(message(error, 'Failed to update the link.'));
        setBusy(false);
      }
    );
  };
  const disabled = locked || busy;

  const picker =
    measurements.length === 0 ? null : (
      <select
        className="rr-link-pick"
        aria-label="Link a measurement"
        disabled={disabled}
        value=""
        onChange={event => event.target.value && change([{ measurementItemId: event.target.value }])}
      >
        <option value="">Link…</option>
        {measurements.map(each => (
          <option key={each.itemID} value={each.itemID}>
            {describeMeasurement(parseMeasurement(String(each.itemText ?? '')))}
          </option>
        ))}
      </select>
    );

  if (links.length === 0) {
    if (!picker) {
      return null;
    }
    return (
      <span className="rr-links" data-testid="finding-links">
        <span className="rr-tag rr-link rr-link--none">Unlinked</span>
        {picker}
      </span>
    );
  }

  return (
    <span className="rr-links" data-testid="finding-links">
      {links.map(link => {
        const label = linkLabel(link, allItems);
        const notes = linkNotes(link, allItems);
        if (link.state === 'suggested') {
          return (
            <span key={link.linkId} className="rr-tag rr-link rr-link--suggested">
              Suggested: {label}
              <button
                type="button"
                className="rpt-icon-button"
                data-hartren-slot="reporting.link-accept"
                aria-label={`Accept link to ${label}`}
                disabled={disabled}
                onClick={() => {
                  change([{ linkId: link.linkId, state: 'linked' }]);
                  if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
                    window.dispatchEvent(new CustomEvent('hartren:host-viewer-event', { detail: { type: 'measurement.linked', findingId: String(link.linkId) } }));
                  }
                }}
              >
                ✓
              </button>
              <button type="button" className="rpt-icon-button" aria-label={`Reject link to ${label}`} disabled={disabled} onClick={() => change([{ linkId: link.linkId, state: 'rejected' }])}>
                ✕
              </button>
            </span>
          );
        }
        return (
          <span key={link.linkId} data-hartren-slot="reporting.linked-measurement" className={['rr-tag', 'rr-link', 'rr-link--linked', notes ? 'rr-link--stale' : ''].filter(Boolean).join(' ')}>
            <button
              type="button"
              className="rr-link-jump"
              title="Show in the viewer"
              aria-label={`Show ${label} in the viewer`}
              disabled={link.measurementRemoved || !link.measurementItemId}
              onClick={() => {
                if (!service.jumpToMeasurement(String(link.measurementItemId))) {
                  onError('That measurement is not on screen.');
                }
              }}
            >
              {label}
            </button>
            {notes ? <span className="rr-link-note">({notes})</span> : null}
            <button type="button" className="rpt-icon-button" aria-label={`Remove link to ${label}`} disabled={disabled} onClick={() => change([{ linkId: link.linkId, remove: true }])}>
              ✕
            </button>
          </span>
        );
      })}
      {picker}
    </span>
  );
}

// ---- letter items ---------------------------------------------------------------------------

interface ItemRowProps extends ViewProps {
  item: ReportItem;
  ordinal?: number;
  cited: boolean;
  dirty: boolean;
}

function ItemRow({ item, ordinal, cited, dirty, locked, service, onError, requestRemove, candidateBridge }: ItemRowProps) {
  const [, write] = useWrite(onError);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(item.itemText);
  const textRef = useRef(text);
  textRef.current = text;
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
    }
  }, [editing]);

  // The text changed under an open editor (the assistant edited it): never save the old text over it.
  useEffect(() => {
    if (!editing) {
      setText(item.itemText);
    }
  }, [item.itemText, editing]);

  // Set by Escape and the X: a blur while the editor closes must not save what was just thrown away.
  const cancelled = useRef(false);
  const cancel = () => {
    cancelled.current = true;
    setText(item.itemText);
    setEditing(false);
  };

  // An emptied text is not saved (the bin deletes); an unchanged one just closes. A failed save keeps
  // the editor open with the text, and the banner says why.
  const [saving, commit] = useRowCommit(service, editing, () => {
    const value = textRef.current.trim();
    if (cancelled.current || !value || value === item.itemText) {
      cancel();
      return true;
    }
    return service.updateItem(item.itemID, { itemText: value }).then(
      () => {
        onError(null);
        setEditing(false);
        return true;
      },
      error => {
        onError(message(error, 'Failed to update item.'));
        return false;
      }
    );
  });

  const remove = () =>
    requestRemove({ item, noun: itemNoun(item.itemType), preview: item.itemText, failure: 'Failed to delete item.' });

  const sourceLabel = itemSourceLabel(item);
  const srCandidate = isDicomSrItem(item);
  const aiCandidate = isExternalAiCandidateItem(item);
  const aiState = aiCandidate ? candidateReviewState(item) : null;
  const candidateTarget = aiCandidate ? candidateViewportTarget(item) : null;
  const effectiveSourceLabel = aiCandidate ? candidateProvenanceLabel(item) : sourceLabel;
  const sourceTitle = aiCandidate
    ? srCandidate
      ? 'Unverified candidate from DICOM SR. Accept, edit, or reject before Generate and Sign.'
      : 'External AI candidate. Accept, edit, or reject before Generate and Sign.'
    : sourceLabel === 'DICOM'
      ? "From the images' DICOM header"
      : 'From the confirmed HL7 order';
  const badgeTooltip = aiCandidate ? candidateProvenanceTooltip(item) : sourceTitle;
  const classes = ['rr-item', cited ? 'rr-item--cited' : '', dirty ? 'rr-item--hot' : '', aiCandidate ? 'rr-item--dicom-sr' : ''].filter(Boolean).join(' ');
  const jumpToCandidate = () => {
    if (candidateTarget && candidateBridge) {
      void candidateBridge.onJump(candidateTarget);
    }
  };
  const acceptCandidate = () => {
    const fn = srCandidate
      ? () => service.acceptDicomSrItem(item.itemID)
      : () => (service.acceptCandidateItem ? service.acceptCandidateItem(item.itemID) : service.acceptDicomSrItem(item.itemID));
    write('Failed to accept candidate item.', fn);
  };
  const rejectCandidate = () => {
    candidateBridge?.clear();
    if (service.rejectCandidateItem) {
      write('Failed to reject candidate item.', () => service.rejectCandidateItem(item.itemID));
    }
  };
  return (
    <li className={classes} data-item-id={item.itemID} data-item-type={item.itemType}>
      <span className="rr-ord" aria-hidden="true">
        {ordinal ?? ''}
      </span>
      {editing ? (
        <div
          className="rr-edit-row"
          ref={rowRef}
          aria-busy={saving}
          onBlur={event => {
            if (leftRow(event, rowRef.current, inputRef.current)) {
              commit();
            }
          }}
        >
          <textarea
            ref={inputRef}
            className="rr-textarea"
            aria-label="Edit item text"
            rows={1}
            value={text}
            readOnly={saving}
            onChange={event => setText(event.target.value)}
            onKeyDown={event => {
              if (isSaveKey(event)) {
                event.preventDefault();
                commit();
              } else if (event.key === 'Escape') {
                cancel();
              }
            }}
          />
          <RowButtons saveLabel="Save" saving={saving} onSave={commit} onCancel={cancel} />
        </div>
      ) : (
        <>
          <div className="rr-item-main">
            {item.itemType === 'Finding' && item.organ ? <span className="rr-tag">{item.organ}</span> : null}
            {effectiveSourceLabel ? (
              candidateTarget ? (
                <button
                  type="button"
                  className="rr-tag rr-source-tag rr-dicom-sr-tag rr-candidate-jump"
                  data-testid="jump-candidate"
                  title={`${badgeTooltip} — Show candidate in the viewer`}
                  onClick={jumpToCandidate}
                >
                  {effectiveSourceLabel}
                </button>
              ) : (
                <span
                  className={`rr-tag rr-source-tag${aiCandidate ? ' rr-dicom-sr-tag' : ''}`}
                  data-testid={aiCandidate ? 'candidate-badge' : undefined}
                  title={sourceTitle}
                >
                  {effectiveSourceLabel}
                </span>
              )
            ) : null}
            {candidateTarget && !effectiveSourceLabel ? (
              <button
                type="button"
                className="rr-link rr-candidate-jump"
                data-testid="jump-candidate"
                title="Show candidate in the viewer"
                onClick={jumpToCandidate}
              >
                Show in viewer
              </button>
            ) : null}
            <ExpandableText text={item.itemText} />
            {item.itemType === 'Finding' ? <FindingLinks item={item} locked={locked} service={service} onError={onError} requestRemove={requestRemove} /> : null}
            {cited && <span className="rpt-sr-only">Used in the last report update</span>}
            {dirty && <span className="rpt-sr-only">Changed since the last report update</span>}
          </div>
          <span className="rr-item-actions">
            {aiCandidate && aiState === 'pending' && (
              <button
                type="button"
                className="rr-dicom-sr-accept"
                data-testid={srCandidate ? 'accept-dicom-sr' : 'accept-candidate'}
                disabled={locked}
                title="Accept candidate item"
                onClick={acceptCandidate}
              >
                Accept
              </button>
            )}
            {aiCandidate && service.rejectCandidateItem && (
              <button
                type="button"
                className="rr-candidate-reject"
                data-testid="reject-candidate"
                disabled={locked}
                title="Reject candidate item"
                onClick={rejectCandidate}
              >
                Reject
              </button>
            )}
            <button
              type="button"
              className="rpt-icon-button"
              aria-label="Edit item"
              disabled={locked}
              onClick={() => {
                cancelled.current = false;
                setText(item.itemText);
                setEditing(true);
              }}
            >
              ✎
            </button>
            <button type="button" className="rpt-icon-button rr-danger" aria-label="Delete item" disabled={locked} onClick={remove}>
              🗑
            </button>
          </span>
        </>
      )}
    </li>
  );
}

interface AddItemProps extends ViewProps {
  group: ItemGroupDefinition;
  creating: boolean;
}

function AddItem({ group, locked, service, onError }: AddItemProps) {
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const textRef = useRef(text);
  textRef.current = text;
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const noun = group.addLabel.replace(/^Add /, '');

  useEffect(() => {
    if (adding) {
      inputRef.current?.focus();
    }
  }, [adding]);

  // Set by Escape and the X: a blur while the row closes must not save what was just thrown away.
  const cancelled = useRef(false);
  const close = () => {
    setText('');
    setAdding(false);
  };
  const cancel = () => {
    cancelled.current = true;
    close();
  };

  // Enter, the check, leaving the row and Generate all save the text; an empty row just closes. When
  // the save fails the typed text stays, so nothing has to be typed again, and the banner says why.
  const [saving, commit] = useRowCommit(service, adding, () => {
    const value = textRef.current.trim();
    if (cancelled.current || !value) {
      close();
      return true;
    }
    // A typed finding gets an organ as a dictated one does: the template field it names, else Other.
    const organ = group.type === 'Finding' ? { organ: organForFinding(value, service.getSelectedTemplate()) } : {};
    return service.createItem({ itemType: group.type, itemText: value, ...organ }).then(
      () => {
        onError(null);
        close();
        return true;
      },
      error => {
        onError(message(error, 'Failed to create item.'));
        return false;
      }
    );
  });

  if (!adding) {
    return (
      <button
        type="button"
        className="rr-add-btn"
        disabled={locked}
        onClick={() => {
          cancelled.current = false;
          setAdding(true);
        }}
      >
        <span aria-hidden="true">＋</span> {group.addLabel}
      </button>
    );
  }

  return (
    <div
      className="rr-add-row"
      ref={rowRef}
      aria-busy={saving}
      onBlur={event => {
        if (leftRow(event, rowRef.current, inputRef.current)) {
          commit();
        }
      }}
    >
      <textarea
        ref={inputRef}
        className="rr-textarea rr-new-item-input"
        placeholder={group.placeholder}
        aria-label={`New ${noun} text`}
        rows={1}
        value={text}
        readOnly={saving}
        onChange={event => setText(event.target.value)}
        onKeyDown={event => {
          if (isSaveKey(event)) {
            event.preventDefault();
            commit();
          } else if (event.key === 'Escape') {
            cancel();
          }
        }}
      />
      <RowButtons saveLabel={group.addLabel} saving={saving} onSave={commit} onCancel={cancel} />
    </div>
  );
}

interface GroupProps extends ViewProps {
  group: ItemGroupDefinition;
  items: ReportItem[];
  cited: Set<string>;
  dirty: Set<string>;
  creating: boolean;
  /** No add button: a type the view only lists. */
  listOnly?: boolean;
  register: (type: string, element: HTMLElement | null) => void;
}

function ItemGroup({ group, items, cited, dirty, creating, listOnly, register, ...view }: GroupProps) {
  return (
    <section className="rr-group" data-group={group.type} aria-label={group.label} ref={element => register(group.type, element)}>
      <h3 className="rr-group-title">
        {group.label} <span className="rr-group-count">{items.length}</span>
      </h3>
      <ul className="rr-items" aria-label={group.label}>
        {items.map((item, index) => (
          <ItemRow
            key={itemKey(item)}
            item={item}
            ordinal={NUMBERED_TYPES.has(group.type) ? index + 1 : undefined}
            cited={cited.has(itemKey(item))}
            dirty={dirty.has(itemKey(item))}
            {...view}
          />
        ))}
      </ul>
      {!listOnly && <AddItem group={group} creating={creating} {...view} />}
    </section>
  );
}

// ---- draft inputs ---------------------------------------------------------------------------

function InstructionsGroup({ group, items, dirty, register, locked, service, onError, requestRemove }: GroupProps) {
  const [, write] = useWrite(onError);

  const add = (form: HTMLFormElement) => {
    const input = form.elements.namedItem('instruction') as HTMLInputElement;
    const value = input.value.trim();
    if (!value) {
      return;
    }
    write('Failed to add the instruction.', () => service.createItem({ itemType: REPORT_INSTRUCTION_TYPE, itemText: value }), succeeded => {
      if (succeeded) {
        input.value = '';
      }
    });
  };

  return (
    <section className="rr-group rr-kit" data-group={group.type} aria-label={group.label} ref={element => register(group.type, element)}>
      <h3 className="rr-group-title">
        {group.label} <span className="rr-group-hint">Every Generate follows these</span>
      </h3>
      <p className="rr-why">What Generate should do, added here or asked of the Assistant. They stay with the report data and do not print. Remove one when it no longer applies.</p>
      <ul className="rr-chips" aria-label="Report instructions">
        {items.map(item => (
          <li key={itemKey(item)} className={`rr-chip-item${dirty.has(itemKey(item)) ? ' rr-item--hot' : ''}`} data-item-id={item.itemID}>
            <span>{item.itemText}</span>
            <button
              type="button"
              className="rr-chip-remove"
              aria-label="Remove instruction"
              disabled={locked}
              onClick={() =>
                requestRemove({ item, noun: 'instruction', preview: item.itemText, failure: 'Failed to remove the instruction.' })
              }
            >
              ×
            </button>
          </li>
        ))}
      </ul>
      <form
        className="rr-inline-form"
        onSubmit={event => {
          event.preventDefault();
          add(event.currentTarget);
        }}
      >
        <input name="instruction" className="rr-input" aria-label="New instruction text" placeholder="Add an instruction" disabled={locked} />
        <button type="submit" className="rpt-outline-button" disabled={locked}>
          Add
        </button>
      </form>
    </section>
  );
}

function MeasurementRow({ item, dirty, locked, service, onError, requestRemove, candidateBridge }: ViewProps & { item: ReportItem; dirty: boolean }) {
  const [, write] = useWrite(onError);
  const stored = parseMeasurement(item.itemText);
  const display = formatMeasurementDisplay(stored.value, stored.unit, stored.name);
  const imgRef = imageReferenceFromItem(item);
  const imgPosText =
    imgRef && candidateBridge
      ? formatImagePosition(candidateBridge.resolveImagePosition(imgRef))
      : '';
  const context = [measurementContextLine(stored), imgPosText].filter(Boolean).join(' · ');
  const [draft, setDraft] = useState(() => ({ ...stored, value: display.displayValue }));

  // Follow the stored text (the assistant may change it) unless the user is typing in a box.
  useEffect(() => {
    const next = parseMeasurement(item.itemText);
    const nextDisplay = formatMeasurementDisplay(next.value, next.unit, next.name);
    setDraft({ ...next, value: nextDisplay.displayValue });
  }, [item.itemText]);

  const save = async () => {
    const valueChanged = draft.value.trim() !== display.displayValue;
    const changed = draft.name !== stored.name || valueChanged || draft.unit !== stored.unit;
    if (!changed) {
      return;
    }
    // Keep sourceUid, stored precision (when value was not edited), and other viewer fields.
    const nextToStore = { ...draft, value: valueChanged ? draft.value : stored.value };
    const text = formatMeasurement(nextToStore);
    if (text === null) {
      setDraft({ ...stored, value: display.displayValue }); // a measurement needs a name or a value
      return;
    }
    try {
      await service.updateItem(item.itemID, { itemText: text });
      onError(null);
    } catch (error) {
      setDraft({ ...stored, value: display.displayValue });
      onError(message(error, 'Failed to update the measurement.'));
    }
  };

  const field = (key: 'name' | 'value' | 'unit', label: string) => (
    <input
      className="rr-input"
      aria-label={label}
      placeholder={label}
      value={draft[key]}
      title={key === 'value' && display.rounded ? `Stored value: ${display.rawValue}${stored.unit ? ` ${stored.unit}` : ''}` : undefined}
      disabled={locked}
      onChange={event => setDraft({ ...draft, [key]: event.target.value })}
      onBlur={save}
      onKeyDown={event => event.key === 'Enter' && (event.currentTarget as HTMLInputElement).blur()}
    />
  );

  return (
    <li className={`rr-meas${dirty ? ' rr-item--hot' : ''}`} data-item-id={item.itemID}>
      {field('name', 'What was measured')}
      {field('value', 'Value')}
      {field('unit', 'Unit')}
      <button
        type="button"
        className="rpt-icon-button rr-danger"
        aria-label="Remove measurement"
        disabled={locked}
        onClick={() =>
          requestRemove({
            item,
            noun: 'measurement',
            preview: describeMeasurement(stored),
            failure: 'Failed to remove the measurement.',
          })
        }
      >
        ×
      </button>
      {context && (
        <p className="rr-meas-context" title={context} data-testid="measurement-context">
          {context}
        </p>
      )}
      {isHubMeasurement(item) && (
        <p className="rr-meas-origin">
          <span className="rr-tag rr-source-tag" title="Shared by another app over FHIRcast">
            From PACS
          </span>
        </p>
      )}
      {isExternalAiCandidateItem(item) && (() => {
        const srCandidate = isDicomSrItem(item);
        const aiState = candidateReviewState(item);
        const target = candidateViewportTarget(item);
        const draftNarrative = candidateDraftText(item);
        const badgeLabel = candidateProvenanceLabel(item);
        const badgeTooltip = candidateProvenanceTooltip(item);
        const jump = () => {
          if (target && candidateBridge) {
            void candidateBridge.onJump(target);
          }
        };
        const accept = () => {
          const fn = srCandidate
            ? () => service.acceptDicomSrItem(item.itemID)
            : () => (service.acceptCandidateItem ? service.acceptCandidateItem(item.itemID) : service.acceptDicomSrItem(item.itemID));
          write('Failed to accept candidate measurement.', fn);
        };
        const reject = () => {
          candidateBridge?.clear();
          if (service.rejectCandidateItem) {
            write('Failed to reject candidate measurement.', () => service.rejectCandidateItem(item.itemID));
          }
        };
        return (
          <>
            {draftNarrative && (
              <p className="rr-candidate-draft-text" data-testid="candidate-draft-text">
                {draftNarrative}
              </p>
            )}
            <p className="rr-meas-origin">
              {target ? (
                <button
                  type="button"
                  className="rr-tag rr-source-tag rr-dicom-sr-tag rr-candidate-jump"
                  data-testid="jump-candidate"
                  title="Show candidate in the viewer"
                  onClick={jump}
                >
                  {badgeLabel}
                </button>
              ) : (
                <span
                  className="rr-tag rr-source-tag rr-dicom-sr-tag"
                  data-testid="candidate-badge"
                  title={badgeTooltip}
                >
                  {badgeLabel}
                </span>
              )}
              {aiState === 'pending' && (
                <button
                  type="button"
                  className="rr-dicom-sr-accept"
                  data-testid={srCandidate ? 'accept-dicom-sr' : 'accept-candidate'}
                  disabled={locked}
                  onClick={accept}
                >
                  Accept
                </button>
              )}
              {service.rejectCandidateItem && (
                <button
                  type="button"
                  className="rr-candidate-reject"
                  data-testid="reject-candidate"
                  disabled={locked}
                  onClick={reject}
                >
                  Reject
                </button>
              )}
            </p>
          </>
        );
      })()}
    </li>
  );
}

function MeasurementsGroup({ group, items, dirty, register, ...view }: GroupProps) {
  const { service, locked, onError } = view;
  const [, write] = useWrite(onError);

  const add = (form: HTMLFormElement) => {
    const data = new FormData(form);
    const text = formatMeasurement({
      name: String(data.get('name') ?? ''),
      value: String(data.get('value') ?? ''),
      unit: String(data.get('unit') ?? ''),
    });
    if (text === null) {
      return;
    }
    write('Failed to add the measurement.', () => service.createItem({ itemType: 'Measurement', itemText: text }), succeeded => {
      if (succeeded) {
        form.reset();
      }
    });
  };

  return (
    <section className="rr-group rr-kit" data-group={group.type} aria-label={group.label} ref={element => register(group.type, element)}>
      <h3 className="rr-group-title">
        {group.label} <span className="rr-group-hint">The draft can use these</span>
      </h3>
      <p className="rr-why">Values from this study. Generate may place them in findings. They are not findings yet.</p>
      {(() => {
        const pendingBySr = new Map<string, ReportItem[]>();
        for (const item of items) {
          if (!isExternalAiCandidateItem(item) || candidateReviewState(item) !== 'pending') continue;
          const srKey = srSourceKeyOfItem(item);
          if (!srKey) continue;
          const bucket = pendingBySr.get(srKey) ?? [];
          bucket.push(item);
          pendingBySr.set(srKey, bucket);
        }
        const srBuckets = Array.from(pendingBySr.entries());
        const bulkAction = (srKey: string, pendingItems: ReportItem[], action: 'accept' | 'reject') => {
          const fn = async () => {
            if (action === 'accept' && service.acceptAllCandidatesBySource) {
              await service.acceptAllCandidatesBySource(srKey);
              return;
            }
            if (action === 'reject' && service.rejectAllCandidatesBySource) {
              await service.rejectAllCandidatesBySource(srKey);
              return;
            }
            for (const target of pendingItems) {
              if (action === 'accept') {
                await (service.acceptCandidateItem ? service.acceptCandidateItem(target.itemID) : service.acceptDicomSrItem(target.itemID));
              } else if (service.rejectCandidateItem) {
                await service.rejectCandidateItem(target.itemID);
              }
            }
          };
          write(
            action === 'accept' ? 'Failed to accept candidates from DICOM SR.' : 'Failed to reject candidates from DICOM SR.',
            fn,
          );
        };
        const groupedEntries = groupMeasurementCandidatesByLesion(items);
        return (
          <>
            {srBuckets.map(([srKey, pendingItems], srIndex) => (
              <div key={srKey} className="rr-dicom-sr-bulk-bar" data-testid="dicom-sr-bulk-bar" data-sr-source={srKey}>
                <span className="rr-dicom-sr-bulk-label">
                  {srBuckets.length > 1 ? `From DICOM SR (${srIndex + 1})` : 'From DICOM SR'}
                </span>
                <button
                  type="button"
                  className="rr-dicom-sr-accept"
                  data-testid="accept-all-sr"
                  disabled={locked}
                  onClick={() => bulkAction(srKey, pendingItems, 'accept')}
                >
                  Accept all ({pendingItems.length})
                </button>
                <button
                  type="button"
                  className="rr-candidate-reject"
                  data-testid="reject-all-sr"
                  disabled={locked}
                  onClick={() => bulkAction(srKey, pendingItems, 'reject')}
                >
                  Reject all ({pendingItems.length})
                </button>
              </div>
            ))}
            <ul className="rr-meas-list" aria-label="Measurements">
              {groupedEntries.map(entry =>
                entry.kind === 'lesion' ? (
                  <li key={entry.key} className="rr-lesion-group" data-testid="lesion-group" data-lesion-key={entry.key}>
                    <h4
                      className="rr-lesion-heading"
                      data-testid="lesion-group-heading"
                      title={entry.trackingId ? `Tracking ID: ${entry.trackingId}` : undefined}
                    >
                      {entry.heading}
                    </h4>
                    <ul className="rr-meas-list">
                      {entry.items.map(item => (
                        <MeasurementRow key={itemKey(item)} item={item} dirty={dirty.has(itemKey(item))} {...view} />
                      ))}
                    </ul>
                  </li>
                ) : (
                  <MeasurementRow key={itemKey(entry.item)} item={entry.item} dirty={dirty.has(itemKey(entry.item))} {...view} />
                ),
              )}
            </ul>
          </>
        );
      })()}
      <form
        className="rr-meas rr-meas--new"
        onSubmit={event => {
          event.preventDefault();
          add(event.currentTarget);
        }}
      >
        <input name="name" className="rr-input" aria-label="New measurement name" placeholder="What was measured" disabled={locked} />
        <input name="value" className="rr-input" aria-label="New measurement value" placeholder="Value" disabled={locked} />
        <input name="unit" className="rr-input" aria-label="New measurement unit" placeholder="Unit" disabled={locked} />
        <button type="submit" className="rpt-outline-button" disabled={locked}>
          Add
        </button>
      </form>
    </section>
  );
}

function PriorReportsGroup({ group, items, dirty, register, locked, service, onError, requestRemove }: GroupProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [reading, write] = useWrite(onError);
  const [truncated, setTruncated] = useState(false);
  const priorNotice = service.getPriorNotice?.() ?? null;

  const choose = (file: File | undefined) => {
    if (!file || reading) {
      return;
    }
    setTruncated(false);
    // a PriorReportError carries a sentence that is safe to show: no file name, no text
    write('The prior report could not be read.', async () => {
      const result = await service.addPriorReport(file);
      setTruncated(result.truncated);
    });
  };

  return (
    <section className="rr-group rr-kit" data-group={group.type} aria-label={group.label} ref={element => register(group.type, element)}>
      <h3 className="rr-group-title">
        {group.label} <span className="rr-group-hint">Text only</span>
      </h3>
      <p className="rr-why">PDF, HTML, text, or DICOM SR (.dcm). The draft reads the text. The report never shows it.</p>
      <ul className="rr-files" aria-label="Prior reports" data-hartren-slot="reporting.prior-preview">
        {items.map((item, index) => {
          const itemRec = item as unknown as Record<string, unknown>;
          const label = priorReportLabel(index, item.itemText, { source: item.source, examName: typeof itemRec.examName === 'string' ? itemRec.examName : undefined });
          const sourceMark = priorReportSourceMark(item.source);
          const sourceLabel = priorReportSourceLabel(item.source);
          return (
            <li key={itemKey(item)} className={`rr-file${dirty.has(itemKey(item)) ? ' rr-item--hot' : ''}`} data-item-id={item.itemID}>
              <span className="rr-file-mark" aria-hidden="true">
                {sourceMark}
              </span>
              <span className="rr-file-text">
                <b>
                  {label.title}
                  {sourceLabel ? <span className="rr-source-tag" data-testid="prior-source-tag"> {sourceLabel}</span> : null}
                </b>
                <span>{label.detail}. The draft reads it. The report does not.</span>
              </span>
              <button
                type="button"
                className="rpt-icon-button rr-danger"
                aria-label="Remove prior report"
                disabled={locked}
                // the title only: the file name and the text of a prior report are never shown
                onClick={() =>
                  requestRemove({ item, noun: 'prior report', preview: label.title, failure: 'Failed to remove the prior report.' })
                }
              >
                ×
              </button>
            </li>
          );
        })}
      </ul>
      {priorNotice && (
        <p className="rr-note" role="status" data-testid="prior-load-notice">
          {priorNotice}
        </p>
      )}
      {truncated && (
        <p className="rr-note" role="status">
          Only the first part of that PDF was read.
        </p>
      )}
      <button type="button" className="rr-drop" disabled={locked || reading} onClick={() => fileInput.current?.click()}>
        {reading ? 'Reading the file…' : 'Choose a prior report (PDF, HTML, text, or .dcm SR)'}
      </button>
      <input
        ref={fileInput}
        type="file"
        accept={PRIOR_ACCEPT}
        hidden
        data-testid="prior-report-file"
        onChange={event => {
          const input = event.target;
          const file = input.files?.[0];
          input.value = '';
          choose(file);
        }}
      />
    </section>
  );
}

// ---- images ---------------------------------------------------------------------------------

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('The file could not be read.'));
    reader.readAsDataURL(file);
  });
}

function ImageTile({ item, dirty, locked, service, onError, requestRemove }: ViewProps & { item: ReportItem; dirty: boolean }) {
  const url = useImageUrl(service, item);
  return (
    <li
      className={`rr-image${dirty ? ' rr-item--hot' : ''}`}
      data-item-id={item.itemID}
      draggable={!locked && !!url}
      onDragStart={event => {
        event.dataTransfer.setData(REPORT_ITEM_DRAG_TYPE, String(item.itemID));
        event.dataTransfer.effectAllowed = 'copy';
      }}
    >
      {url ? <img src={url} alt={`Key image ${item.itemID}`} /> : <span className="rr-image-missing">Image</span>}
      <button
        type="button"
        className="rr-image-place"
        aria-label="Place image on the report"
        title="Place on the report"
        disabled={locked || !url}
        onClick={async () => {
          if (!(await service.insertImageIntoLetter(String(item.itemID)))) {
            onError('The image could not be placed on the report.');
          } else {
            onError(null);
          }
        }}
      >
        ⤓
      </button>
      <button
        type="button"
        className="rr-image-remove"
        aria-label="Remove image"
        disabled={locked}
        onClick={() => requestRemove({ item, noun: 'image', failure: 'Failed to remove the image.' })}
      >
        ×
      </button>
    </li>
  );
}

function currentImageReason(locked: boolean, availability: ViewportImageAvailability, busy = false): string {
  if (locked) {
    return 'This report is signed, so no image can be added.';
  }
  if (busy) {
    return 'An image is being added.';
  }
  if (availability === 'playing') {
    return 'Pause the cine or video first.';
  }
  if (availability === 'none') {
    return 'No image is in view.';
  }
  return 'Add the currently viewed image to the report';
}

function useCurrentImageAvailability(source?: CurrentImageSource): ViewportImageAvailability {
  const [availability, setAvailability] = useState<ViewportImageAvailability>(() => source?.availability() ?? 'none');
  useEffect(() => {
    const sync = () => setAvailability(source?.availability() ?? 'none');
    sync();
    return source?.subscribe(sync);
  }, [source]);
  return availability;
}

function ImagesGroup({ group, items, dirty, register, currentImage, ...view }: GroupProps & { currentImage?: CurrentImageSource }) {
  const { service, locked, onError } = view;
  const [reading, setReading] = useState(false);
  const [addingCurrent, setAddingCurrent] = useState(false);
  const addingCurrentRef = useRef(false);
  const [adding, write] = useWrite(onError);
  const fileInput = useRef<HTMLInputElement>(null);
  const availability = useCurrentImageAvailability(currentImage);
  const busy = reading || adding || addingCurrent;
  const canAddCurrent = !locked && !busy && !!currentImage && availability === 'image';
  const reason = currentImageReason(locked, currentImage ? availability : 'none', busy);
  const reasonId = useId();
  const hintId = useId();

  const addCurrent = async () => {
    if (!canAddCurrent || addingCurrentRef.current) {
      return;
    }
    addingCurrentRef.current = true;
    setAddingCurrent(true);
    try {
      const answer = await currentImage.add();
      if (answer === ADD_IMAGE_ANSWERS.added) {
        onError(null);
      } else {
        onError(answer);
      }
    } catch (error) {
      onError(message(error, 'Failed to add the image.'));
    } finally {
      addingCurrentRef.current = false;
      setAddingCurrent(false);
    }
  };

  // Choosing a file adds it to the report at once: there is no preview or second Add step.
  const choose = async (file: File | undefined) => {
    if (!file || busy) {
      return;
    }
    if (!file.type.startsWith('image/')) {
      onError('Choose an image file (PNG, JPEG, GIF, WebP or BMP).');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      onError('That image is larger than 10 MB. Choose a smaller one.');
      return;
    }
    let dataUrl: string;
    setReading(true);
    try {
      dataUrl = await readAsDataUrl(file);
    } catch (error) {
      onError(message(error, 'The image could not be read.'));
      return;
    } finally {
      setReading(false);
    }
    await write('Failed to add the image.', () => service.createItem({ itemType: 'Image', itemText: dataUrl }, { preview: file }));
  };

  return (
    <section className="rr-group rr-kit rr-key-images" data-group={group.type} aria-label="Key images" ref={element => register(group.type, element)}>
      <h3 className="rr-group-title">{group.label}</h3>
      <p className="rr-why rr-image-drop-hint">
        Choosing an image adds it here at once. Drag it into any field on the report to place it there and print with the report.
      </p>
      <div className="rr-add-current-image">
        <button
          type="button"
          className="rr-add-current-image-btn"
          aria-disabled={!canAddCurrent || undefined}
          aria-describedby={!canAddCurrent ? `${reasonId} ${hintId}` : hintId}
          onClick={addCurrent}
        >
          Add current image
        </button>
        {!canAddCurrent && (
          <p id={reasonId} className="rr-why rr-add-current-image-reason">
            {reason}
          </p>
        )}
        <p id={hintId} className="rr-why rr-add-current-image-hint">
          Try telling the Assistant to add the image for you.
        </p>
      </div>
      <ul className="rr-image-grid" aria-label="Images">
        {items.map(item => (
          <ImageTile key={itemKey(item)} item={item} dirty={dirty.has(itemKey(item))} {...view} />
        ))}
        <li className="rr-image-add-cell">
          <button
            type="button"
            className="rr-image rr-image-add"
            aria-label="Add image"
            aria-busy={busy || undefined}
            disabled={locked || busy}
            onClick={() => fileInput.current?.click()}
          >
            {busy ? '…' : '＋'}
          </button>
        </li>
      </ul>
      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        hidden
        data-testid="key-image-file"
        onChange={event => {
          const input = event.target;
          choose(input.files?.[0]).finally(() => {
            input.value = '';
          });
        }}
      />
      {adding && (
        <p className="rr-note" role="status">
          Adding the image…
        </p>
      )}
    </section>
  );
}

// ---- loading skeleton -----------------------------------------------------------------------

/** Placeholder chip widths (px) for the jump bar: the letter groups, then the draft inputs. */
const SKELETON_CHIPS = [[64, 72, 78, 58, 70, 92, 104], [78, 86, 82, 52]];

/** Placeholder groups shaped like Indication to Impression: a title width and each row's line widths. */
const SKELETON_GROUPS: { title: number; numbered?: boolean; rows: string[][] }[] = [
  { title: 74, rows: [['86%']] },
  { title: 66, rows: [['64%']] },
  { title: 82, rows: [['52%']] },
  { title: 60, numbered: true, rows: [['96%', '58%'], ['82%'], ['90%', '36%']] },
  { title: 78, numbered: true, rows: [['88%', '44%'], ['68%']] },
];

function NavSkeleton() {
  return (
    <div className="rr-nav rr-nav--skeleton" aria-hidden="true">
      {SKELETON_CHIPS.map((chips, index) => (
        <React.Fragment key={index}>
          {index > 0 && <span className="rr-nav-divider" />}
          {chips.map((width, chip) => (
            <span key={chip} className="rr-skel rr-skel--chip" style={{ width }} />
          ))}
        </React.Fragment>
      ))}
    </div>
  );
}

function GroupsSkeleton() {
  return (
    <div className="rr-data-skeleton">
      <p className="rpt-sr-only" role="status">
        Loading the report data…
      </p>
      {SKELETON_GROUPS.map((group, index) => (
        <div key={index} className="rr-skel-group" aria-hidden="true">
          <div className="rr-skel-title">
            <span className="rr-skel rr-skel--title" style={{ width: group.title }} />
            <span className="rr-skel rr-skel--count" />
          </div>
          {group.rows.map((lines, row) => (
            <div key={row} className="rr-skel-row">
              <span className="rr-skel-ord">{group.numbered && <span className="rr-skel rr-skel--ord" />}</span>
              <span className="rr-skel-lines">
                {lines.map((width, line) => (
                  <span key={line} className="rr-skel rr-skel--line" style={{ width }} />
                ))}
              </span>
            </div>
          ))}
          <span className="rr-skel rr-skel--add" />
        </div>
      ))}
    </div>
  );
}

// ---- the view -------------------------------------------------------------------------------

const loadsIntoData = (entry: DetectedDicomSr) => entry.relation === 'current' && entry.template === 'TID1500';
const ignoreError: OnError = () => undefined;

/** Detected DICOM SRs, one line each. A failed load keeps its error beside the entry. */
function DicomSrDetectedBanner({
  detected,
  locked,
  service,
}: {
  detected: DetectedDicomSr[];
  locked: boolean;
  service: ReportingDataService;
}) {
  const [dismissed, setDismissed] = useState<Record<string, boolean>>({});
  const [loaded, setLoaded] = useState<Record<string, string>>({});
  const [busy, write] = useWrite(ignoreError);
  const existingItems = service.getItems();

  const isEntryAlreadyLoaded = (entry: DetectedDicomSr, isCurrent: boolean): boolean => {
    if (isCurrent) {
      const candidates = buildDicomSrReportItems(entry.parsed);
      return candidates.length > 0 && filterNewDicomSrItems(candidates, existingItems).length === 0;
    }
    const target = normalizeDicomSrPriorText(entry.parsed.priorText);
    return (
      target.length > 0 &&
      existingItems.some(
        it => it.itemType === 'PriorReport' && normalizeDicomSrPriorText(it.itemText ?? '') === target,
      )
    );
  };

  const [failed, setFailed] = useState<Record<string, string>>({});
  const statusOf = (entry: DetectedDicomSr) => loaded[entry.id] ?? (isEntryAlreadyLoaded(entry, loadsIntoData(entry)) ? 'Already loaded' : null);
  const visible = detected.filter(entry => !dismissed[entry.id]);
  const dismiss = (id: string) => setDismissed(prev => ({ ...prev, [id]: true }));

  // Loaded entries leave on their own after a while. Each keeps its own timer.
  const dismissAfter = resolveHartrenConfig().reporting.presentation.dicomSrLoadedDismissMs;
  const timers = useRef(new Map<string, number>());
  const loadedKey = JSON.stringify(visible.filter(entry => statusOf(entry)).map(entry => entry.id));
  useEffect(() => {
    if (!dismissAfter) return;
    for (const id of JSON.parse(loadedKey) as string[]) {
      if (!timers.current.has(id)) {
        timers.current.set(id, window.setTimeout(() => setDismissed(prev => ({ ...prev, [id]: true })), dismissAfter));
      }
    }
  }, [loadedKey, dismissAfter]);
  useEffect(() => {
    const pending = timers.current;
    return () => {
      pending.forEach(timer => window.clearTimeout(timer));
      pending.clear();
    };
  }, []);

  if (visible.length === 0) {
    return null;
  }

  const load = (entry: DetectedDicomSr, isCurrent: boolean) => {
    const fallback = isCurrent ? 'Failed to load DICOM SR into Report data.' : 'Failed to load DICOM SR into Priors.';
    setFailed(prev => ({ ...prev, [entry.id]: '' }));
    write(fallback, async () => {
      try {
        if (isCurrent) {
          const res = await service.importDicomSrToReportData(entry.parsed);
          setLoaded(prev => ({
            ...prev,
            [entry.id]: res.added.length > 0
              ? `Loaded ${res.added.length} ${res.added.length === 1 ? 'candidate' : 'candidates'}`
              : 'Already loaded',
          }));
        } else {
          const res = await service.importDicomSrToPriors(entry.parsed);
          setLoaded(prev => ({ ...prev, [entry.id]: res.alreadyLoaded ? 'Already loaded' : 'Loaded into Priors' }));
        }
      } catch (error) {
        setFailed(prev => ({ ...prev, [entry.id]: message(error, fallback) }));
        throw error;
      }
    });
  };

  return (
    <section className="rr-dicom-sr-banner" data-testid="dicom-sr-detected-banner" aria-label="Detected DICOM Structured Reports">
      <ul className="rr-dicom-sr-list">
        {visible.map(entry => {
          const isCurrent = loadsIntoData(entry);
          const summaryParts: string[] = [
            entry.relation === 'prior' ? `Prior ${entry.template === 'TID1500' ? 'TID 1500' : 'TID 2000'}` : entry.template === 'TID1500' ? 'TID 1500' : 'TID 2000',
          ];
          const srLabel = entry.parsed.documentTitle || entry.seriesDescription;
          if (srLabel) {
            summaryParts.push(srLabel);
          }
          if (entry.measurementCount > 0) {
            summaryParts.push(`${entry.measurementCount} ${entry.measurementCount === 1 ? 'measurement' : 'measurements'}`);
          }
          if (entry.findingCount > 0) {
            summaryParts.push(`${entry.findingCount} ${entry.findingCount === 1 ? 'finding' : 'findings'}`);
          }
          if (entry.studyDate) {
            summaryParts.push(entry.studyDate);
          }
          const summary = `DICOM SR · ${summaryParts.join(' · ')}`;
          const statusLabel = statusOf(entry);
          const loadLabel = isCurrent ? 'Load into Report Data' : 'Load into Priors';
          return (
            <li key={entry.id} className="rr-dicom-sr-offer">
              <span className="rr-dicom-sr-summary" title={summary}>{summary}</span>
              <span className="rr-dicom-sr-offer-actions">
                {statusLabel ? (
                  <span className="rr-dicom-sr-loaded" role="status">{statusLabel}</span>
                ) : (
                  <button
                    type="button"
                    className="rr-dicom-sr-accept"
                    data-testid={isCurrent ? 'load-dicom-sr-current' : 'load-dicom-sr-prior'}
                    disabled={locked || busy}
                    aria-label={loadLabel}
                    title={loadLabel}
                    onClick={() => load(entry, isCurrent)}
                  >
                    Load
                  </button>
                )}
                <button type="button" className="rpt-icon-button" aria-label="Dismiss detected DICOM SR" title="Dismiss" onClick={() => dismiss(entry.id)}>
                  ×
                </button>
              </span>
              {failed[entry.id] && !statusLabel && <span className="rr-dicom-sr-error" role="alert">{failed[entry.id]}</span>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The Report data view: what was captured (typed or dictated), the inputs to the draft, and the images. */
export default function ReportDataView({
  service,
  currentImage,
  detectedDicomSrs = [],
  candidateBridge,
}: {
  service: ReportingDataService;
  currentImage?: CurrentImageSource;
  detectedDicomSrs?: DetectedDicomSr[];
  candidateBridge?: CandidateViewportBridge;
}) {
  useServiceVersion(service, EVENTS);
  const [error, setError] = useState<string | null>(null);
  // The item the user asked to delete and has not yet confirmed. A second click on Delete in the same
  // tick is ignored by `write`, so one item is never deleted twice.
  const [removal, setRemoval] = useState<RemoveRequest | null>(null);
  const [removing, write] = useWrite(setError);
  // The jump bar scrolls sideways; the wheel moves it left and right.
  const navRef = useWheelScrollX<HTMLElement>();
  const sections = useRef<Record<string, HTMLElement | null>>({});
  const register = (type: string, element: HTMLElement | null) => {
    sections.current[type] = element;
  };

  const busy = service.getBusy();
  const locked = service.isLocked();
  const cited = new Set(service.getCitedItemIds());
  const dirty = new Set(service.getDirtyItemIds());
  const dirtyTypes = new Set(service.getDirtyTypes());
  const state = service.getInitState();
  // 'idle' is the moment before the load starts: it shows the skeleton too, not a blank panel.
  const loading = state !== 'ready' && state !== 'error';
  const items = service.getItems();
  const comparisonRows = typeof service.getPriorComparisonRows === 'function' ? service.getPriorComparisonRows() : [];
  const comparisonKey = items
    .map(item => [item.itemID, item.itemText, JSON.stringify([
        (item as { review?: unknown }).review ?? null,
        (item as { Review?: unknown }).Review ?? null,
        (item as { reviewDecision?: unknown }).reviewDecision ?? null,
        (item as { ReviewDecision?: unknown }).ReviewDecision ?? null,
      ])].join('|'))
    .join(';');
  useEffect(() => {
    if (state === 'ready' && typeof service.refreshPriorComparison === 'function') {
      void service.refreshPriorComparison();
    }
    // Reload when the report data changes (items added, edited, accepted or rejected, priors attached).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [service, state, comparisonKey]);
  const jumpToComparisonRow = (row: PriorComparisonRow) => {
    const item = row.currentCandidateId ? items.find(i => i.itemID === row.currentCandidateId) : undefined;
    const target = item ? candidateViewportTarget(item) : null;
    if (target && candidateBridge) {
      // Resolve a prior image only for matched rows. Prefer the row's prior candidate: either a plain
      // report item ID or <PriorReport item ID>:<lesion key> for a lesion saved inside a PriorReport.
      type PriorImage = Partial<{ studyInstanceUid: string; seriesInstanceUid: string; sopInstanceUid: string; frame: number }>;
      const imageOfPriorLesion = (lesion: PriorLesion | undefined): PriorImage | null => {
        if (!lesion || !(lesion.studyInstanceUid || lesion.seriesInstanceUid || lesion.sopInstanceUid)) return null;
        return {
          ...(lesion.studyInstanceUid ? { studyInstanceUid: lesion.studyInstanceUid } : {}),
          ...(lesion.seriesInstanceUid ? { seriesInstanceUid: lesion.seriesInstanceUid } : {}),
          ...(lesion.sopInstanceUid ? { sopInstanceUid: lesion.sopInstanceUid } : {}),
          ...(typeof lesion.frame === 'number' ? { frame: lesion.frame } : {}),
        };
      };
      let priorImage: PriorImage | null = null;
      if (row.matchStatus === 'matched') {
        if (row.priorCandidateId) {
          const separator = row.priorCandidateId.indexOf(':');
          if (separator >= 0) {
            const priorItemId = row.priorCandidateId.slice(0, separator);
            const lesionKey = row.priorCandidateId.slice(separator + 1);
            const priorItem = items.find(i => i.itemID === priorItemId);
            if (priorItem && lesionKey) {
              const lesions: readonly PriorLesion[] = priorLesionsFromItem(priorItem);
              priorImage = imageOfPriorLesion(
                lesions.find(l => l.trackingUid === lesionKey) ??
                lesions.find(l => l.trackingId === lesionKey)
              );
            }
          } else {
            const priorItem = items.find(i => i.itemID === row.priorCandidateId);
            const priorTarget = priorItem ? candidateViewportTarget(priorItem) : null;
            if (priorTarget?.image) {
              priorImage = priorTarget.image;
            }
          }
        } else {
          // No explicit prior candidate: search every PriorReport for the tracking UID first.
          const lesions: PriorLesion[] = items
            .filter(i => i.itemType === 'PriorReport')
            .flatMap(i => priorLesionsFromItem(i));
          const rowTrackingUid = row.trackingUniqueIdentifier || null;
          const byUid = rowTrackingUid ? lesions.find(l => l.trackingUid === rowTrackingUid) : undefined;
          const byId = !byUid && row.trackingId
            ? lesions.find(l =>
                l.trackingId === row.trackingId &&
                (!rowTrackingUid || !l.trackingUid || l.trackingUid === rowTrackingUid))
            : undefined;
          priorImage = imageOfPriorLesion(byUid ?? byId);
        }
      }
      void candidateBridge.jumpToComparisonLesion({
        current: target.image ?? {},
        currentGeometry: target.geometry,
        prior: priorImage,
      });
    }
    if (row.currentCandidateId && typeof document !== 'undefined') {
      const element = Array.from(document.querySelectorAll('[data-item-id]')).find(
        el => el.getAttribute('data-item-id') === row.currentCandidateId
      );
      element?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    }
  };
  const rejectedCandidates = items.filter(item => isExternalAiCandidateItem(item) && candidateReviewState(item) === 'rejected');
  const activeItems = rejectedCandidates.length > 0
    ? items.filter(item => !(isExternalAiCandidateItem(item) && candidateReviewState(item) === 'rejected'))
    : items;
  const groups = groupItems(activeItems);
  const extraTypes = otherTypes(groups);
  // One "Other" section for every type without its own, not one raw-type heading each.
  const others = otherItems(activeItems);
  const view: ViewProps = { service, onError: setError, locked, requestRemove: setRemoval, candidateBridge };

  // The question is for an item that is still there, on a report that can still be changed (the
  // assistant may have deleted it meanwhile, or the report been signed in another window).
  const asking = removal && !locked && items.some(item => itemKey(item) === itemKey(removal.item)) ? removal : null;
  // The Assistant's delete asks through the service and deletes only after Delete
  // here. One dialog at a time: the user's own question first.
  const assistantAsks = asking ? null : service.getRemovalQuestion?.() ?? null;
  const assistantImagePosition =
    assistantAsks && isImageItem(assistantAsks)
      ? items.filter(isImageItem).findIndex(item => itemKey(item) === itemKey(assistantAsks)) + 1
      : 0;

  // Whether it worked or not the question is closed: a refusal shows in the banner.
  const confirmRemoval = () => {
    if (asking) {
      write(asking.failure, () => service.deleteItem(asking.item.itemID), () => setRemoval(null));
    }
  };

  const jump = (type: string) => sections.current[type]?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
  const navChip = (group: ItemGroupDefinition) => (
    <button
      key={group.type}
      type="button"
      className="rr-nav-chip"
      data-dirty={(group === OTHER_GROUP ? extraTypes.some(type => dirtyTypes.has(type)) : dirtyTypes.has(group.type)) ? 'true' : undefined}
      onClick={() => jump(group.type)}
    >
      <span className="rr-nav-label">{group.label}</span>
      <span className="rr-nav-count">{(group === OTHER_GROUP ? others : groups[group.type] ?? []).length || ''}</span>
    </button>
  );

  const groupProps = { ...view, cited, dirty, creating: busy.creating, register };

  return (
    <div className="rr-data">
      {error && (
        <div className="rr-banner" role="alert">
          <span>{error}</span>
          <button type="button" className="rpt-icon-button" aria-label="Dismiss" onClick={() => setError(null)}>
            ×
          </button>
        </div>
      )}
      {(resolveHartrenConfig().reporting.showJumpBar ?? SHOW_JUMP_BAR) && state === 'ready' && (
        <nav className="rr-nav" aria-label="Report sections" ref={navRef}>
          <div className="rr-nav-group" role="group" aria-label="On the report">
            {LETTER_GROUPS.map(navChip)}
          </div>
          <span className="rr-nav-divider" aria-hidden="true" />
          <div className="rr-nav-group" role="group" aria-label="Draft inputs">
            {DRAFT_GROUPS.map(navChip)}
            {others.length > 0 && navChip(OTHER_GROUP)}
          </div>
        </nav>
      )}
      {(resolveHartrenConfig().reporting.showJumpBar ?? SHOW_JUMP_BAR) && loading && <NavSkeleton />}
      <div className="rr-data-scroll" aria-busy={loading || undefined}>
        {loading && <GroupsSkeleton />}
        {state === 'error' && (
          <p className="rr-state-text" role="alert">
            The report data could not be loaded.
          </p>
        )}
        {state === 'ready' && (
          <>
            <DicomSrDetectedBanner detected={detectedDicomSrs} locked={locked} service={service} />
            {items.length === 0 && <p className="rr-empty">Nothing has been captured yet. Dictate to the assistant or add an item.</p>}
            {LETTER_GROUPS.map(group => (
              <ItemGroup key={group.type} group={group} items={groups[group.type] ?? []} {...groupProps} />
            ))}
            <LesionComparisonSection
              rows={comparisonRows}
              onJump={jumpToComparisonRow}
              hasPriorStudy={(groups.PriorReport ?? []).length > 0}
              resolveImagePosition={candidateBridge ? (ref) => candidateBridge.resolveImagePosition(ref) : undefined}
              reportId={typeof service.getPriorComparisonReportId === 'function' ? service.getPriorComparisonReportId() : null}
              onPriorLink={
                typeof service.setPriorLesionLink === 'function' ? request => service.setPriorLesionLink(request) : undefined
              }
              locked={locked}
            />
            {DRAFT_GROUPS.map(group => {
              const own = groups[group.type] ?? [];
              switch (group.type) {
                case REPORT_INSTRUCTION_TYPE:
                  // One group: typed instructions, the Assistant's, and the older
                  // Instruction / ContentInstruction items. All stay and every Generate follows them.
                  return <InstructionsGroup key={group.type} group={group} items={own} {...groupProps} />;
                case 'Measurement':
                  return <MeasurementsGroup key={group.type} group={group} items={own} {...groupProps} />;
                case 'PriorReport':
                  return <PriorReportsGroup key={group.type} group={group} items={own} {...groupProps} />;
                default:
                  return <ImagesGroup key={group.type} group={group} items={own} currentImage={currentImage} {...groupProps} />;
              }
            })}
            {others.length > 0 && <ItemGroup key={OTHER_GROUP.type} group={OTHER_GROUP} items={others} listOnly {...groupProps} />}
            {rejectedCandidates.length > 0 && (
              <details className="rr-group rr-kit rr-rejected-candidates" data-testid="rejected-candidates-section">
                <summary className="rr-group-title">
                  Rejected candidates ({rejectedCandidates.length})
                </summary>
                <ul className="rr-list">
                  {rejectedCandidates.map(item => {
                    const summaryText = item.itemType === 'Measurement'
                      ? describeMeasurement(parseMeasurement(item.itemText))
                      : candidateDraftText(item) || item.itemText;
                    return (
                      <li key={itemKey(item)} className="rr-rejected-candidate-row" data-testid={`rejected-candidate-${item.itemID}`}>
                        <span className="rr-tag rr-source-tag rr-dicom-sr-tag" title={candidateProvenanceTooltip(item)}>{candidateProvenanceLabel(item)}</span>
                        <span className="rr-rejected-candidate-text">{summaryText}</span>
                        {service.restoreCandidateItem && (
                          <button
                            type="button"
                            className="rr-dicom-sr-accept"
                            data-testid="restore-candidate"
                            disabled={locked}
                            onClick={() => write('Failed to restore candidate.', () => service.restoreCandidateItem(item.itemID))}
                          >
                            Restore
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </details>
            )}
          </>
        )}
      </div>
      {asking && (
        <ConfirmDialog
          tone="danger"
          title={`Delete this ${asking.noun}?`}
          body={
            <>
              {asking.preview?.trim() && <blockquote className="rr-dialog-quote">{glimpse(asking.preview)}</blockquote>}
              <p>It is removed from the report data. This cannot be undone.</p>
            </>
          }
          confirmLabel="Delete"
          busy={removing}
          onConfirm={confirmRemoval}
          onCancel={() => setRemoval(null)}
        />
      )}
      {assistantAsks && (
        <ConfirmDialog
          tone="danger"
          title={`Delete this ${itemNoun(assistantAsks.itemType)}?`}
          body={
            <>
              {assistantImagePosition > 0 && (
                <DeleteImagePreview service={service} item={assistantAsks} position={assistantImagePosition} />
              )}
              {!isImageItem(assistantAsks) && assistantAsks.itemText?.trim() && (
                <blockquote className="rr-dialog-quote">{glimpse(assistantAsks.itemText)}</blockquote>
              )}
              <p>The Assistant asked to delete it. It is removed from the report data. This cannot be undone.</p>
            </>
          }
          confirmLabel="Delete"
          cancelLabel="Keep"
          onConfirm={() => service.answerRemoval(true)}
          onCancel={() => service.answerRemoval(false)}
        />
      )}
    </div>
  );
}

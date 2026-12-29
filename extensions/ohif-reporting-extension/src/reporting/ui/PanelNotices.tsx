import React, { createContext, useContext, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { resolvePresentation } from '../../sdk/hartrenConfig';
import { CloseIcon, InfoIcon, WarningIcon } from './panelIcons';
import { Popover, usePopoverState } from './Popover';

/** Notice categories, highest priority first. */
export const NOTICE_PRIORITY = ['save', 'order', 'fhircast', 'template', 'info'] as const;
export type NoticePriority = (typeof NOTICE_PRIORITY)[number];
export type NoticeTone = 'info' | 'warning' | 'error';

export interface NoticeAction {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  ariaLabel?: string;
}

export interface NoticeSpec {
  id: string;
  priority: NoticePriority;
  tone?: NoticeTone;
  /** Short lead-in, shown in bold. */
  title?: string;
  /** The one-line text. */
  text?: string;
  /** Longer text for the expanded view; defaults to title and text. */
  fullText?: string;
  /** Screen reader role of the text. */
  live?: 'status' | 'alert' | 'note';
  actions?: NoticeAction[];
  /** Only notices the user may put away get a dismiss control. */
  onDismiss?: () => void;
  dismissLabel?: string;
  dismissTitle?: string;
  /** Details shown in a popover instead of the expanded text. */
  details?: React.ReactNode;
  detailsLabel?: string;
  /** Visible label of the control that opens the details. */
  detailsAction?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Inline content from another component, in place of the text. */
  content?: React.ReactNode;
  dataCy?: string;
  testId?: string;
  dataStatus?: string;
}

export function sortNotices(notices: readonly NoticeSpec[]): NoticeSpec[] {
  return notices
    .map((notice, index) => ({ notice, index }))
    .sort((a, b) => NOTICE_PRIORITY.indexOf(a.notice.priority) - NOTICE_PRIORITY.indexOf(b.notice.priority) || a.index - b.index)
    .map(entry => entry.notice);
}

class NoticeStore {
  private readonly entries = new Map<string, NoticeSpec>();
  private snapshot: NoticeSpec[] = [];
  private readonly listeners = new Set<() => void>();
  get = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  set(notice: NoticeSpec) {
    this.entries.set(notice.id, notice);
    this.emit();
  }
  remove(id: string) {
    if (this.entries.delete(id)) this.emit();
  }
  private emit() {
    this.snapshot = sortNotices([...this.entries.values()]);
    this.listeners.forEach(listener => listener());
  }
}

export type PanelSlotName = 'header' | 'controls' | 'overlay';

interface PanelChrome {
  notices: NoticeStore;
  slots: Record<PanelSlotName, HTMLElement | null>;
  /** The panel is narrower than the configured narrow width. */
  narrow: boolean;
  /** The panel is collapsed to the rail. */
  hidden: boolean;
  /** The header shows failed autosaves of the open report. */
  saveStatusInHeader: boolean;
  setSaveFailure: (detail: string | null) => void;
}

const ChromeContext = createContext<PanelChrome | null>(null);

export const usePanelChrome = () => useContext(ChromeContext);

/** Hosts the shared notice row and the slots that views fill with their controls. */
export function usePanelChromeHost(options: { narrow: boolean; hidden: boolean; setSaveFailure: (detail: string | null) => void }) {
  const [notices] = useState(() => new NoticeStore());
  const [slots, setSlots] = useState<Record<PanelSlotName, HTMLElement | null>>({ header: null, controls: null, overlay: null });
  const refs = useMemo(() => {
    const make = (name: PanelSlotName) => (element: HTMLElement | null) =>
      setSlots(current => (current[name] === element ? current : { ...current, [name]: element }));
    return { header: make('header'), controls: make('controls'), overlay: make('overlay') };
  }, []);
  const { narrow, hidden, setSaveFailure } = options;
  const chrome = useMemo<PanelChrome>(
    () => ({ notices, slots, narrow, hidden, saveStatusInHeader: true, setSaveFailure }),
    [notices, slots, narrow, hidden, setSaveFailure]
  );
  return { chrome, refs };
}

export const PanelChromeProvider = ChromeContext.Provider;

/** Draws `children` in a slot of the surrounding panel, or in place when there is no such panel. */
export function PanelSlot({ name, children }: { name: PanelSlotName; children: React.ReactNode }) {
  const chrome = usePanelChrome();
  if (!chrome) return <>{children}</>;
  const target = chrome.slots[name];
  return target ? createPortal(children, target) : null;
}

/** Plain text of inline content, so a notice drawn from another component can still be announced. */
function contentText(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(contentText).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) return contentText(node.props.children);
  return '';
}

const fullTextOf = (notice: NoticeSpec) =>
  notice.fullText ?? ([notice.title, notice.text].filter(Boolean).join(' ') || contentText(notice.content).replace(/\s+/g, ' ').trim());

function Actions({ notice }: { notice: NoticeSpec }) {
  return (
    <>
      {notice.actions?.map(action => (
        <button
          key={action.label}
          type="button"
          className="rpt-notice-action"
          disabled={action.disabled}
          aria-label={action.ariaLabel}
          onClick={action.onClick}
        >
          {action.label}
        </button>
      ))}
    </>
  );
}

function Dismiss({ notice }: { notice: NoticeSpec }) {
  if (!notice.onDismiss) return null;
  return (
    <button
      type="button"
      className="rpt-notice-dismiss"
      aria-label={notice.dismissLabel ?? 'Dismiss'}
      title={notice.dismissTitle ?? notice.dismissLabel ?? 'Dismiss'}
      onClick={notice.onDismiss}
    >
      <CloseIcon size={12} />
    </button>
  );
}

function ToneIcon({ tone }: { tone: NoticeTone }) {
  return <span className="rpt-notice-icon">{tone === 'info' ? <InfoIcon /> : <WarningIcon />}</span>;
}

function NoticeLine({ notice, wrap = false }: { notice: NoticeSpec; wrap?: boolean }) {
  const local = usePopoverState();
  const open = notice.open ?? local.open;
  const setOpen = notice.onOpenChange ?? local.setOpen;
  const tone = notice.tone ?? 'info';
  const full = fullTextOf(notice);
  const hasDetails = notice.details !== undefined;
  const expandable = hasDetails || !wrap;
  const summary = notice.content !== undefined ? notice.content : (
    <>
      {notice.title && <strong>{notice.title}</strong>}
      {notice.title && notice.text ? ' ' : null}
      {notice.text && <span>{notice.text}</span>}
    </>
  );
  return (
    <div
      className="rpt-notice"
      data-tone={tone}
      data-wrap={wrap ? 'true' : undefined}
      data-cy={notice.dataCy}
      data-testid={notice.testId}
      data-status={notice.dataStatus}
    >
      <ToneIcon tone={tone} />
      {expandable ? (
        <Popover
          open={open}
          onOpenChange={setOpen}
          label={notice.detailsLabel ?? notice.title ?? 'Notice'}
          align="stretch"
          className="rpt-notice-main"
          panelClassName="rpt-notice-details"
          trigger={props => (
            <span className="rpt-notice-live" role={notice.live}>
              <button {...props} type="button" className="rpt-notice-text" title={full || undefined} aria-label={notice.detailsAction ? `${full} ${notice.detailsAction}` : undefined} onMouseEnter={event => { if (!full) event.currentTarget.title = event.currentTarget.textContent ?? ''; }}>
                <span className="rpt-notice-summary">{summary}</span>
                {notice.detailsAction && <span className="rpt-notice-more-label">{notice.detailsAction}</span>}
              </button>
            </span>
          )}
        >
          {close => (
            <>
              <button type="button" className="rpt-popover-close" aria-label="Close" title="Close" onClick={close}>
                <CloseIcon size={12} />
              </button>
              {hasDetails ? notice.details : (
                <div className="rpt-notice-full">
                  {notice.content !== undefined ? notice.content : <p>{full}</p>}
                  {notice.actions?.length ? <div className="rpt-notice-full-actions"><Actions notice={notice} /></div> : null}
                </div>
              )}
            </>
          )}
        </Popover>
      ) : (
        <span className="rpt-notice-live rpt-notice-text" role={notice.live}>
          {summary}
        </span>
      )}
      {notice.actions?.length ? <span className="rpt-notice-actions"><Actions notice={notice} /></span> : null}
      <Dismiss notice={notice} />
    </div>
  );
}

/** The shared notice row: the highest-priority notice, and the others behind "+N". Nothing when empty. */
export function NoticeList({ notices }: { notices: readonly NoticeSpec[] }) {
  const more = usePopoverState();
  const sorted = sortNotices(notices);
  const rest = sorted.slice(1);
  // Details that opened by themselves behind "+N" bring the overflow list up.
  const restOpen = rest.some(notice => notice.open);
  const [seen, setSeen] = useState(false);
  if (restOpen !== seen) {
    setSeen(restOpen);
    if (restOpen) more.setOpen(true);
  }
  if (sorted.length === 0) return null;
  if (resolvePresentation().notices === 'stacked') {
    return (
      <div className="rpt-notice-row rpt-notice-row--stacked" data-testid="notice-row">
        {sorted.map(notice => <NoticeLine key={notice.id} notice={notice} wrap />)}
      </div>
    );
  }
  const [first] = sorted;
  return (
    <div className="rpt-notice-row" data-tone={first.tone ?? 'info'} data-testid="notice-row">
      <NoticeLine key={first.id} notice={first} />
      {rest.length > 0 && (
        <Popover
          open={more.open}
          onOpenChange={next => {
            more.setOpen(next);
            if (!next) rest.forEach(notice => notice.open && notice.onOpenChange?.(false));
          }}
          label="More notices"
          align="end"
          className="rpt-notice-overflow"
          panelClassName="rpt-notice-list"
          trigger={props => (
            <button {...props} type="button" className="rpt-notice-count" aria-label={`${rest.length} more ${rest.length === 1 ? 'notice' : 'notices'}`} title="More notices">
              +{rest.length}
            </button>
          )}
        >
          {rest.map(notice => <NoticeLine key={notice.id} notice={notice} wrap />)}
        </Popover>
      )}
      {rest.length > 0 && (
        // Notices behind "+N" are still announced.
        <span className="rpt-sr-only" aria-live="polite" data-testid="notice-overflow-live">
          {rest.filter(notice => notice.live === 'alert' || notice.live === 'status').map(fullTextOf).join(' ')}
        </span>
      )}
    </div>
  );
}

export function NoticeRow() {
  const chrome = usePanelChrome();
  if (!chrome) return null;
  return <StoredNotices store={chrome.notices} />;
}

function StoredNotices({ store }: { store: NoticeStore }) {
  const notices = useSyncExternalStore(store.subscribe, store.get, store.get);
  return <NoticeList notices={notices} />;
}

/** Adds a notice to the panel's shared row. Outside a panel it draws a row of its own. */
export function PanelNotice(notice: NoticeSpec) {
  const chrome = usePanelChrome();
  const store = chrome?.notices;
  const { id } = notice;
  useLayoutEffect(() => {
    store?.set(notice);
  });
  useLayoutEffect(() => () => store?.remove(id), [store, id]);
  return store ? null : <NoticeList notices={[notice]} />;
}

/** Several notices from one component. */
export function PanelNotices({ notices }: { notices: readonly NoticeSpec[] }) {
  const chrome = usePanelChrome();
  const store = chrome?.notices;
  const shown = useRef<string[]>([]);
  useLayoutEffect(() => {
    if (!store) return;
    const ids = notices.map(notice => notice.id);
    shown.current.filter(id => !ids.includes(id)).forEach(id => store.remove(id));
    notices.forEach(notice => store.set(notice));
    shown.current = ids;
  });
  useLayoutEffect(
    () => () => {
      shown.current.forEach(id => store?.remove(id));
      shown.current = [];
    },
    [store]
  );
  return store ? null : <NoticeList notices={notices} />;
}

/**
 * The OHIF side of following a launch context source (a FHIRcast hub, a host message): when the
 * context names another study, open it in the viewer. Everything else (the hub, the status bar, the
 * report) lives in the Reporting SDK and reporting UI; this is the thin viewer adapter.
 *
 * A study with a Study Instance UID opens at ?StudyInstanceUIDs=; an accession-only study opens
 * through the accession launch (#accession=), which finds the study and reports when it can't. A close
 * leaves the viewer as it is.
 */
import { studyHref } from '../reporting/orders/accessionLaunch';
import type { LaunchContext, Unsubscribe } from './viewerAdapterContract';

export interface LaunchContextChangeLike {
  readonly context: LaunchContext | null;
  readonly source: string;
}

export interface LaunchContextSourceLike {
  readonly current: LaunchContext | null;
  subscribe(listener: (change: LaunchContextChangeLike) => void): Unsubscribe;
}

/** The part of window the default navigation uses. */
export interface NavigationWindow {
  readonly location: { readonly href: string; assign(href: string): void; reload(): void };
}

/**
 * Opens an address in this window. An address that differs only in its fragment would just move the
 * fragment (the page does not reload and the viewer keeps the old study), so reload afterwards and let
 * the viewer start on the new fragment.
 */
export function navigateWindow(win: NavigationWindow, target: string): void {
  const strip = (address: string) => {
    const url = new URL(address, 'http://local');
    url.hash = '';
    return url.toString();
  };
  const sameDocument = strip(win.location.href) === strip(target);
  win.location.assign(target);
  if (sameDocument) win.location.reload();
}

export interface OhifStudyNavigatorDeps {
  readonly controller: LaunchContextSourceLike;
  /** The viewer's address now. Default window.location.href. */
  readonly href?: () => string;
  /** Opens an address. Default navigateWindow(window, ...): assign, and reload when only the fragment changes. */
  readonly navigate?: (href: string) => void;
}

/** The first StudyInstanceUIDs in an address (fragment first, then query). */
export function openStudyUid(href: string): string | null {
  const url = new URL(href, 'http://local');
  const read = (params: URLSearchParams) => (params.get('StudyInstanceUIDs') ?? params.get('studyInstanceUIDs') ?? '').split(',')[0].trim();
  return read(new URLSearchParams(url.hash.replace(/^#/, ''))) || read(url.searchParams) || null;
}

const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** True when the address is relative and has no leading slash, like "viewer?...". */
function isBareRelative(href: string): boolean {
  return !HAS_SCHEME.test(href) && !href.startsWith('/');
}

/** Writes a URL back in the form of the address it came from: absolute, root-relative, or relative without a leading slash. */
function formatLike(href: string, url: URL): string {
  if (HAS_SCHEME.test(href)) return url.toString();
  const rest = url.pathname + url.search + url.hash;
  return isBareRelative(href) ? rest.replace(/^\//, '') : rest;
}

/** The address without a study named in its query, so a stale ?StudyInstanceUIDs= cannot outrank the fragment we set. */
function withoutQueryStudy(href: string): string {
  const url = new URL(href, 'http://local');
  url.searchParams.delete('StudyInstanceUIDs');
  url.searchParams.delete('studyInstanceUIDs');
  return formatLike(href, url);
}

/** The address that opens the context's study, or null when the viewer already shows it. */
export function navigationFor(href: string, context: LaunchContext): string | null {
  const uid = context.study.studyInstanceUid;
  if (uid) {
    if (openStudyUid(href) === uid) return null;
    const next = studyHref(withoutQueryStudy(href), uid);
    return isBareRelative(href) ? next.replace(/^\//, '') : next;
  }
  const accession = context.study.accessionNumber;
  if (!accession) return null;
  const url = new URL(withoutQueryStudy(href), 'http://local');
  const params = new URLSearchParams(url.hash.replace(/^#/, ''));
  params.delete('StudyInstanceUIDs');
  params.set('accession', accession);
  url.hash = params.toString();
  return formatLike(href, url);
}

export class OhifStudyNavigator {
  constructor(private readonly deps: OhifStudyNavigatorDeps) {}

  /** Follows context changes until the returned function is called. */
  start(): Unsubscribe {
    return this.deps.controller.subscribe(change => {
      if (change.context) this.open(change.context);
    });
  }

  private open(context: LaunchContext): void {
    const href = this.deps.href?.() ?? window.location.href;
    const next = navigationFor(href, context);
    if (next === null) return;
    (this.deps.navigate ?? (target => navigateWindow(window, target)))(next);
  }
}

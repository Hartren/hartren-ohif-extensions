import type { OrderQueryResult } from './orderQuery';

/**
 * Launch by accession: `#accession=<value>` in the viewer address opens the study the tenant's order points to.
 * The value is read from the fragment only (never sent to a server in the URL), removed from the address at once,
 * and resolved with an authenticated request whose body carries it. A Study Instance UID in the same address wins.
 */
export const LAUNCH_MESSAGES = {
  notFound: "We couldn't open this case.",
  noImages: "Images for this study aren't in Hartren yet.",
  unavailable: 'Orders are unavailable right now. Try again.',
} as const;

export type LaunchOutcome =
  | { kind: 'none' }
  | { kind: 'study' }
  | { kind: 'open'; studyInstanceUid: string }
  | { kind: 'message'; message: string };

function fragment(href: string): URLSearchParams | null {
  try {
    return new URLSearchParams(new URL(href, 'http://local').hash.replace(/^#/, ''));
  } catch {
    return null;
  }
}

/** The accession named in the fragment, and the address without it. */
export function readAccessionLaunch(href: string): { accession: string; hasStudy: boolean; cleanedHref: string } | null {
  const params = fragment(href);
  const accession = params?.get('accession')?.trim();
  if (!params || !accession) return null;
  params.delete('accession');
  const url = new URL(href, 'http://local');
  url.hash = params.toString();
  // OHIF reads the study from the query (`?StudyInstanceUIDs=`) as well as the fragment.
  const study = (p: URLSearchParams) => Boolean(p.get('StudyInstanceUIDs') || p.get('studyInstanceUIDs') || p.get('StudyInstanceUID'));
  const cleaned = href.startsWith('http') ? url.toString() : `${url.pathname}${url.search}${url.hash}`;
  return {
    accession: accession.slice(0, 64),
    hasStudy: study(params) || study(url.searchParams),
    cleanedHref: cleaned.replace(/#$/, ''),
  };
}

/** What a query answer means for the launch. Several orders on one accession share one study. */
export function launchOutcome(result: OrderQueryResult): LaunchOutcome {
  if (result.kind === 'disabled') return { kind: 'message', message: LAUNCH_MESSAGES.notFound };
  const withStudy = result.rows.filter(row => row.studyInstanceUid);
  const available = withStudy.find(row => row.images === 'available');
  if (available?.studyInstanceUid) return { kind: 'open', studyInstanceUid: available.studyInstanceUid };
  if (withStudy.length || result.rows.length) return { kind: 'message', message: LAUNCH_MESSAGES.noImages };
  return { kind: 'message', message: LAUNCH_MESSAGES.notFound };
}

/** The viewer address for the study, on the launch's own path, keeping the other fragment values. */
export function studyHref(launchHref: string, studyInstanceUid: string): string {
  const url = new URL(launchHref, 'http://local');
  const params = new URLSearchParams(url.hash.replace(/^#/, ''));
  params.delete('accession');
  params.set('StudyInstanceUIDs', studyInstanceUid);
  url.hash = params.toString();
  return launchHref.startsWith('http') ? url.toString() : `${url.pathname}${url.search}${url.hash}`;
}

export interface LaunchDeps {
  win: Pick<Window, 'location' | 'history'>;
  resolve: (accession: string) => Promise<OrderQueryResult>;
  notify: (message: string) => void;
  /** Whether a token is available now. No request is sent (and the accession never leaves) until it is. */
  hasToken: () => Promise<boolean>;
  /** True for a failure that sign-in can fix (a 401): the launch waits for a token and tries once more. */
  isSignInNeeded: (error: unknown) => boolean;
  retryDelayMs?: number;
  maxWaitMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

/** Runs a launch named in the current address. Resolves when it has opened the study or said why it could not. */
export async function runAccessionLaunch(deps: LaunchDeps): Promise<LaunchOutcome> {
  const launch = readAccessionLaunch(deps.win.location.href);
  if (!launch) return { kind: 'none' };
  // Out of the address bar and history first, before any request.
  deps.win.history.replaceState(deps.win.history.state, '', launch.cleanedHref);
  if (launch.hasStudy) return { kind: 'study' };

  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)));
  const retryDelayMs = deps.retryDelayMs ?? 3000;
  const deadline = (deps.maxWaitMs ?? 120_000) / retryDelayMs;
  // At most two requests: the first with a token, and one more after a 401 (a token refreshed meanwhile).
  let authFailures = 0;
  const giveUp = () => {
    deps.notify(LAUNCH_MESSAGES.notFound);
    return { kind: 'message', message: LAUNCH_MESSAGES.notFound } as const;
  };
  for (let attempt = 0; ; attempt++) {
    let signedIn = false;
    try {
      signedIn = await deps.hasToken();
    } catch {
      signedIn = false;
    }
    if (!signedIn) {
      // Signed out: wait for sign-in without sending anything.
      if (attempt >= deadline) return giveUp();
      await sleep(retryDelayMs);
      continue;
    }
    try {
      const outcome = launchOutcome(await deps.resolve(launch.accession));
      if (outcome.kind === 'open') {
        deps.win.location.replace(studyHref(launch.cleanedHref, outcome.studyInstanceUid));
      } else if (outcome.kind === 'message') {
        deps.notify(outcome.message);
      }
      return outcome;
    } catch (error) {
      if (deps.isSignInNeeded(error)) {
        authFailures += 1;
        if (authFailures < 2 && attempt < deadline) {
          await sleep(retryDelayMs);
          continue;
        }
        return giveUp();
      }
      const message = deps.isSignInNeeded(error) ? LAUNCH_MESSAGES.notFound : LAUNCH_MESSAGES.unavailable;
      deps.notify(message);
      return { kind: 'message', message };
    }
  }
}

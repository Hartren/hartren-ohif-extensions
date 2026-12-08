import { LAUNCH_MESSAGES, launchOutcome, readAccessionLaunch, runAccessionLaunch, studyHref } from '../../../src/reporting/orders/accessionLaunch';
import type { OrderQueryResult } from '../../../src/reporting/orders/orderQuery';

const BASE = 'https://viewer.example.test/hartren/sample-studies';

function fakeWindow(href: string) {
  const win = {
    location: { href, replace: jest.fn() },
    history: { state: null, replaceState: jest.fn((_s: unknown, _t: string, url: string) => (win.location.href = url)) },
  };
  return win;
}

const found = (images: 'available' | 'missing'): OrderQueryResult => ({
  kind: 'ok',
  rows: [{ status: 'new', accession: 'SIMACC1', studyInstanceUid: '2.25.1000.1', images }],
});

describe('launch by accession', () => {
  it('reads the accession from the fragment only and removes it', () => {
    expect(readAccessionLaunch(`${BASE}?accession=SIMACC1`)).toBeNull();
    expect(readAccessionLaunch(`${BASE}#accession=SIMACC1&x=1`)).toEqual({
      accession: 'SIMACC1',
      hasStudy: false,
      cleanedHref: `${BASE}#x=1`,
    });
    expect(readAccessionLaunch(`${BASE}#accession=SIMACC1&StudyInstanceUIDs=2.25.1`)?.hasStudy).toBe(true);
    // OHIF also takes the study from the query string.
    expect(readAccessionLaunch(`${BASE}?StudyInstanceUIDs=2.25.1#accession=SIMACC1`)?.hasStudy).toBe(true);
    expect(readAccessionLaunch(`${BASE}?StudyInstanceUIDs=2.25.1#accession=SIMACC1`)?.cleanedHref).toBe(`${BASE}?StudyInstanceUIDs=2.25.1`);
  });

  it('maps answers to an open, a no-images message or not found', () => {
    expect(launchOutcome(found('available'))).toEqual({ kind: 'open', studyInstanceUid: '2.25.1000.1' });
    expect(launchOutcome(found('missing'))).toEqual({ kind: 'message', message: LAUNCH_MESSAGES.noImages });
    expect(launchOutcome({ kind: 'ok', rows: [] })).toEqual({ kind: 'message', message: LAUNCH_MESSAGES.notFound });
    expect(launchOutcome({ kind: 'disabled' })).toEqual({ kind: 'message', message: LAUNCH_MESSAGES.notFound });
    expect(studyHref(`${BASE}#x=1`, '2.25.9')).toBe(`${BASE}#x=1&StudyInstanceUIDs=2.25.9`);
  });

  it('clears the address before asking, then opens the study', async () => {
    const win = fakeWindow(`${BASE}#accession=SIMACC1`);
    const resolve = jest.fn(async () => {
      expect(win.location.href).toBe(BASE);
      return found('available');
    });
    const outcome = await runAccessionLaunch({ win: win as any, resolve, notify: jest.fn(), hasToken: async () => true, isSignInNeeded: () => false });
    expect(outcome.kind).toBe('open');
    expect(resolve).toHaveBeenCalledWith('SIMACC1');
    expect(win.location.replace).toHaveBeenCalledWith(`${BASE}#StudyInstanceUIDs=2.25.1000.1`);
  });

  it('signed out: sends nothing while waiting for sign-in, then gives up with a message that says nothing about the case', async () => {
    const win = fakeWindow(`${BASE}#accession=SIMACC1`);
    const notify = jest.fn();
    const resolve = jest.fn();
    const hasToken = jest.fn(async () => false);
    const outcome = await runAccessionLaunch({
      win: win as any,
      resolve,
      notify,
      hasToken,
      isSignInNeeded: () => true,
      retryDelayMs: 1,
      maxWaitMs: 40,
      sleep: async () => {},
    });
    expect(hasToken.mock.calls.length).toBeGreaterThan(1);
    expect(resolve).not.toHaveBeenCalled();
    expect(outcome).toEqual({ kind: 'message', message: LAUNCH_MESSAGES.notFound });
    expect(notify).toHaveBeenCalledWith(LAUNCH_MESSAGES.notFound);
    expect(win.location.replace).not.toHaveBeenCalled();
  });

  it('asks once a token appears, and gives up after a second 401', async () => {
    const win = fakeWindow(`${BASE}#accession=SIMACC1`);
    let checks = 0;
    const hasToken = jest.fn(async () => ++checks > 3);
    const resolve = jest.fn().mockRejectedValue(new Error('401'));
    const notify = jest.fn();
    const outcome = await runAccessionLaunch({
      win: win as any,
      resolve,
      notify,
      hasToken,
      isSignInNeeded: () => true,
      retryDelayMs: 1,
      maxWaitMs: 1000,
      sleep: async () => {},
    });
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(outcome).toEqual({ kind: 'message', message: LAUNCH_MESSAGES.notFound });
  });

  it('a token that arrives after sign-in opens the study', async () => {
    const win = fakeWindow(`${BASE}#accession=SIMACC1`);
    let checks = 0;
    const resolve = jest.fn(async () => found('available'));
    const outcome = await runAccessionLaunch({
      win: win as any,
      resolve,
      notify: jest.fn(),
      hasToken: async () => ++checks > 2,
      isSignInNeeded: () => true,
      retryDelayMs: 1,
      sleep: async () => {},
    });
    expect(outcome.kind).toBe('open');
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it('leaves an address with a Study Instance UID to the viewer', async () => {
    const win = fakeWindow(`${BASE}#accession=SIMACC1&StudyInstanceUIDs=2.25.1`);
    const resolve = jest.fn();
    expect((await runAccessionLaunch({ win: win as any, resolve, notify: jest.fn(), hasToken: async () => true, isSignInNeeded: () => false })).kind).toBe('study');
    expect(resolve).not.toHaveBeenCalled();
    expect(win.location.href).toBe(`${BASE}#StudyInstanceUIDs=2.25.1`);
  });
});

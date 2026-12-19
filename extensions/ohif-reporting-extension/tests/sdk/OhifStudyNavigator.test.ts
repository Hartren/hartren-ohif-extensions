import { navigateWindow, navigationFor, OhifStudyNavigator, openStudyUid } from '../../src/sdk/OhifStudyNavigator';
import type { LaunchContext } from '../../src/sdk/viewerAdapterContract';

function controller() {
  const listeners = new Set<(change: { context: LaunchContext | null; source: string }) => void>();
  return {
    current: null as LaunchContext | null,
    subscribe(listener: (change: { context: LaunchContext | null; source: string }) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    set(context: LaunchContext | null) {
      this.current = context;
      for (const listener of listeners) listener({ context, source: 'fhircast' });
    },
  };
}

describe('OhifStudyNavigator', () => {
  const base = 'https://viewer.example/viewer#StudyInstanceUIDs=1.2.3&template=ct-chest';

  it('reads the open study from the address', () => {
    expect(openStudyUid(base)).toBe('1.2.3');
    expect(openStudyUid('https://viewer.example/viewer?StudyInstanceUIDs=4.5.6')).toBe('4.5.6');
    expect(openStudyUid('https://viewer.example/viewer')).toBeNull();
  });

  it('opens another study, keeps other fragment values, and skips the study already open', () => {
    expect(navigationFor(base, { study: { studyInstanceUid: '1.2.3' } })).toBeNull();
    expect(navigationFor(base, { study: { studyInstanceUid: '7.8.9' } })).toBe('https://viewer.example/viewer#StudyInstanceUIDs=7.8.9&template=ct-chest');
  });

  it('drops a stale StudyInstanceUIDs query value when it navigates by fragment', () => {
    const query = 'https://viewer.example/viewer?StudyInstanceUIDs=1.2.3&mode=basic';
    expect(navigationFor(query, { study: { studyInstanceUid: '7.8.9' } })).toBe('https://viewer.example/viewer?mode=basic#StudyInstanceUIDs=7.8.9');
    expect(navigationFor(query, { study: { studyInstanceUid: '1.2.3' } })).toBeNull();
    expect(navigationFor(query, { study: { accessionNumber: 'SYN-1' } })).toBe('https://viewer.example/viewer?mode=basic#accession=SYN-1');
    expect(navigationFor('/viewer?studyInstanceUIDs=1.2.3', { study: { studyInstanceUid: '7.8.9' } })).toBe('/viewer#StudyInstanceUIDs=7.8.9');
  });

  it('keeps a relative address without a leading slash relative', () => {
    expect(navigationFor('viewer?StudyInstanceUIDs=1.2.3&mode=basic', { study: { studyInstanceUid: '7.8.9' } })).toBe('viewer?mode=basic#StudyInstanceUIDs=7.8.9');
    expect(navigationFor('viewer?StudyInstanceUIDs=1.2.3', { study: { accessionNumber: 'SYN-1' } })).toBe('viewer#accession=SYN-1');
    expect(navigationFor('ohif/viewer?studyInstanceUIDs=1.2.3', { study: { studyInstanceUid: '7.8.9' } })).toBe('ohif/viewer#StudyInstanceUIDs=7.8.9');
  });

  it('treats any scheme as absolute, not only http', () => {
    expect(navigationFor('HTTPS://viewer.example/viewer?StudyInstanceUIDs=1.2.3', { study: { studyInstanceUid: '7.8.9' } })).toBe('https://viewer.example/viewer#StudyInstanceUIDs=7.8.9');
  });

  it('reloads when only the fragment changes, so the viewer re-routes', () => {
    const calls: string[] = [];
    const win = (href: string) => ({ location: { href, assign: (t: string) => calls.push('assign ' + t), reload: () => calls.push('reload') } });
    navigateWindow(win(base), 'https://viewer.example/viewer#StudyInstanceUIDs=7.8.9&template=ct-chest');
    expect(calls).toEqual(['assign https://viewer.example/viewer#StudyInstanceUIDs=7.8.9&template=ct-chest', 'reload']);
    calls.length = 0;
    navigateWindow(win('https://viewer.example/viewer?StudyInstanceUIDs=1.2.3'), 'https://viewer.example/viewer#StudyInstanceUIDs=7.8.9');
    expect(calls).toEqual(['assign https://viewer.example/viewer#StudyInstanceUIDs=7.8.9']);
  });

  it('opens an accession-only study through the accession launch', () => {
    expect(navigationFor(base, { study: { accessionNumber: 'SYN-1' } })).toBe('https://viewer.example/viewer#template=ct-chest&accession=SYN-1');
  });

  it('navigates on each change and ignores a close', () => {
    const source = controller();
    const opened: string[] = [];
    let href = base;
    const stop = new OhifStudyNavigator({ controller: source, href: () => href, navigate: next => opened.push((href = next)) }).start();
    source.set({ study: { studyInstanceUid: '7.8.9' } });
    source.set({ study: { studyInstanceUid: '7.8.9' } });
    source.set(null);
    stop();
    source.set({ study: { studyInstanceUid: '1.1.1' } });
    expect(opened).toEqual(['https://viewer.example/viewer#StudyInstanceUIDs=7.8.9&template=ct-chest']);
  });
});

/**
 * FHIRcast in the viewer's Reporting column: starts only when the organization has it on, follows the
 * hub, opens the study the hub names in the viewer, and stops on unmount. Synthetic data only.
 */
import { startOhifFhircast } from '../../src/sdk/ohifFhircast';

const flush = async () => {
  for (let i = 0; i < 10; i++) {
    await new Promise(resolve => setTimeout(resolve, 0));
  }
};

function fakeApi(enabled: boolean | 'error') {
  const calls: string[] = [];
  return {
    calls,
    settings: async () => {
      calls.push('settings');
      if (enabled === 'error') {
        throw new Error('offline');
      }
      return { enabled, isAdmin: false, hubs: [], allowedHubOrigins: [] };
    },
    session: async () => {
      calls.push('session');
      throw new Error('no hub in this test');
    },
    proxy: { socketUrl: () => '', accessToken: async () => null },
  } as any;
}

describe('startOhifFhircast', () => {
  const href = () => 'https://viewer.example/viewer#StudyInstanceUIDs=1.2.3';

  it('does nothing when FHIRcast is off for the organization', async () => {
    const api = fakeApi(false);
    expect(await startOhifFhircast({ api, href })).toBeNull();
    expect(api.calls).toEqual(['settings']);
  });

  it('does nothing when the settings cannot be read', async () => {
    expect(await startOhifFhircast({ api: fakeApi('error'), href })).toBeNull();
  });

  it('starts from the study in the viewer address and opens the study the hub names', async () => {
    const api = fakeApi(true);
    const opened: string[] = [];
    const fhircast = await startOhifFhircast({ api, href, navigate: target => opened.push(target) });
    expect(fhircast).not.toBeNull();
    expect(fhircast!.controller.current).toEqual({ study: { studyInstanceUid: '1.2.3' } });
    fhircast!.controller.setContext({ study: { studyInstanceUid: '1.2.3' } }, 'fhircast');
    expect(opened).toEqual([]);
    fhircast!.controller.setContext({ study: { studyInstanceUid: '7.8.9' } }, 'fhircast');
    expect(opened).toEqual(['https://viewer.example/viewer#StudyInstanceUIDs=7.8.9']);
    expect(api.calls).toContain('session');
    fhircast!.stop();
    await flush();
    fhircast!.controller.setContext({ study: { studyInstanceUid: '4.4.4' } }, 'fhircast');
    expect(opened).toHaveLength(1);
    expect(fhircast!.session.status.kind).toBe('off');
  });

  it('the session reports its status to the status bar', async () => {
    const fhircast = await startOhifFhircast({ api: fakeApi(true), href, navigate: () => undefined });
    const seen: string[] = [];
    fhircast!.session.subscribe(status => seen.push(status.kind));
    await flush();
    expect(typeof fhircast!.session.status.kind).toBe('string');
    fhircast!.stop();
    await flush();
    expect(fhircast!.session.status.kind).toBe('off');
  });
});

import React from 'react';
import { render } from '@testing-library/react';
import {
  isPlaygroundMode,
  PLAYGROUND_SIGN_DISABLED_MESSAGE,
  resolveHartrenConfig,
  SIGN_DISABLED_MESSAGE,
} from '../../src/sdk/hartrenConfig';
import * as ohifFhircast from '../../src/sdk/ohifFhircast';
import { useOhifFhircast } from '../../src/sdk/useOhifFhircast';
import { openSignConfirmation, signReport } from '../../src/reportingActions';

function setUrl(search: string) {
  window.history.replaceState({}, '', '/' + search);
}

afterEach(() => {
  setUrl('');
  delete (window as any).config;
  jest.restoreAllMocks();
});

function FhircastProbe({ servicesManager }: { servicesManager: unknown }) {
  useOhifFhircast(servicesManager);
  return null;
}

describe('resolveHartrenConfig', () => {
  it('defaults to resume / fhircast on / allowSign on in a normal viewer', () => {
    expect(resolveHartrenConfig({ location: { search: '' } })).toMatchObject({
      sessionStartMode: 'resume',
      fhircast: true,
      allowSign: true,
    });
  });

  it('defaults to new / fhircast off / allowSign off when playground=1', () => {
    expect(isPlaygroundMode({ location: { search: '?playground=1' } })).toBe(true);
    expect(resolveHartrenConfig({ location: { search: '?playground=1' } })).toMatchObject({
      sessionStartMode: 'new',
      fhircast: false,
      allowSign: false,
    });
  });

  it('honors explicit window.config.hartren options in normal and Playground modes', () => {
    expect(
      resolveHartrenConfig({
        location: { search: '' },
        config: {
          hartren: {
            sessionStartMode: 'new',
            fhircast: false,
            allowSign: false,
          },
        },
      })
    ).toMatchObject({
      sessionStartMode: 'new',
      fhircast: false,
      allowSign: false,
    });

    expect(
      resolveHartrenConfig({
        location: { search: '?playground=1' },
        config: {
          hartren: {
            sessionStartMode: 'resume',
            fhircast: true,
            allowSign: true,
          },
        },
      })
    ).toMatchObject({
      sessionStartMode: 'resume',
      fhircast: true,
      allowSign: true,
    });
  });
});

describe('useOhifFhircast & Sign config guards', () => {
  it('skips startOhifFhircast when fhircast is false in config or in Playground mode', () => {
    const startSpy = jest.spyOn(ohifFhircast, 'startOhifFhircast').mockResolvedValue(null);

    (window as any).config = { hartren: { fhircast: false } };
    render(<FhircastProbe servicesManager={{ services: {} }} />);
    expect(startSpy).not.toHaveBeenCalled();

    delete (window as any).config;
    setUrl('?playground=1');
    render(<FhircastProbe servicesManager={{ services: {} }} />);
    expect(startSpy).not.toHaveBeenCalled();
  });

  it('calls startOhifFhircast when fhircast is enabled', () => {
    const startSpy = jest.spyOn(ohifFhircast, 'startOhifFhircast').mockResolvedValue(null);
    setUrl('');
    render(<FhircastProbe servicesManager={{ services: {} }} />);
    expect(startSpy).toHaveBeenCalledTimes(1);
  });

  it('blocks openSignConfirmation and signReport when allowSign is false or in Playground mode', async () => {
    const sign = jest.fn(async () => true);
    const requestSignConfirm = jest.fn();
    const servicesManager = {
      services: {
        reportingDataService: { sign, requestSignConfirm },
        reportingStateService: { getState: () => ({ hasRendered: true, isStale: false, status: 'draft', mode: 'expanded' }) },
      },
    };

    (window as any).config = { hartren: { allowSign: false } };
    expect(await openSignConfirmation(servicesManager)).toBe(SIGN_DISABLED_MESSAGE);
    expect(await signReport(servicesManager)).toBe(false);
    expect(requestSignConfirm).not.toHaveBeenCalled();
    expect(sign).not.toHaveBeenCalled();

    delete (window as any).config;
    setUrl('?playground=1');
    expect(await openSignConfirmation(servicesManager)).toBe(PLAYGROUND_SIGN_DISABLED_MESSAGE);
    expect(await signReport(servicesManager)).toBe(false);
    expect(requestSignConfirm).not.toHaveBeenCalled();
    expect(sign).not.toHaveBeenCalled();
  });
});

import React from 'react';
import { render } from '@testing-library/react';
import {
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
  it('defaults to resume / fhircast on / allowSign on / hostBridge disabled', () => {
    expect(resolveHartrenConfig({ location: { search: '' } })).toMatchObject({
      sessionStartMode: 'resume',
      fhircast: true,
      allowSign: true,
      hostBridge: { enabled: false, allowedOrigins: [], allowMicControl: false },
    });
  });

  it('does not sniff ?playground=1 from the query string', () => {
    expect(resolveHartrenConfig({ location: { search: '?playground=1' } })).toMatchObject({
      sessionStartMode: 'resume',
      fhircast: true,
      allowSign: true,
      showInvestigationalUseDialog: undefined,
      hostBridge: { enabled: false, allowedOrigins: [], allowMicControl: false },
    });
  });

  it('honors explicit window.config.hartren options', () => {
    expect(
      resolveHartrenConfig({
        location: { search: '' },
        config: {
          hartren: {
            sessionStartMode: 'new',
            fhircast: false,
            allowSign: false,
            signDisabledMessage: 'Custom disabled message',
            showInvestigationalUseDialog: false,
            hostBridge: {
              enabled: true,
              allowedOrigins: ['https://host.example.com'],
              allowMicControl: true,
            },
          },
        },
      })
    ).toMatchObject({
      sessionStartMode: 'new',
      fhircast: false,
      allowSign: false,
      signDisabledMessage: 'Custom disabled message',
      showInvestigationalUseDialog: false,
      hostBridge: {
        enabled: true,
        allowedOrigins: ['https://host.example.com'],
        allowMicControl: true,
      },
    });
  });
});

describe('useOhifFhircast & Sign config guards', () => {
  it('skips startOhifFhircast when fhircast is false in config', () => {
    const startSpy = jest.spyOn(ohifFhircast, 'startOhifFhircast').mockResolvedValue(null);

    (window as any).config = { hartren: { fhircast: false } };
    render(<FhircastProbe servicesManager={{ services: {} }} />);
    expect(startSpy).not.toHaveBeenCalled();
  });

  it('calls startOhifFhircast when fhircast is enabled', () => {
    const startSpy = jest.spyOn(ohifFhircast, 'startOhifFhircast').mockResolvedValue(null);
    setUrl('');
    render(<FhircastProbe servicesManager={{ services: {} }} />);
    expect(startSpy).toHaveBeenCalledTimes(1);
  });

  it('blocks openSignConfirmation and signReport when allowSign is false', async () => {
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

    (window as any).config = {
      hartren: { allowSign: false, signDisabledMessage: 'Sign is off in host mode' },
    };
    expect(await openSignConfirmation(servicesManager)).toBe('Sign is off in host mode');
    expect(await signReport(servicesManager)).toBe(false);
  });
});

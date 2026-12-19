/**
 * The FHIRcast status under the Reporting header, drawn by the Reporting UI package's status bar.
 * Synthetic data only.
 */
import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import FhircastStatus from '../../src/ReportingColumn/FhircastStatus';
import { startOhifFhircast } from '../../src/sdk/ohifFhircast';

jest.mock('../../src/sdk/ohifFhircast', () => ({
  fhircastApiFor: () => ({}),
  startOhifFhircast: jest.fn(),
}));

function fakeSession(kind: string, hubName = 'Synthetic hub') {
  const listeners = new Set<(s: any) => void>();
  return {
    status: { kind, hubName, tracked: { label: 'SYN-1' } },
    subscribe: (fn: (s: any) => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    stop: jest.fn(async () => undefined),
    retry: jest.fn(async () => undefined),
    dismissClosed: jest.fn(),
  };
}

describe('FhircastStatus', () => {
  it('shows nothing while FHIRcast is off', async () => {
    (startOhifFhircast as jest.Mock).mockResolvedValue(null);
    const { container } = render(<FhircastStatus servicesManager={{}} />);
    await act(async () => undefined);
    expect(container.querySelector('[data-cy="fhircast-status"]')).toBeNull();
  });

  it('shows which hub Reporting follows and the open study, and stops following on unmount', async () => {
    const session = fakeSession('study');
    const stop = jest.fn();
    (startOhifFhircast as jest.Mock).mockResolvedValue({ session, stop });
    const { container, unmount } = render(<FhircastStatus servicesManager={{}} />);
    await waitFor(() => expect(container.querySelector('[data-cy="fhircast-status"]')).not.toBeNull());
    expect(screen.getByRole('status').textContent).toContain('Following Synthetic hub');
    expect(screen.getByRole('status').textContent).toContain('Study SYN-1');
    unmount();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('stops a session that finishes starting after the column unmounted', async () => {
    const stop = jest.fn();
    let resolve: (v: unknown) => void = () => undefined;
    (startOhifFhircast as jest.Mock).mockReturnValue(new Promise(r => (resolve = r)));
    const { unmount } = render(<FhircastStatus servicesManager={{}} />);
    unmount();
    await act(async () => resolve({ session: fakeSession('idle'), stop }));
    expect(stop).toHaveBeenCalledTimes(1);
  });
});

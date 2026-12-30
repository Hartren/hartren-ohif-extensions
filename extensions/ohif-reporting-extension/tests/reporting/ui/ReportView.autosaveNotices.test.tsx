/**
 * The panel's notices about saves that failed: the open letter's (cleared by its next save), and the
 * letter of a report that was left (not cleared by the open letter's saves). Both Try again buttons
 * are the same retry as the header's.
 */
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import ReportView from '../../../src/reporting/ui/ReportView';
import { REPORTING_EVENTS as E } from '../../../src/reporting/service/events';

function fakeService() {
  const handlers = new Map<string, Set<(payload: unknown) => void>>();
  const letter = { locked: false, updatedAt: null, leftUnsaved: false, newerElsewhere: false };
  const service: any = {
    letter,
    subscribe: (event: string, handler: (payload: unknown) => void) => {
      if (!handlers.has(event)) {
        handlers.set(event, new Set());
      }
      handlers.get(event)!.add(handler);
      return { unsubscribe: () => handlers.get(event)!.delete(handler) };
    },
    emit: (event: string, payload?: unknown) => act(() => handlers.get(event)?.forEach(handler => handler(payload))),
    getInitState: () => 'loading',
    getTemplates: () => [],
    getInitFailure: () => null,
    getLetterState: () => ({ ...letter }),
    retryInitialize: jest.fn(),
    updateReport: jest.fn(),
    retrySave: jest.fn(async () => true),
    saveDraft: jest.fn(async () => true),
    keepMyLetter: jest.fn(async () => true),
    showNewerLetter: jest.fn(async () => true),
  };
  return service;
}

const failure = { title: 'Connection problem', messages: ['The server could not be reached.'] };

describe('ReportView: notices of saves that failed', () => {
  it('the open letter\'s failure: Try again is retrySave, and its next save clears the notice', () => {
    const service = fakeService();
    render(<ReportView service={service} />);
    service.emit(E.LETTER_FAILED, { action: 'autosave', failure });
    expect(screen.getByText(/Connection problem/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(service.retrySave).toHaveBeenCalledTimes(1);
    expect(service.saveDraft).not.toHaveBeenCalled();

    service.emit(E.LETTER_FAILED, { action: 'autosave', failure });
    service.emit(E.LETTER_CHANGED, { autosave: 'saved' });
    expect(screen.queryByText(/Connection problem/)).toBeNull();
  });

  it('a left letter still unsaved stays shown through the next study and its saves, until it is saved', () => {
    const service = fakeService();
    service.letter.leftUnsaved = true;
    render(<ReportView service={service} />);
    service.emit(E.SESSION_CHANGED);
    service.emit(E.LETTER_CHANGED, { autosave: 'saved' });
    const notice = screen.getByText(/previous report are not saved yet/).closest('[role="alert"]') as HTMLElement;
    expect(notice).toBeTruthy();
    fireEvent.click(notice.closest('.rpt-notice')!.querySelector('.rpt-notice-action') as HTMLButtonElement);
    expect(service.retrySave).toHaveBeenCalledTimes(1);

    service.letter.leftUnsaved = false;
    service.emit(E.LETTER_CHANGED, { autosave: 'saved' });
    expect(screen.queryByText(/previous report are not saved yet/)).toBeNull();
  });

  it('a left letter that could not be saved (signed meanwhile) is said once, and the new study does not clear it', () => {
    const service = fakeService();
    render(<ReportView service={service} />);
    service.emit(E.LETTER_FAILED, {
      action: 'autosave',
      left: true,
      failure: { title: 'Your last changes to the previous report were not saved', messages: ['That report has been signed.'] },
    });
    service.emit(E.SESSION_CHANGED);
    service.emit(E.LETTER_CHANGED, { autosave: 'saved' });
    expect(screen.getByText(/That report has been signed/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(/That report has been signed/)).toBeNull();
  });

  it('a newer letter on the server and changes here: asks, Keep mine or Show newer', () => {
    const service = fakeService();
    service.letter.newerElsewhere = true;
    render(<ReportView service={service} />);
    const notice = screen.getByText(/changed somewhere else/).closest('[role="alert"]') as HTMLElement;
    expect(notice.textContent).toMatch(/Your changes here are not saved/);
    fireEvent.click(screen.getByRole('button', { name: 'Keep mine' }));
    expect(service.keepMyLetter).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Show newer' }));
    expect(service.showNewerLetter).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Assistant|Assistant|Agent/)).toBeNull();
  });

  it('the newer letter was put on screen: says so, and it can be dismissed', () => {
    const service = fakeService();
    render(<ReportView service={service} />);
    service.emit(E.LETTER_FAILED, { action: 'autosave', failure });
    service.emit(E.LETTER_REPLACED, { signed: false, lost: false });
    expect(screen.getByText('This report was changed somewhere else, so the newer version is shown.')).toBeTruthy();
    expect(screen.queryByText(/Connection problem/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(/newer version is shown/)).toBeNull();

    service.emit(E.LETTER_REPLACED, { signed: true, lost: true });
    expect(screen.getByText(/signed somewhere else, so the signed version is shown\. Your changes here were not saved\./)).toBeTruthy();
    service.emit(E.SESSION_CHANGED);
    expect(screen.queryByText(/signed somewhere else/)).toBeNull();
  });
});

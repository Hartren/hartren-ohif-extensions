import fs from 'fs';
import path from 'path';
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { SaveStatus } from '../../src/ReportingColumn/ReportingColumn';
import { initialReportingState } from '../../src/services/ReportingStateService/reportingState';

const source = fs.readFileSync(path.join(__dirname, '../../src/ReportingColumn/ReportingColumn.tsx'), 'utf8');

describe('the Reporting panel has no Save button: the letter saves itself', () => {
  it('has no Save draft button and no manual save action', () => {
    expect(source).not.toMatch(/Save draft/);
    expect(source).not.toMatch(/rpt-save"/);
    expect(source).not.toMatch(/\bsaveDraft\(/);
  });

  const at = (overrides: Partial<typeof initialReportingState>) => ({ ...initialReportingState, ...overrides });

  it('says nothing before anything needs saving', () => {
    const { container } = render(<SaveStatus state={at({})} onRetry={() => undefined} />);
    expect(container.textContent).toBe('');
    expect(container.querySelector('.rpt-save-status')).toBeNull();
  });

  it('says Saving… while a change waits or is being sent, then Saved', () => {
    const { rerender } = render(<SaveStatus state={at({ autosave: 'pending' })} onRetry={() => undefined} />);
    expect(screen.getByText('Saving…')).toBeTruthy();
    rerender(<SaveStatus state={at({ autosave: 'saving' })} onRetry={() => undefined} />);
    expect(screen.getByText('Saving…')).toBeTruthy();
    rerender(<SaveStatus state={at({ autosave: 'saved', letterUpdatedAt: '2026-11-11T10:00:00Z' })} onRetry={() => undefined} />);
    expect(screen.getByText('Saved')).toBeTruthy();
  });

  it('a failed save is a red Try again that saves again', () => {
    const onRetry = jest.fn();
    render(<SaveStatus state={at({ autosave: 'failed', unsaved: true })} onRetry={onRetry} />);
    const button = screen.getByRole('button', { name: /Not saved/ });
    expect(button.getAttribute('data-state')).toBe('failed');
    fireEvent.click(button);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('does not announce Saving… and Saved on every pause; announces a failure, and the Saved that ends it', () => {
    const live = () => screen.getByRole('status');
    const { rerender } = render(<SaveStatus state={at({ autosave: 'pending' })} onRetry={() => undefined} />);
    expect(live().textContent).toBe('');
    expect(screen.getByText('Saving…').closest('[aria-live]')).toBeNull();
    rerender(<SaveStatus state={at({ autosave: 'saved' })} onRetry={() => undefined} />);
    expect(live().textContent).toBe('');
    rerender(<SaveStatus state={at({ autosave: 'failed', unsaved: true })} onRetry={() => undefined} />);
    expect(live().textContent).toBe('The report could not be saved.');
    rerender(<SaveStatus state={at({ autosave: 'saving', unsaved: true })} onRetry={() => undefined} />);
    rerender(<SaveStatus state={at({ autosave: 'saved' })} onRetry={() => undefined} />);
    expect(live().textContent).toBe('The report is saved.');
  });

  it('shows Saved after a template save and gives unsaved letter edits precedence', () => {
    const onRetry = jest.fn();
    const { rerender } = render(<SaveStatus state={at({ templateSave: 'saving' })} onRetry={onRetry} />);
    expect(screen.getByText('Saving…')).toBeTruthy();
    rerender(<SaveStatus state={at({ templateSave: 'saved' })} onRetry={onRetry} />);
    expect(screen.getByText('Saved')).toBeTruthy();
    rerender(<SaveStatus state={at({ templateSave: 'failed' })} onRetry={onRetry} />);
    fireEvent.click(screen.getByRole('button', { name: /Not saved/ }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    rerender(<SaveStatus state={at({ templateSave: 'saved', autosave: 'pending' })} onRetry={onRetry} />);
    expect(screen.getByText('Saving…')).toBeTruthy();
  });

  it('a signed letter shows no save state', () => {
    const { container } = render(<SaveStatus state={at({ status: 'signed', autosave: 'saved' })} onRetry={() => undefined} />);
    expect(container.textContent).toBe('');
    expect(container.querySelector('.rpt-save-status')).toBeNull();
  });
});

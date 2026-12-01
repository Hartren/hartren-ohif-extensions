import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import ErrorDialog from '../../../src/reporting/ui/ErrorDialog';

afterEach(() => cleanup());

describe('ErrorDialog', () => {
  it('shows the plain failure and Close only when Regenerate is not offered', () => {
    const onClose = jest.fn();
    render(
      <ErrorDialog
        failure={{ title: 'Generate failed', messages: ['Generate failed. Your report is still here, try again.'] }}
        onClose={onClose}
      />
    );
    expect(screen.getByRole('heading', { name: 'Generate failed' })).toBeTruthy();
    expect(screen.getByText('Generate failed. Your report is still here, try again.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Regenerate' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('offers Regenerate and keeps Close; Regenerate calls the handler', () => {
    const onClose = jest.fn();
    const onRegenerate = jest.fn();
    render(
      <ErrorDialog
        failure={{ title: 'Generate failed', messages: ['Generate failed. Your report is still here, try again.'] }}
        onClose={onClose}
        onRegenerate={onRegenerate}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }));
    expect(onRegenerate).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

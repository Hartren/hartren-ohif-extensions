import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { DownloadMenu } from '../../src/ReportingColumn/ReportingColumn';

// the viewer's Download menu matches the standalone report editor's: every item has its icon, and the
// copy item is called Copy (not "Copy report").
describe('Download menu', () => {
  it('lists PDF, HTML, Print, Copy, JSON, CSV and DICOM SR, each with an icon', () => {
    render(<DownloadMenu onPick={() => undefined} />);
    const items = screen.getAllByRole('menuitem');
    expect(items.map(item => item.textContent)).toEqual(['PDF', 'HTML', 'Print', 'Copy', 'JSON', 'CSV', 'DICOM SR']);
    for (const item of items) {
      const icon = item.querySelector('svg');
      expect(icon).not.toBeNull();
      expect(icon?.getAttribute('aria-hidden')).toBe('true');
    }
    expect(screen.queryByText('Copy report')).toBeNull();
  });

  it('Copy has the copy icon, not the download one', () => {
    render(<DownloadMenu onPick={() => undefined} />);
    const copy = screen.getByRole('menuitem', { name: 'Copy' });
    const pdf = screen.getByRole('menuitem', { name: 'PDF' });
    expect(copy.querySelector('svg')?.innerHTML).not.toBe(pdf.querySelector('svg')?.innerHTML);
    expect(copy.querySelector('svg rect')).not.toBeNull();
  });

  it('hands the picked kind to the caller', () => {
    const onPick = jest.fn();
    render(<DownloadMenu onPick={onPick} />);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Print' }));
    expect(onPick.mock.calls).toEqual([['copy'], ['print']]);
  });
});

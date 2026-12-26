/**
 * Prior lesion comparison table in Report data: renders matched deltas and unmatched lesions,
 * and selecting a row (click, Enter or Space) asks the host to jump to that lesion. Synthetic data only.
 */
import React from 'react';
import { fireEvent, render } from '@testing-library/react';
import LesionComparisonSection from '../../../src/reporting/ui/LesionComparisonSection';
import { parsePriorComparisonRows } from '../../../src/reporting/priorComparison';

const rows = parsePriorComparisonRows({
  rows: [
    {
      currentCandidateId: 'C-L1',
      label: 'L1',
      trackingId: 'L1',
      matchStatus: 'matched',
      matchLabel: 'Matched',
      measurements: [
        { name: 'Long axis', unit: 'mm', priorValue: 8, currentValue: 12, changeValue: 4, changePct: 50 },
        { name: 'SUVmax', unit: '', priorValue: 3.2, currentValue: 5.6, changeValue: 2.4, changePct: 75 },
      ],
    },
    {
      currentCandidateId: 'SYNTH-NEW',
      label: 'SYNTH-NEW',
      trackingId: 'SYNTH-NEW',
      matchStatus: 'unmatched',
      matchLabel: 'No prior match, confirm',
      measurements: [{ name: 'Long axis', unit: 'mm', currentValue: 6 }],
    },
  ],
});

describe('LesionComparisonSection', () => {
  it('renders matched deltas including SUVmax and the unmatched label', () => {
    const { getByTestId, container } = render(<LesionComparisonSection rows={rows} onJump={() => {}} />);
    expect(getByTestId('lesion-comparison-table')).toBeTruthy();
    expect(container.textContent).toContain('SUVmax');
    expect(container.textContent).toContain('+4 mm (+50%)');
    expect(container.textContent).toContain('No prior match, confirm');
  });

  it('asks the host to jump to the lesion on click, Enter and Space', () => {
    const onJump = jest.fn();
    const { getByTestId } = render(<LesionComparisonSection rows={rows} onJump={onJump} />);
    fireEvent.click(getByTestId('lesion-comparison-row-C-L1'));
    fireEvent.keyDown(getByTestId('lesion-comparison-row-SYNTH-NEW'), { key: 'Enter' });
    fireEvent.keyDown(getByTestId('lesion-comparison-row-C-L1'), { key: ' ' });
    expect(onJump.mock.calls.map(call => call[0].currentCandidateId)).toEqual(['C-L1', 'SYNTH-NEW', 'C-L1']);
  });

  it('renders nothing when there are no rows', () => {
    const { container } = render(<LesionComparisonSection rows={[]} onJump={() => {}} />);
    expect(container.firstChild).toBeNull();
  });
});

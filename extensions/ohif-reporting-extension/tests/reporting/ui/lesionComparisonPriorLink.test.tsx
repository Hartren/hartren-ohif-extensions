/**
 * Suggested prior matches and manual Link to prior in the Report data comparison table. Synthetic data only.
 */
import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react';
import LesionComparisonSection from '../../../src/reporting/ui/LesionComparisonSection';
import { parsePriorComparisonRows, priorComparisonCandidateFromItem } from '../../../src/reporting/priorComparison';

const unmatched = {
  rows: [
    {
      currentCandidateId: 'C-L1',
      label: 'L1',
      trackingId: 'L1',
      matchStatus: 'unmatched',
      matchLabel: 'No prior match, confirm',
      measurements: [{ name: 'Long axis', unit: 'mm', currentValue: 1.9 }],
      suggestedPriorMatches: [
        {
          priorCandidateId: 'P1:L2',
          label: 'L2',
          location: 'Lung upper lobe',
          rank: 1,
          score: 0.8,
          confidence: 'high',
          reasons: ['same anatomical site'],
          contested: false,
          ambiguous: false,
        },
      ],
      availablePriorLinks: [
        { priorCandidateId: 'P1:L2', label: 'L2', location: 'Lung upper lobe' },
        { priorCandidateId: 'P1:L3', label: 'L3', location: 'Lung lower lobe' },
      ],
    },
  ],
};

const linked = {
  rows: [
    {
      currentCandidateId: 'C-L1',
      priorCandidateId: 'P1:L2',
      label: 'L1',
      trackingId: 'L1',
      matchStatus: 'matched',
      matchedBy: 'manualLink',
      matchLabel: 'Linked to prior',
      measurements: [{ name: 'Long axis', unit: 'mm', priorValue: 8, currentValue: 1.9, changeValue: -6.1 }],
    },
  ],
};

describe('LesionComparisonSection prior links', () => {
  it('parses suggestions and link options on unmatched rows only', () => {
    const [row] = parsePriorComparisonRows(unmatched);
    expect(row.suggestedPriorMatches).toHaveLength(1);
    expect(row.availablePriorLinks).toHaveLength(2);
    const [matchedRow] = parsePriorComparisonRows({ rows: [{ ...unmatched.rows[0], matchStatus: 'matched' }] });
    expect(matchedRow.suggestedPriorMatches).toBeUndefined();
    expect(matchedRow.availablePriorLinks).toBeUndefined();
  });

  it('shows suggested matches on an unmatched row without changing Prior or Change', () => {
    const rows = parsePriorComparisonRows(unmatched);
    const { getByTestId } = render(
      <LesionComparisonSection rows={rows} onJump={() => {}} reportId="r1" onPriorLink={async () => ({})} />
    );
    const row = getByTestId('lesion-comparison-row-C-L1');
    expect(row.getAttribute('data-match-status')).toBe('unmatched');
    expect(row.querySelectorAll('td')[1].textContent).toBe('\u2014');
    expect(row.querySelectorAll('td')[3].textContent).toBe('\u2014');
    const suggestion = getByTestId('lesion-suggestion-C-L1-P1:L2');
    expect(suggestion.textContent).toContain('Lung upper lobe');
    expect(suggestion.textContent).toContain('high confidence');
    expect(suggestion.textContent).toContain('same anatomical site');
    expect(getByTestId('lesion-manual-link-select-C-L1')).toBeTruthy();
  });

  it('shows suggestions read-only when linking is unavailable or the report is locked', () => {
    const rows = parsePriorComparisonRows(unmatched);
    const plain = render(<LesionComparisonSection rows={rows} onJump={() => {}} />);
    expect(plain.getByTestId('lesion-suggestion-C-L1-P1:L2')).toBeTruthy();
    expect(plain.queryByTestId('lesion-link-suggestion-C-L1-P1:L2')).toBeNull();
    const lockedView = render(
      <LesionComparisonSection rows={rows} onJump={() => {}} reportId="r1" onPriorLink={async () => ({})} locked />
    );
    expect(lockedView.queryByTestId('lesion-link-suggestion-C-L1-P1:L2')).toBeNull();
  });

  it('Link to prior sends the linked decision, reports the response, and does not jump', async () => {
    const rows = parsePriorComparisonRows(unmatched);
    const calls: unknown[] = [];
    const saved: unknown[] = [];
    const jumps: unknown[] = [];
    const { getByTestId } = render(
      <LesionComparisonSection
        rows={rows}
        onJump={row => jumps.push(row)}
        reportId="r1"
        onPriorLink={async request => {
          calls.push(request);
          return linked;
        }}
        onPriorLinkSaved={response => saved.push(response)}
      />
    );
    fireEvent.click(getByTestId('lesion-link-suggestion-C-L1-P1:L2'));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(calls).toEqual([{ reportId: 'r1', currentItemId: 'C-L1', decision: 'linked', priorCandidateId: 'P1:L2' }]);
    expect(saved[0]).toBe(linked);
    expect(jumps).toHaveLength(0);
  });

  it('Not a match and the manual picker send the right decisions', async () => {
    const rows = parsePriorComparisonRows(unmatched);
    const calls: unknown[] = [];
    const { getByTestId } = render(
      <LesionComparisonSection
        rows={rows}
        onJump={() => {}}
        reportId="r1"
        onPriorLink={async request => {
          calls.push(request);
          return unmatched;
        }}
      />
    );
    fireEvent.click(getByTestId('lesion-reject-suggestion-C-L1-P1:L2'));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect((getByTestId('lesion-manual-link-C-L1') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(getByTestId('lesion-manual-link-select-C-L1'), { target: { value: 'P1:L3' } });
    fireEvent.click(getByTestId('lesion-manual-link-C-L1'));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls).toEqual([
      { reportId: 'r1', currentItemId: 'C-L1', decision: 'notAMatch', priorCandidateId: 'P1:L2' },
      { reportId: 'r1', currentItemId: 'C-L1', decision: 'linked', priorCandidateId: 'P1:L3' },
    ]);
  });

  it('shows the server message when the link is refused (409 signed report)', async () => {
    const rows = parsePriorComparisonRows(unmatched);
    const { getByTestId } = render(
      <LesionComparisonSection
        rows={rows}
        onJump={() => {}}
        reportId="r1"
        onPriorLink={async () => {
          throw Object.assign(new Error('This report is signed and can no longer be changed.'), { status: 409 });
        }}
      />
    );
    fireEvent.click(getByTestId('lesion-link-suggestion-C-L1-P1:L2'));
    const error = await waitFor(() => getByTestId('lesion-link-error-C-L1'));
    expect(error.textContent).toContain('signed');
    expect(getByTestId('lesion-comparison-row-C-L1').getAttribute('data-match-status')).toBe('unmatched');
  });

  it('shows a saving state while the decision is pending', async () => {
    const rows = parsePriorComparisonRows(unmatched);
    let resolve: (v: unknown) => void = () => {};
    const { getByTestId, queryByTestId } = render(
      <LesionComparisonSection
        rows={rows}
        onJump={() => {}}
        reportId="r1"
        onPriorLink={() => new Promise(done => (resolve = done))}
      />
    );
    fireEvent.click(getByTestId('lesion-link-suggestion-C-L1-P1:L2'));
    await waitFor(() => getByTestId('lesion-link-pending-C-L1'));
    resolve(linked);
    await waitFor(() => expect(queryByTestId('lesion-link-pending-C-L1')).toBeNull());
  });

  it('a row matched by a confirmed link offers Unlink', async () => {
    const rows = parsePriorComparisonRows(linked);
    const calls: unknown[] = [];
    const { getByTestId } = render(
      <LesionComparisonSection
        rows={rows}
        onJump={() => {}}
        reportId="r1"
        onPriorLink={async request => {
          calls.push(request);
          return unmatched;
        }}
      />
    );
    expect(getByTestId('lesion-match-status').textContent).toContain('Linked to prior');
    fireEvent.click(getByTestId('lesion-unlink-C-L1'));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls).toEqual([{ reportId: 'r1', currentItemId: 'C-L1', decision: 'unlink' }]);
  });

  it('builds candidates from items and forwards the structured finding site code', () => {
    const item = {
      itemID: 'C-L1',
      itemType: 'Measurement',
      itemText: JSON.stringify({
        name: 'Diameter',
        value: '1.9',
        unit: 'mm',
        trackingId: 'L1',
        findingSite: 'Upper lobe of lung',
        findingSiteCode: { scheme: 'SCT', code: '45653009', meaning: 'Upper lobe of lung' },
      }),
    };
    const candidate = priorComparisonCandidateFromItem(item);
    expect(candidate?.findingSiteCode).toEqual({ scheme: 'SCT', code: '45653009', meaning: 'Upper lobe of lung' });
    expect(candidate?.findingSite).toBe('Upper lobe of lung');
    expect(candidate?.tracking?.trackingId).toBe('L1');
    expect(priorComparisonCandidateFromItem({ itemID: 'X', itemText: 'plain text' })?.findingSiteCode).toBeUndefined();
  });
});

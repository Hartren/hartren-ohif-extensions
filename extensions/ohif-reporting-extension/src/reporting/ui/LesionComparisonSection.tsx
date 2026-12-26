import React from 'react';
import { changeCell, currentCell, lesionLabel, priorCell, type PriorComparisonRow } from '../priorComparison';

/** Prior lesion comparison table. Selecting a row asks the host to show that lesion in the viewer. */
export default function LesionComparisonSection({
  rows,
  onJump,
}: {
  rows: PriorComparisonRow[];
  onJump: (row: PriorComparisonRow) => void;
}) {
  if (rows.length === 0) return null;
  return (
    <section className="rr-group lesion-comparison" data-testid="lesion-comparison" aria-label="Prior lesion comparison">
      <h3 className="rr-group-title">
        Prior lesion comparison <span className="rr-group-hint">Matched by tracking ID</span>
      </h3>
      <table className="lesion-comparison-table" data-testid="lesion-comparison-table">
        <thead>
          <tr>
            <th scope="col">Lesion</th>
            <th scope="col">Prior</th>
            <th scope="col">Current</th>
            <th scope="col">Change</th>
            <th scope="col">Match status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => {
            const key = row.currentCandidateId || lesionLabel(row) || String(index);
            return (
              <tr
                key={key}
                data-testid={'lesion-comparison-row-' + key}
                data-match-status={row.matchStatus}
                tabIndex={0}
                role="button"
                aria-label={'Show ' + lesionLabel(row) + ' in the viewer'}
                onClick={() => onJump(row)}
                onKeyDown={event => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    onJump(row);
                  }
                }}
              >
                <td>{lesionLabel(row)}</td>
                <td>{priorCell(row)}</td>
                <td>{currentCell(row)}</td>
                <td>{changeCell(row)}</td>
                <td data-testid="lesion-match-status">{row.matchStatus === 'matched' ? 'Matched' : row.matchLabel}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

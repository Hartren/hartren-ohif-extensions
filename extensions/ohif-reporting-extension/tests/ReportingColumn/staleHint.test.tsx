import fs from 'fs';
import path from 'path';
import React from 'react';
import { render, screen } from '@testing-library/react';
import { PreviewStaleHint, PREVIEW_STALE_HINT } from '../../src/ReportingColumn/ReportingColumn';

describe('PreviewStaleHint', () => {
  it('says new dictation is not yet in the report, as a non-blocking status', () => {
    render(<PreviewStaleHint show={true} />);
    const hint = screen.getByRole('status');
    expect(hint.textContent).toBe(PREVIEW_STALE_HINT);
    expect(hint.getAttribute('data-cy')).toBe('preview-stale-hint');
  });

  it('is hidden when the letter is current', () => {
    const { container } = render(<PreviewStaleHint show={false} />);
    expect(container.textContent).toBe('');
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('ReportingColumn uses the stale hint', () => {
  const source = fs.readFileSync(path.join(__dirname, '../../src/ReportingColumn/ReportingColumn.tsx'), 'utf8');

  it('shows the hint when captured data is newer than the letter, and hides it while generating or signed', () => {
    expect(source).toMatch(/const stale = !!state\.isStale && !state\.updating && !signed;/);
    expect(source).toMatch(/<PreviewStaleHint show=\{stale\}/);
  });
});

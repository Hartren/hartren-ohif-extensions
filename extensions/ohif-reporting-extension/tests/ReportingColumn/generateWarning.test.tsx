import fs from 'fs';
import path from 'path';
import React from 'react';
import { render, screen } from '@testing-library/react';
import { GenerateButton, GENERATE_OVERWRITE_TIP } from '../../src/ReportingColumn/ReportingColumn';
import { initialReportingState, resetReport, setLetter } from '../../src/services/ReportingStateService/reportingState';

const letter = { status: 'Draft' as const, updatedAt: null, hasLetter: true, edited: true, saving: false };

describe('GenerateButton: the manual-edit warning', () => {
  it('has no warning mark or tooltip while the preview has no manual edits', () => {
    render(<GenerateButton label="Update" emphasis={false} warn={false} disabled={false} onClick={() => undefined} />);
    const button = screen.getByRole('button', { name: 'Update' });
    expect(button.getAttribute('aria-describedby')).toBeNull();
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(document.querySelector('[data-cy="generate-warn"]')).toBeNull();
  });

  it('shows a warning mark and a tooltip tied to the button, without changing its name', () => {
    render(<GenerateButton label="Update" emphasis={false} warn={true} disabled={false} onClick={() => undefined} />);
    const button = screen.getByRole('button', { name: 'Update' });
    const tip = screen.getByRole('tooltip', { hidden: true });
    expect(tip.textContent).toBe(GENERATE_OVERWRITE_TIP);
    expect(button.getAttribute('aria-describedby')).toBe(tip.id);
    expect(button.querySelector('[data-cy="generate-warn"]')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('inherits the dark ink colour on an emphasized gold button instead of drawing gold on gold', () => {
    const css = fs.readFileSync(path.join(__dirname, '../../src/ReportingColumn/ReportingColumn.css'), 'utf8');
    expect(css).toMatch(/\.rpt-footer \.rpt-generate\[data-emphasis='true'\] \.rpt-generate-warn\s*\{[^}]*color:\s*inherit/);
  });
});

describe('the panel state carries the manual-edit mark', () => {
  it('follows the data service, and a new report clears it', () => {
    let state = setLetter(initialReportingState, { ...letter, previewEdited: true });
    expect(state.previewEdited).toBe(true);
    state = setLetter(state, { ...letter, previewEdited: false });
    expect(state.previewEdited).toBe(false);
    state = setLetter(state, { ...letter, previewEdited: true });
    expect(resetReport(state).previewEdited).toBe(false);
  });

  it('is off for older callers that do not send it', () => {
    expect(setLetter(initialReportingState, letter).previewEdited).toBe(false);
  });
});

describe('ReportingColumn wires the warning', () => {
  const source = fs.readFileSync(path.join(__dirname, '../../src/ReportingColumn/ReportingColumn.tsx'), 'utf8');

  it('shows it while the preview has manual edits, not while generating or once signed', () => {
    expect(source).toMatch(/const generateWarn = state\.previewEdited && !signed && !state\.updating;/);
    expect(source).toMatch(/warn=\{generateWarn\}/);
  });
});

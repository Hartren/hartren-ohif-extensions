import fs from 'fs';
import path from 'path';
import React from 'react';
import { render, screen } from '@testing-library/react';
import ConfirmDialog from '../../src/reporting/ui/ConfirmDialog';
import { ReportApiClient } from '../../src/reporting/api/ReportApiClient';

describe('S7 dev bug fixes (#428, #479, #482, #483)', () => {
  it('#479: FhircastStatus.css sets explicit readable text and button colors for info and warning states', () => {
    const css = fs.readFileSync(path.join(__dirname, '../../src/ReportingColumn/FhircastStatus.css'), 'utf8');
    expect(css).toMatch(/\.rr-fhircast\s*\{[^}]*color:/);
    expect(css).toMatch(/\.rr-fhircast--warning\s*\{[^}]*color:/);
    expect(css).toMatch(/\.rr-fhircast button\s*\{[^}]*color:/);
  });

  it('#482: ConfirmDialog portals to document.body and .rr-dialog-overlay uses fixed z-index > 9999 (above Assistant bar)', () => {
    const css = fs.readFileSync(path.join(__dirname, '../../src/reporting/ui/reporting.css'), 'utf8');
    const match = /\.rr-dialog-overlay\s*\{([^}]*)\}/.exec(css);
    expect(match).not.toBeNull();
    expect(match![1]).toMatch(/position:\s*fixed/);
    const zMatch = /z-index:\s*(\d+)/.exec(match![1]);
    expect(zMatch).not.toBeNull();
    expect(Number(zMatch![1])).toBeGreaterThan(9999);

    // Portaled to document.body, outside .rpt-column: the overlay defines the column's theme tokens itself,
    // so button borders (--rpt-line-strong) and colours stay the same.
    expect(match![1]).toMatch(/--rpt-line-strong:\s*rgba\(236, 232, 224, 0\.2\)/);
    expect(match![1]).toMatch(/--rpt-gold:\s*#c4a574/);

    const { container } = render(
      <ConfirmDialog
        title="Delete this finding?"
        body="Are you sure?"
        confirmLabel="Delete"
        cancelLabel="Keep"
        tone="danger"
        onConfirm={() => {}}
        onCancel={() => {}}
      />
    );
    expect(container.querySelector('.rr-dialog-overlay')).toBeNull();
    expect(document.body.querySelector('.rr-dialog-overlay')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Keep' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeTruthy();
  });

  it('#428: ReportingColumn overwrite warning checkbox is unticked by default', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../src/ReportingColumn/ReportingColumn.tsx'), 'utf8');
    expect(src).toContain('const dontShowAgainRef = useRef(false);');
    expect(src).not.toContain('dontShowAgainRef.current = true');
    expect(src).toContain('defaultChecked={false}');
  });

  it('#483: ReportApiClient.saveLetter forwards handEdited when provided and preserves handEdited on response', async () => {
    const sent: unknown[] = [];
    const client = new ReportApiClient({
      baseUrl: () => 'https://api.example/api',
      getAccessToken: async () => 'tok',
      fetchImpl: async (_url, init) => {
        sent.push(JSON.parse(String(init?.body ?? '{}')));
        const payload = { reportID: 'r-1', letterHtml: '<p>Edited</p>', letterStatus: 'Draft', handEdited: true, items: [] };
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          text: async () => JSON.stringify(payload),
          json: async () => payload,
        } as unknown as Response;
      },
    });
    const saved = await client.saveLetter('s-1', 'r-1', 'SaveDraft', { letterHtml: '<p>Edited</p>', handEdited: true });
    expect(saved.handEdited).toBe(true);
    expect(sent[0]).toMatchObject({ structuredReportId: 'r-1', handEdited: true });
  });
});

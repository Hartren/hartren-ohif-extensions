import {
  resolvePlaceholders,
  restoreReportMergeMarkers,
  stripUnresolvedMergeTokensFromHtml,
  unwrapUnresolvedMergeChips,
} from '../../../src/reporting/template/placeholders';

const serverContext = {
  user: { credentials: 'MD', name: 'Dr Example' },
  tenant: { 'clinic-name': 'Example Clinic' },
};

const chip = (attr: string) =>
  `<p>A <span class="hr-unresolved-merge-token" data-merge-token="${attr}" style="x">chip</span> B</p>`;

describe('merge fields regressions', () => {
  it('treats prototype-property tokens as unresolved and never throws', () => {
    const tokens = [
      'user.constructor', 'user.__proto__', 'user.toString', 'user.hasOwnProperty',
      'tenant.__proto__', 'tenant.constructor',
      'U:constructor', 'U:__proto__', 'U:toString', 'T:constructor', 'T:__proto__',
      'D:constructor', 'D:__proto__', 'D:toString', 'D:valueOf',
    ];
    for (const token of tokens) {
      const html = `<p>[{{${token}}}]</p>`;
      expect(() => resolvePlaceholders(html, { serverContext, mode: 'draft' })).not.toThrow();
      expect(resolvePlaceholders(html, { serverContext, mode: 'final' })).toBe('<p>[]</p>');
    }
    expect(
      resolvePlaceholders('<p>{{user.constructor}} {{D:constructor}} {{user.credentials}}</p>', { serverContext, mode: 'final' })
    ).toBe('<p>  MD</p>');
  });

  it('never turns markup stored in data-merge-token into live HTML', () => {
    for (const attr of [
      '&lt;img src=x onerror=alert(1)&gt;',
      '&#60;img src=x onerror=alert(1)&#62;',
      '&#x3c;script&#x3e;alert(1)&#x3c;/script&#x3e;',
    ]) {
      expect(unwrapUnresolvedMergeChips(chip(attr))).not.toMatch(/<img|<script/i);
      for (const mode of ['draft', 'final'] as const) {
        expect(resolvePlaceholders(chip(attr), { serverContext, mode })).not.toMatch(/<img|<script/i);
      }
      expect(stripUnresolvedMergeTokensFromHtml(chip(attr))).not.toMatch(/<img|<script/i);
    }
    expect(unwrapUnresolvedMergeChips(chip('{{patient.id}}'))).toBe('<p>A {{patient.id}} B</p>');
  });

  it('keeps report.* in markers at Prelim so Sign updates status and signed time', () => {
    const letter = '<p>Status: {{report.status}} at {{report.signedAt}}.</p>';
    const prelim = resolvePlaceholders(letter, {
      serverContext,
      mode: 'final',
      keepReportTokens: true,
      report: { status: 'Preliminary', signedAt: '2026-12-20 09:00' },
    });
    expect(prelim).toContain('data-report-merge-token="{{report.status}}">Preliminary<');
    expect(prelim).toContain('data-report-merge-token="{{report.signedAt}}">2026-12-20 09:00<');

    const signed = resolvePlaceholders(prelim, {
      serverContext,
      mode: 'final',
      report: { status: 'Signed', signedAt: '2026-12-20 10:30' },
    });
    expect(signed).toBe('<p>Status: Signed at 2026-12-20 10:30.</p>');
  });

  it('restores only report tokens from markers, escaped', () => {
    expect(
      restoreReportMergeMarkers('<p><span class="hr-report-merge-token" data-report-merge-token="{{report.status}}">Preliminary</span></p>')
    ).toBe('<p>{{report.status}}</p>');
    expect(
      restoreReportMergeMarkers('<p><span data-report-merge-token="&lt;img src=x onerror=alert(1)&gt;">kept</span></p>')
    ).not.toMatch(/<img/);
  });

  it('resolves tokens inside attributes, and removes unresolved ones in final mode', () => {
    const html = '<p><abbr title="{{user.credentials}}">x</abbr> <abbr title="{{patient.id}}">y</abbr></p>';
    expect(resolvePlaceholders(html, { serverContext, mode: 'final' })).toBe('<p><abbr title="MD">x</abbr> <abbr title="">y</abbr></p>');
    const evil = { user: { credentials: '"><img src=x onerror=alert(1)>' } };
    expect(resolvePlaceholders(html, { serverContext: evil, mode: 'final' })).not.toMatch(/<img/);
  });
});

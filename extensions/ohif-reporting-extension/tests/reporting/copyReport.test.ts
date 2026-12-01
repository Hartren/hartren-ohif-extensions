// Copy report: the rich copy cannot carry anything that runs when pasted. copyReport.ts is
// byte-identical to the standalone report editor's copy.
import { reportClipboardHtml, reportPlainText } from '../../src/reporting/copyReport';

const body = (html: string): HTMLElement => new DOMParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, 'text/html').body;

describe('copyReport: the rich copy is inert', () => {
  const unsafe = () =>
    body(
      '<section onclick="alert(1)"><h3 onmouseover="alert(2)">Findings</h3>' +
        '<p>See <a href="javascript:alert(3)">this</a>, <a href=" JaVa\tScript:alert(4)">that</a> and <a href="https://example.org/ref">the reference</a>.</p>' +
        '<p style="background:url(javascript:alert(5))" onfocus="alert(6)">Liver normal.</p>' +
        '<a href="data:text/html,<script>alert(7)</script>">data</a></section>'
    );

  it('drops on* handlers and javascript:, vbscript: and data: URLs, and keeps safe links and the text', () => {
    const root = unsafe();
    const html = reportClipboardHtml(root);
    expect(html).not.toMatch(/\son[a-z]+=/i);
    expect(html).not.toMatch(/javascript:|data:text|alert\(/i);
    expect(html).toMatch(/<a href="https:\/\/example\.org\/ref">the reference<\/a>/);
    expect(html).toMatch(/<a>this<\/a>/);
    expect(html).toMatch(/Liver normal\./);
    expect(root.innerHTML).toMatch(/onclick=/);
  });

  it('the plain text is unchanged by it', () => {
    expect(reportPlainText(unsafe())).toBe('Findings\nSee this, that and the reference.\nLiver normal.\ndata');
  });
});

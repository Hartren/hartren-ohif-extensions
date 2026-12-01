import { escapeHtml, sanitizeHtml } from '../../../src/reporting/editor/sanitizeHtml';

describe('sanitizeHtml', () => {
  it('removes scripts, event handlers and javascript: links (A32)', () => {
    const dirty =
      '<p onclick="steal()">Text</p><script>alert(1)</script><a href="javascript:alert(1)">x</a>' +
      '<img src="x" onerror="alert(1)"><iframe src="https://evil"></iframe><style>p{}</style>';
    const clean = sanitizeHtml(dirty, 'document');
    expect(clean).not.toMatch(/script|onclick|onerror|javascript:|iframe|<style/i);
    expect(clean).toContain('Text');
  });

  it('removes obfuscated javascript: schemes', () => {
    expect(sanitizeHtml('<a href="JaVaScRiPt:alert(1)">x</a>')).not.toMatch(/javascript/i);
    expect(sanitizeHtml('<a href="java&#x09;script:alert(1)">x</a>')).not.toMatch(/script:/i);
    expect(sanitizeHtml('<a href="data:text/html;base64,AAAA">x</a>')).not.toMatch(/data:/i);
  });

  it('keeps safe links and adds rel for new windows', () => {
    const clean = sanitizeHtml('<a href="https://example.org/a" target="_blank">x</a>');
    expect(clean).toContain('href="https://example.org/a"');
    expect(clean).toContain('rel="noopener noreferrer"');
  });

  it('keeps image data URLs but not svg data URLs', () => {
    expect(sanitizeHtml('<img src="data:image/png;base64,AAAA">')).toContain('data:image/png;base64,AAAA');
    expect(sanitizeHtml('<img src="data:image/svg+xml;base64,AAAA">')).not.toContain('svg+xml');
  });

  it('drops comments and unsafe styles but keeps harmless ones', () => {
    expect(sanitizeHtml('<!-- hi --><p>a</p>')).toBe('<p>a</p>');
    expect(sanitizeHtml('<p style="background:url(javascript:alert(1))">a</p>')).not.toContain('style=');
    expect(sanitizeHtml('<p style="color: red">a</p>')).toContain('style="color: red"');
  });

  describe('document mode', () => {
    it('keeps template structure and form controls with their state', () => {
      const html =
        '<section id="Findings" data-section-name="Findings"><input type="text" id="reader" value="Dr X" data-field-name="s0f0">' +
        '<select id="s"><option value="a" selected>A</option></select><textarea id="t">hi</textarea>' +
        '<input type="checkbox" value="v" checked></section>';
      const clean = sanitizeHtml(html, 'document');
      expect(clean).toContain('data-section-name="Findings"');
      expect(clean).toContain('value="Dr X"');
      expect(clean).toContain('data-field-name="s0f0"');
      expect(clean).toContain('<option value="a" selected="">A</option>');
      expect(clean).toContain('<textarea id="t">hi</textarea>');
      expect(clean).toContain('checked');
    });

    it('removes forms and buttons', () => {
      expect(sanitizeHtml('<form action="/x"><button>go</button></form><p>a</p>')).toBe('<p>a</p>');
    });
  });

  describe('generated mode (model output)', () => {
    it('has no form controls, ids, classes or data hooks', () => {
      const clean = sanitizeHtml(
        '<div id="Other" class="skeleton" data-field-type="GENERATIVE"><input value="x"><p id="root">Hi</p></div>',
        'generated'
      );
      expect(clean).not.toMatch(/<input/);
      expect(clean).not.toMatch(/\sid=|class=|data-/);
      expect(clean).toContain('Hi');
    });

    it('keeps lists, bold and images', () => {
      const clean = sanitizeHtml('<ul><li><b>A</b></li></ul><img src="https://x/y.png">', 'generated');
      expect(clean).toContain('<ul><li><b>A</b></li></ul>');
      expect(clean).toContain('<img src="https://x/y.png">');
    });
  });

  describe('paste mode', () => {
    it('keeps only formatting tags and drops styles, classes and ids', () => {
      const clean = sanitizeHtml(
        '<div class="WordSection1" style="mso-x:1"><p id="a"><b>Bold</b> <span style="color:red">red</span></p><table><tr><td>cell</td></tr></table></div>',
        'paste'
      );
      expect(clean).not.toMatch(/class=|style=|id=|<table|<td/);
      expect(clean).toContain('<b>Bold</b>');
      expect(clean).toContain('cell');
    });
  });

  it('returns an empty string for empty input', () => {
    expect(sanitizeHtml('')).toBe('');
    expect(sanitizeHtml(null)).toBe('');
    expect(sanitizeHtml(undefined)).toBe('');
  });
});

describe('escapeHtml', () => {
  it('escapes markup characters and quotes', () => {
    expect(escapeHtml(`<a href="x">&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
    expect(escapeHtml(null)).toBe('');
  });
});

import fs from 'fs';
import path from 'path';

const css = fs.readFileSync(path.join(__dirname, '../../src/ReportingColumn/ReportingColumn.css'), 'utf8');

/**
 * The declarations of the first rule whose selector list starts at `selectorStart`, as name -> value.
 * A deliberately small parser: it reads up to the first '}' after the selector, so it suits flat rules
 * only (no nested blocks, no '}' inside strings or comments in the rule). Enough for the rules checked here.
 */
function declarations(source: string, selectorStart: string): Record<string, string> {
  const at = source.indexOf(selectorStart);
  expect(at).toBeGreaterThan(-1);
  const body = source.slice(source.indexOf('{', at) + 1, source.indexOf('}', at));
  return Object.fromEntries(
    body
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split(';')
      .map(line => line.trim())
      .filter(Boolean)
      .map(line => {
        const colon = line.indexOf(':');
        return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()];
      })
  );
}

describe('Reporting column cover rules', () => {
  const narrow = /@container rpt-stage \(max-width: (\d+)px\)/.exec(css);

  it('covers the stage exactly where docked would be squeezed by max-width (basis / max-width)', () => {
    const docked = declarations(css, ".rpt-column[data-mode='docked'] {");
    const basis = Number(/0 0 (\d+)px/.exec(docked.flex)![1]);
    const maxWidth = Number(/(\d+)%/.exec(docked['max-width'])![1]) / 100;
    expect(narrow).not.toBeNull();
    expect(Number(narrow![1])).toBe(Math.floor(basis / maxWidth));
  });

  it('uses the same cover declarations for the narrow stage and for phones', () => {
    const inContainer = css.slice(narrow!.index);
    const container = declarations(inContainer, ".rpt-column[data-mode='docked'],");
    const phone = declarations(css, "html.rpt-compact .rpt-column[data-mode='docked'],");
    for (const name of ['position', 'inset', 'z-index', 'max-width']) {
      expect(phone[name]).toBe(container[name]);
    }
  });

  it('hides Expand where docked already fills the stage, keeping Dock when expanded', () => {
    const inContainer = css.slice(narrow!.index, css.indexOf('html.rpt-compact', narrow!.index));
    expect(inContainer).toMatch(/\.rpt-column\[data-mode='docked'\] \.rpt-toggle \{\s*display: none;/);
    expect(inContainer).not.toMatch(/data-mode='expanded'\] \.rpt-toggle/);
    // The same on phones, where docked covers the viewer too.
    expect(css).toMatch(/html\.rpt-compact \.rpt-column\[data-mode='docked'\] \.rpt-toggle \{\s*display: none;/);
    expect(css).not.toMatch(/html\.rpt-compact \.rpt-column\[data-mode='expanded'\] \.rpt-toggle/);
  });
});

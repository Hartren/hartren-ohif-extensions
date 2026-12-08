import fs from 'fs';
import path from 'path';

/**
 * jsdom does no layout, so these read the stylesheet. The behaviour itself was checked in a real
 * browser, with the real component:
 * - at the docked panel width (440px) the toolbar is one row 37px high, where it used to wrap onto a
 *   second row and take 38px from the letter below it;
 * - the paper touches the panel's edges, and its fields are 400px wide where they were 340px.
 */
const css = fs.readFileSync(path.join(__dirname, '../../../src/reporting/ui/reporting.css'), 'utf8');
const columnCss = fs.readFileSync(path.join(__dirname, '../../../src/ReportingColumn/ReportingColumn.css'), 'utf8');

/** The declarations of the rule whose selector is exactly `selector`, in `source` (the panel's stylesheet by default). */
function declarations(selector: string, source: string = css): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\>:]/g, '\\$&');
  const match = source.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`));
  return match ? match[1] : '';
}

describe('the formatting toolbar layout', () => {
  const toolbar = declarations('.rr-toolbar');

  it('is one row that scrolls sideways when it is too narrow, never a second row', () => {
    expect(toolbar).not.toBe('');
    expect(toolbar).toMatch(/flex-wrap:\s*nowrap/);
    expect(toolbar).toMatch(/overflow-x:\s*auto/);
  });

  it('has no scrollbar of its own, which would take back the height of the row', () => {
    expect(toolbar).toMatch(/scrollbar-width:\s*none/);
    expect(css).toMatch(/\.rr-toolbar::-webkit-scrollbar\s*\{\s*display:\s*none/);
  });

  it('keeps every tool at its size instead of squeezing it', () => {
    expect(declarations('.rr-toolbar > *')).toMatch(/flex:\s*0 0 auto/);
  });
});

describe('a report item row', () => {
  // A new or changed item was highlighted with an inset shadow, which follows the rounded corners and
  // curls into a bracket; its text sat at the top of a row made taller by the (hidden) buttons.
  it('draws the gold edge of a new or changed item as a short straight bar, not an inset shadow', () => {
    const hot = declarations('.rr-item--hot');
    expect(hot).not.toMatch(/inset/);
    // the bar of a new or changed item is the full gold; the one of an item the last Generate used is the dim gold
    expect(css).toMatch(/\n\.rr-item--hot::before\s*\{\s*background:\s*var\(--rpt-gold,/);
    expect(declarations('.rr-item--cited')).toBe(''); // it too is a bar now, in the ::before rule below
    const bar = declarations('.rr-item--cited::before,\n.rr-item--hot::before');
    expect(bar).toMatch(/width:\s*2px/);
    expect(bar).toMatch(/top:\s*8px/);
  });

  it('centres the number and the first line of the text in the height of the buttons', () => {
    expect(declarations('.rr-item')).toMatch(/--rr-item-line:\s*26px/);
    expect(declarations('.rr-ord')).toMatch(/height:\s*var\(--rr-item-line\)/);
    expect(declarations('.rr-ord')).toMatch(/align-items:\s*center/);
    expect(declarations('.rr-item-body')).toMatch(/margin:\s*calc\(\(var\(--rr-item-line/);
  });
});

describe('the footer layout', () => {
  // "Generating…" is longer than "Update", and the last button (Sign) dropped to a second row when the
  // five did not fit. Measured in a real browser at 48 combinations of panel width and label: one row.
  const footer = declarations('.rpt-footer', columnCss);

  it('is one row, never wrapping onto a second one', () => {
    expect(footer).not.toBe('');
    expect(footer).toMatch(/flex-wrap:\s*nowrap/);
  });

  it('gives Generate the free width, at least what its longest label needs, so nothing shifts while it works', () => {
    const generate = declarations('.rpt-footer .rpt-generate', columnCss);
    expect(generate).toMatch(/flex:\s*1 1 \d/);
    expect(generate).toMatch(/max-width:/);
  });

  it('draws Download as an icon button with 44px targets on touch', () => {
    expect(declarations('.rpt-footer .rpt-footer-icon', columnCss)).toMatch(/width:\s*32px/);
    expect(columnCss).toMatch(/@media \(pointer: coarse\)\s*\{[^@]*\.rpt-footer \.rpt-footer-icon\s*\{\s*width:\s*44px/);
  });

  it('lets a button shrink as the last resort rather than wrap, but not Sign', () => {
    expect(declarations('.rpt-footer button', columnCss)).toMatch(/min-width:\s*0/);
    expect(declarations('.rpt-footer .rpt-sign', columnCss)).toMatch(/flex-shrink:\s*0/);
  });

  it('gets smaller buttons in a narrow panel, in steps, using the footer as the container', () => {
    expect(footer).toMatch(/container-type:\s*inline-size/);
    const widths = [...columnCss.matchAll(/@container \(max-width:\s*(\d+)px\)/g)].map(match => Number(match[1]));
    expect(widths.length).toBeGreaterThanOrEqual(2);
  });
});

describe('the add-item row focus ring', () => {
  // The row is the bordered field and the textarea inside has no border. Two gold rings (the row's
  // and the textarea's own outline) showed up around the new-item input, one inside the other.
  const row = declarations('.rr-add-row:focus-within');

  it('is drawn once, by the row', () => {
    expect(row).toMatch(/border-color:\s*var\(--rpt-gold/);
    expect(row).toMatch(/box-shadow:\s*0 0 0 1px var\(--rpt-gold/);
    // forced-colours mode drops shadows: a transparent outline is what still shows a ring there
    expect(row).toMatch(/outline:\s*2px solid transparent/);
  });

  it('is not drawn a second time by the textarea inside the row', () => {
    expect(declarations('.rr-add-row .rr-textarea:focus-visible')).toMatch(/outline:\s*none/);
  });

  it('shows the row and its textarea as one field, not a box in a box', () => {
    expect(declarations('.rr-add-row')).toMatch(/background:\s*var\(--rpt-canvas/);
    expect(declarations('.rr-add-row .rr-textarea')).toMatch(/border:\s*0/);
  });
});

describe('the paper layout', () => {
  const wrap = declarations('.rr-paper-wrap');
  const paper = declarations('.rr-doc');

  it('uses the whole width of the panel: the box around the paper has no padding', () => {
    expect(wrap).not.toBe('');
    expect(wrap).not.toMatch(/padding/);
  });

  it('keeps little padding inside the paper (it was 28px 34px): at most 14px above and at the sides', () => {
    const [, top, side] = paper.match(/padding:\s*(\d+)px\s+(\d+)px/) ?? [];
    expect(Number(top)).toBeGreaterThan(0);
    expect(Number(top)).toBeLessThanOrEqual(14);
    expect(Number(side)).toBeGreaterThan(0);
    expect(Number(side)).toBeLessThanOrEqual(14);
  });

  it('has square corners, as the paper touches the edges of the panel', () => {
    expect(paper).toMatch(/border-radius:\s*0\b/);
  });

  it('shows that the letter is being edited with a ring inside its edge, not one the box around it would cut off', () => {
    expect(declarations('.rr-doc:focus-within')).toMatch(/box-shadow:\s*inset\b/);
  });
});

describe('lists in the letter', () => {
  // The viewer loads Tailwind preflight (ol, ul: list-style none), so bullets in Impression and the other
  // AI fields were hidden on screen. Export and print are their own document with browser defaults and
  // already showed them. Checked in a real browser with the preflight loaded: disc, circle and decimal.
  /** The declarations of a rule whose only selector is `selector` (not a selector list that ends with it). */
  const own = (selector: string) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return css.match(new RegExp(`(?:^|\\}\\s*)${escaped}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
  };

  it('shows bullets, nested bullets and numbers on screen, with an indent for them', () => {
    expect(own('.rr-doc ul')).toMatch(/list-style-type:\s*disc/);
    expect(own('.rr-doc ol')).toMatch(/list-style-type:\s*decimal/);
    expect(declarations('.rr-doc ul ul,\n.rr-doc ol ul')).toMatch(/list-style-type:\s*circle/);
    expect(declarations('.rr-doc ul,\n.rr-doc ol')).toMatch(/padding-left:\s*22px/);
    expect(declarations('.rr-doc li')).toMatch(/display:\s*list-item/);
  });
});

describe('the finding Link… picker', () => {
  // A bare native select inherited the panel's cream text over the browser's white list. jsdom draws
  // nothing, so this reads the stylesheet: the closed control and its options carry the panel colours.
  const closed = declarations('.rr-link-pick');

  it('has the dark panel background and cream text when closed', () => {
    expect(closed).toMatch(/background:\s*var\(--rpt-canvas, #10161e\)/);
    expect(closed).toMatch(/color:\s*var\(--rpt-text, #f4efe6\)/);
    expect(closed).toMatch(/border:\s*1px solid/);
    expect(closed).toMatch(/color-scheme:\s*dark/);
  });

  it('gives every option the ink background and cream text, so the open list is never white-on-white', () => {
    const option = css.match(/\.rr-link-pick option\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(option).toMatch(/background:\s*var\(--rpt-header, #1c2430\)/);
    expect(option).toMatch(/color:\s*var\(--rpt-text, #f4efe6\)/);
  });

  it('has the gold focus ring and hover border of the other selects', () => {
    expect(css).toMatch(/\.rr-link-pick:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--rpt-gold, #c4a574\)/);
    expect(css).toMatch(/\.rr-link-pick:hover:not\(:disabled\)\s*\{[^}]*border-color:\s*var\(--rpt-gold-dim, #8c7350\)/);
  });

  it('uses the themed open list where the browser supports a customizable select', () => {
    expect(css).toMatch(/\.rr-link-pick::picker\(select\)\s*\{[^}]*background:\s*var\(--rpt-header, #1c2430\)/);
    expect(css).toMatch(/\.rr-link-pick option:hover,\s*\.rr-link-pick option:focus-visible\s*\{[^}]*color:\s*var\(--rpt-gold, #c4a574\)/);
  });
});

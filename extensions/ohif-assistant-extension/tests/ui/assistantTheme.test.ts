/**
 * The viewer's assistant (floating head + chat panel) is themed to match the standalone report editor.
 * Jest does no layout, so these read the stylesheets and guard the two rules that matter:
 * every selector stays scoped to a widget root (a global rule once broke OHIF), and the
 * palette is the standalone report editor's.
 */
import fs from 'fs';
import path from 'path';

const SRC = path.resolve(__dirname, '../../src');
const read = (rel: string) => fs.readFileSync(path.join(SRC, rel), 'utf8');
const SHEETS = ['theme/assistantTheme.css', 'ui/Assistant/Assistant.css'];
const ROOTS = ['#floating-assistant', '.assistant-chatbot'];

function selectors(css: string): string[] {
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const out: string[] = [];
  // Drop @keyframes blocks (their 0%/100% steps are not selectors).
  const body = noComments
    .replace(/@keyframes[^{]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '')
    .replace(/@media[^{]+\{((?:[^{}]*\{[^{}]*\})*[^{}]*)\}/g, '$1');
  const re = /([^{}]+)\{[^{}]*\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    m[1].split(',').map(s => s.trim()).filter(Boolean).forEach(s => out.push(s));
  }
  return out;
}

describe('assistant theme stylesheets', () => {
  it.each(SHEETS)('%s only has selectors scoped to a widget root', sheet => {
    const list = selectors(read(sheet));
    expect(list.length).toBeGreaterThan(0);
    const unscoped = list.filter(s => !ROOTS.some(root => s.startsWith(root)));
    expect(unscoped).toEqual([]);
  });

  it('shadows the standalone report editor palette on the widget roots, not :root', () => {
    const css = read('theme/assistantTheme.css');
    expect(css).not.toMatch(/:root/);
    for (const [token, value] of [
      ['--rpt-canvas', '#10161e'],
      ['--rpt-panel', '#1c2430'],
      ['--rpt-text', '#f4efe6'],
      ['--rpt-gold', '#c4a574'],
      ['--rpt-bubble', '#10161e'],
    ]) {
      expect(css).toContain(`${token}: ${value};`);
    }
  });

  it('is loaded by the extension entry point', () => {
    expect(read('index.tsx')).toContain("import './theme/assistantTheme.css';");
  });
});

describe('assistant copy', () => {
  const MODE = path.resolve(__dirname, '../../../../modes/ohif-reporting-mode/src/index.tsx');
  it('labels people see say Assistant, not Agent (other names: the public tree check)', () => {
    for (const rel of ['ui/ChatBot/ChatBotContainer.tsx', 'ui/ChatBotBody/ChatEmptyState.tsx']) {
      expect(read(rel)).not.toMatch(/Viewer Assistant/);
    }
    const mode = fs.readFileSync(MODE, 'utf8');
    expect(mode).toContain("i18n.t('Modes:Reporting Viewer')");
    expect(mode).not.toMatch(/(?:label|tooltip): '(Agent|Listening)'/);
    // The side-panel tab people see is Assistant.
    const ext = fs.readFileSync(path.resolve(__dirname, '../../src/index.tsx'), 'utf8');
    expect(ext).not.toMatch(/(?:label|iconLabel|title): '(Agent|Listening)'/);
    expect(ext).toContain("label: 'Assistant'");
  });

  it('shows the compact level meter on the collapsed mic while listening, over the collapsed hide rule', () => {
    const css = read('theme/assistantTheme.css').replace(/\/\*[\s\S]*?\*\//g, '');
    const show = css.match(/#floating-assistant \.htrn-mic-cluster\.collapsed \.htrn-mic-meter\.compact\s*\{([^}]*)\}/);
    expect(show).not.toBeNull();
    expect(show![1]).toMatch(/opacity:\s*1/);
    expect(show![1]).toMatch(/max-width:\s*none/);
    // Declared after the hide rule, with a higher specificity (one more class).
    expect(css.indexOf(show![0])).toBeGreaterThan(css.indexOf('#floating-assistant .htrn-mic-cluster.collapsed .htrn-mic-meter'));
    expect(css).toMatch(/prefers-reduced-motion: reduce\)[\s\S]*\.htrn-mic-meter span[^{]*\{[^}]*transition: none/);
  });

  it('styles the mic pill states and leaves the muted slash off the mic and the head', () => {
    const css = read('theme/assistantTheme.css');
    for (const s of ['.htrn-mic-pill', '.htrn-mic-pill.listening', '.htrn-mic-meter', '.htrn-mic-pill.speaking', '.htrn-mic-pill.paused', '.htrn-mic-pill.error', '.htrn-speaker-pill', '.rpt-head:focus-visible']) {
      expect(css).toContain(`#floating-assistant ${s}`);
    }
    expect(css).not.toMatch(/muted::after/);
    expect(css).not.toContain('.rpt-head.listening');
    expect(css).toContain('prefers-reduced-motion');
  });

  it('the Upload audio button is not a fixed width, so its label cannot spill over the text box', () => {
    const css = read('theme/assistantTheme.css').replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = [...css.matchAll(/([^{}]*\.rcb-audio-upload-btn[^{}]*)\{([^{}]*)\}/g)];
    const base = rules.find(([, sel]) => sel.trim() === '.assistant-chatbot .rcb-audio-upload-btn');
    expect(base).toBeDefined();
    for (const [, , body] of rules) {
      const width = body.match(/(?:^|;|\s)width\s*:\s*([^;]+)/);
      if (width) expect(width[1].trim()).toBe('auto');
      expect(body).not.toMatch(/max-width\s*:\s*\d/);
    }
    const body = base![2];
    expect(body).toMatch(/(?:^|;|\s)width\s*:\s*auto/);
    expect(body).toMatch(/min-width\s*:\s*36px/);
    expect(body).toMatch(/padding\s*:\s*0 10px/);
    expect(body).toMatch(/gap\s*:\s*5px/);
  });
});

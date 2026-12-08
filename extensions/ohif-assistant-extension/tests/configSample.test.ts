/**
 * examples/hartren.config.sample.js and the README's Configuration tables list the same keys, and
 * the sample's defaults are the code's.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { DEFAULT_HARTREN_API_URL, DEFAULT_HARTREN_CLIENT_ID } from '../src/utils/hartrenDefaults';

const ROOT = join(__dirname, '..', '..', '..');
const sample = readFileSync(join(ROOT, 'examples', 'hartren.config.sample.js'), 'utf8');
const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
/** Where the object starts: the line that is only `window.config = {`. */
const CONFIG_START = /^window\.config = \{$/m;

/** Keys of the sample's window.config, nested ones as parent.key, commented out or not. */
function sampleKeys(text: string): string[] {
  const body = text.slice(text.search(CONFIG_START));
  const keys: string[] = [];
  let parent: string | null = null;
  for (const raw of body.split('\n').slice(1)) {
    const line = raw.replace(/^\s*\/\/\s?/, '').trimEnd();
    const open = /^\s*([A-Za-z]+): \{$/.exec(line);
    if (open) {
      parent = open[1];
      continue;
    }
    if (parent && /^\s*\},?$/.test(line)) {
      parent = null;
      continue;
    }
    const key = /^\s*([A-Za-z]+): /.exec(line);
    if (key) keys.push(parent ? `${parent}.${key[1]}` : key[1]);
  }
  return keys.sort();
}

/** First-column keys of the tables in the README's Configuration section (its heading may start with an icon). */
function readmeKeys(text: string): string[] {
  const start = text.search(/^## (\S+ )?Configuration$/m);
  expect(start).toBeGreaterThan(-1);
  const section = text.slice(start, text.indexOf('\n## ', start + 1));
  return [...section.matchAll(/^\| `([A-Za-z.]+)` \|/gm)].map(m => m[1]).sort();
}

describe('examples/hartren.config.sample.js', () => {
  it('has the keys the README documents, and no others', () => {
    expect(sampleKeys(sample)).toEqual(readmeKeys(readme));
    expect(sampleKeys(sample)).toContain('hartren.apiUrl');
  });

  it('shows the defaults the code uses, all commented out', () => {
    expect(sample).toContain(`//   apiUrl: '${DEFAULT_HARTREN_API_URL}'`);
    expect(sample).toContain(`//   clientId: '${DEFAULT_HARTREN_CLIENT_ID}'`);
    const live = sample
      .slice(sample.search(CONFIG_START) + 'window.config = {'.length, sample.lastIndexOf('};'))
      .split('\n')
      .filter(line => line.trim() && !line.trim().startsWith('//'));
    expect(live).toEqual([]);
  });
});

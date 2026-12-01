import fs from 'fs';
import path from 'path';

// What the radiologist reads says "report", never "letter". Code names
// (letter state, data-cy hooks, the hartren-letter element) stay as they are.

const SRC = path.join(__dirname, '../../src');
const ASSISTANT_SRC = path.join(__dirname, '../../../ohif-assistant-extension/src');

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return sourceFiles(full);
    }
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

/** The source without comments, so the scan reads only what can reach the screen. */
function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

// Phrases a user would read. Identifiers such as `letterState` or `hasLetter` never match.
const USER_FACING_LETTER = /\b(the|this|a|newer|signed|which) letter\b/i;

describe('copy says report, not letter', () => {
  it('the Sign dialog is titled "Sign this report" and its body says report', () => {
    const column = fs.readFileSync(path.join(SRC, 'ReportingColumn/ReportingColumn.tsx'), 'utf8');
    expect(column).toContain('title="Sign this report"');
    expect(column).toContain('This stores the report as signed');
    expect(column).toContain('This marks the report preliminary');
    expect(column).not.toMatch(/Sign this letter/);
  });

  it('no user-facing text in the reporting or assistant extension says letter', () => {
    const offenders = [...sourceFiles(SRC), ...sourceFiles(ASSISTANT_SRC)].flatMap(file =>
      withoutComments(fs.readFileSync(file, 'utf8'))
        .split('\n')
        .filter(line => USER_FACING_LETTER.test(line))
        .map(line => `${path.relative(SRC, file)}: ${line.trim()}`)
    );
    expect(offenders).toEqual([]);
  });
});

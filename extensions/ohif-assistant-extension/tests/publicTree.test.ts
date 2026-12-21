/**
 * The repository is public: no internal names, private repository references, people, hosts or
 * secrets in any file, and no regulatory or accuracy claims in the docs. Scans the whole repository
 * tree, this file included (lockfiles and binaries excepted).
 *
 * Internal repository, product and vendor names are kept here only as SHA-256 hashes of the
 * lower-cased word (or hyphenated words), so this file does not spell them out. Every word of every
 * file, and every run of two or three words joined with "-", is hashed and compared. Names a
 * dictionary could recover (people, places, partners) are not in this file at all: they come from
 * an optional private list (see privateWords) and the pre-publish scan.
 */
import { createHash } from 'crypto';
import { execFileSync } from 'child_process';
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

const ROOT = join(__dirname, '..', '..', '..');
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'coverage']);
const SKIP_FILE = /(\.lock|package-lock\.json|\.png|\.jpe?g|\.gif|\.ico|\.ttf|\.otf|\.woff2?)$/;

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name) || name === LOCAL_DENYLIST) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files(path, out);
    else if (!SKIP_FILE.test(name)) out.push(path);
  }
  return out;
}

/**
 * Words not kept in the public copy (names a dictionary could recover from a hash): an optional
 * list, never committed, read from PUBLIC_TREE_DENYLIST (a file path) or from
 * tests/private-denylist.local.json (git-ignored). Each is a JSON array of plain words.
 */
const LOCAL_DENYLIST = 'private-denylist.local.json';
function privateWords(): string[] {
  const paths = [process.env.PUBLIC_TREE_DENYLIST, join(__dirname, LOCAL_DENYLIST)].filter(
    Boolean
  ) as string[];
  const words: string[] = [];
  for (const path of paths) {
    if (!existsSync(path)) continue;
    const list = JSON.parse(readFileSync(path, 'utf8'));
    if (Array.isArray(list))
      list.forEach(w => typeof w === 'string' && words.push(sha256(w.toLowerCase())));
  }
  return words;
}

/** Internal repositories, products and vendors, anywhere in the tree (plus the private list). */
const INTERNAL_WORDS = new Set([
  '24797ad52fa24b71db13af705ac256b63dc6bf92291263394a194cdabb02fd70',
  '1dd30363dacbe4bace3c96dd7630c10b75a0797797f5658207322a789ffb4651',
  'd50ced435359c1f2baadf3c9149ca29fcdd610e639cd6082c52c2d33bb4ab748',
  '3c4349b1fc853f11be33a30fd6c069e632ee9a175b016d0582986c5024befa89',
  '2293df87700e84b5986cc497f0afadc2d96ca42396d113bd9c73dcc2c06d9f74',
  'f8849d864257947cef3881ac1b20d80f8325a6ce122858a88cdd779624aa57c5',
  'c70eca6b0f88f44d81a41311647e50fda1ac454ec04ffd442b0eb4743a993131',
  'c857d09db23e6822e3600bc06ad8d58f92ed62bc8efd81c753f77048662cb97d',
  '053ea4804ef1bb33d4a3d6fb024a614b6d257cebc2bc7cd915da9c9522f37ffc',
  'c7474e5a5515f9cf5d86290fb3fe96c2c6f340b3b945dc80c2265e82310ddca3',
  '6171984c86b2ee4a120dcaefa1d28c1cccea3a34f3456429229c553b832d20af',
  '65b56d742e79b959940776893780dc728346877dbd39cc4b464001a492c4d27d',
  '0a8f1ca3d1c7c825ec08fed4f997bd58a92606d13c68bfaf5562ba4c1fd60968',
  'b6646d797823fd5a44716f050ae4ba36e498a2f79fff34b3ba9dd6c19d301ae1',
  'dd274db48c15dad0f0abeadba13f6cd4d03701c27ebe04bf8279a98c0ed9869a',
  'db2f8cd4c9ae8784ce7b92a1bc121a8866a5ee96270fe4db88c33520b1874d8e',
  ...privateWords(),
]);
/** The repository's own folder name, kept out of the word scan (it is not an internal name). */
const REPO_NAME = 'hartren-ohif-extensions';
/** Public website pages the code links to, kept out of the word scan: users see these addresses in the browser. */
const PUBLIC_PAGES = ['www.hartren.com/user/reportcreator', '/user/reportcreator'];
/** Package names the code installs and imports, kept out of the word scan: they are in every install. */
const PACKAGE_NAMES = ['@hartren/reporting-ui'];

const HOSTS_AND_SECRETS = [
  /azurewebsites\.net|azurefd\.net|blob\.core\.windows\.net|vault\.azure\.net|documents\.azure\.com/,
  /AccountKey[=]|SharedAccessSignature[=]|[?&]sig=[A-Za-z0-9%]{20}/,
  /ghp_[A-Za-z0-9]{20}|github_pat_[A-Za-z0-9_]{20}|\bsk-[A-Za-z0-9]{20}|\bAKIA[0-9A-Z]{16}/,
  /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  // Paths of a developer's or a build machine's own disk.
  /\/workspace\/|\/home\/[a-z][\w.-]*\/|\/Users\/[A-Za-z][\w.-]*\/|[A-Z]:\\Users\\|\/cursor\/stores\//,
];
/** Issue and pull request numbers (repo#12, (#12)): they point at nothing, or the wrong thing, in public. */
const ISSUE_REFS = [/[A-Za-z-]+#\d+|\(#\d+\)/];
const DOC_CLAIMS = [
  /\bFDA\b|HIPAA|HITRUST|SOC ?2|\bcertified\b|\baccura(te|cy)\b|diagnostic device/i,
  /(?<!`)\bCopilot\b(?!`)/,
];

/** The words of a line (lower-cased), and runs of two and three words joined with "-". */
function candidates(line: string): string[] {
  const allowed = [REPO_NAME, ...PUBLIC_PAGES, ...PACKAGE_NAMES].reduce(
    (text, name) => text.split(name).join(' '),
    line.toLowerCase()
  );
  const words = allowed.match(/[a-z0-9]+/g) ?? [];
  const out: string[] = [];
  words.forEach((w, i) => {
    out.push(w);
    if (i + 1 < words.length) out.push(`${w}-${words[i + 1]}`);
    if (i + 2 < words.length) out.push(`${w}-${words[i + 1]}-${words[i + 2]}`);
  });
  return out;
}

const all = files(ROOT);
const docs = all.filter(p => p.endsWith('.md'));
const linesOf = (path: string) => readFileSync(path, 'utf8').split('\n');

function wordHits(paths: string[], hashes: Set<string>): string[] {
  const found: string[] = [];
  for (const path of paths) {
    linesOf(path).forEach((line, i) => {
      if (candidates(line).some(c => hashes.has(sha256(c))))
        found.push(`${relative(ROOT, path)}:${i + 1}`);
    });
  }
  return found;
}

function patternHits(paths: string[], patterns: RegExp[]): string[] {
  const found: string[] = [];
  for (const path of paths) {
    linesOf(path).forEach((line, i) => {
      for (const p of patterns) {
        if (p.test(line)) found.push(`${relative(ROOT, path)}:${i + 1} ${p}`);
      }
    });
  }
  return found;
}

/** Symlinks anywhere in the tree (node_modules and .git skipped): a link points at one machine's disk. */
function symlinks(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const path = join(dir, name);
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) out.push(relative(ROOT, path));
    else if (stat.isDirectory()) symlinks(path, out);
  }
  return out;
}

/** `git ls-files -s` of the repository, or null when this is not a git checkout (an installed copy). */
function trackedEntries(): { mode: string; path: string }[] | null {
  if (!existsSync(join(ROOT, '.git'))) return null;
  try {
    return execFileSync('git', ['-C', ROOT, 'ls-files', '-s', '-z'], { encoding: 'utf8' })
      .split('\0')
      .filter(Boolean)
      .map(line => ({ mode: line.split(' ')[0], path: line.split('\t')[1] }));
  } catch {
    return null;
  }
}

describe('public repository tree', () => {
  it('scans the repository root, this file included', () => {
    const names = all.map(p => relative(ROOT, p));
    expect(names).toContain('README.md');
    expect(names).toContain(relative(ROOT, __filename));
    expect(all.length).toBeGreaterThan(100);
  });

  it('matches whole words and hyphenated runs, and allows only the repository name', () => {
    const fake = new Set([sha256('secretname'), sha256('my-private-repo')]);
    const hit = (line: string) => candidates(line).some(c => fake.has(sha256(c)));
    expect(hit('see SecretName#12')).toBe(true);
    expect(hit('see SecretName')).toBe(true);
    expect(hit('in my-private-repo today')).toBe(true);
    expect(hit('secretnames and private-repo')).toBe(false);
    expect(candidates(`clone ${REPO_NAME}.git`)).toEqual(['clone', 'clone-git', 'git']);
  });

  it('has no internal names, private repository references or people', () => {
    expect(wordHits(all, INTERNAL_WORDS)).toEqual([]);
  });

  it('has no internal hosts, keys, tokens or connection strings', () => {
    expect(patternHits(all, HOSTS_AND_SECRETS)).toEqual([]);
  });

  it('has no issue or pull request numbers', () => {
    const refs = (line: string) => ISSUE_REFS.some(p => p.test(line));
    expect([refs('fixed in some-repo#12'), refs('as before (#12).'), refs('color: #333;'), refs('&#39;')]).toEqual([true, true, false, false]);
    expect(patternHits(all.filter(p => p !== __filename), ISSUE_REFS)).toEqual([]);
  });

  it('tracks no node_modules and no symlinks', () => {
    const tracked = trackedEntries();
    if (tracked) {
      expect(tracked.filter(e => e.path.split('/').includes('node_modules')).map(e => e.path)).toEqual([]);
      expect(tracked.filter(e => e.mode === '120000').map(e => e.path)).toEqual([]);
    }
    expect(symlinks(ROOT)).toEqual([]);
  });

  it('docs make no regulatory or accuracy claims and use only the public product names', () => {
    expect(patternHits(docs, DOC_CLAIMS)).toEqual([]);
  });
});

// Tests of the installer: node --test scripts/
// Each test builds a small fake OHIF viewer in a temporary folder and runs the installer on it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { FOLDER, STATE_FILE, WORKSPACE_GLOBS, isSupportedOhif, main } from './install.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const assistant = JSON.parse(fs.readFileSync(path.join(REPO, 'extensions/ohif-assistant-extension/package.json'), 'utf8'));
const temps = [];
afterEach(() => temps.splice(0).forEach(dir => fs.rmSync(dir, { recursive: true, force: true })));

const PLUGIN = JSON.stringify(
  {
    extensions: [{ packageName: '@ohif/extension-default' }, { packageName: '@ohif/extension-cornerstone', version: '3.0.0' }],
    modes: [{ packageName: '@ohif/mode-basic', version: '3.0.0' }],
    public: [],
  },
  null,
  2
) + '\n';
const APP = JSON.stringify({ name: '@ohif/app', version: '3.13.9', dependencies: { react: '^18.3.1' } }, null, 2) + '\n';
const IGNORE = 'node_modules\ndist\n';
// As in OHIF 3.13.9, cut down.
const WORKSPACE = "packages:\n  - platform/*\n  - extensions/*\n  - modes/*\n\nnodeLinker: hoisted\nfrozenLockfile: true\n";

function fakeViewer({ version = '3.13.9' } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ohif-viewer-'));
  temps.push(root);
  fs.mkdirSync(path.join(root, 'platform/app'), { recursive: true });
  fs.writeFileSync(path.join(root, 'version.txt'), `${version}\n`);
  fs.writeFileSync(path.join(root, 'platform/app/pluginConfig.json'), PLUGIN);
  fs.writeFileSync(path.join(root, 'platform/app/package.json'), APP);
  fs.writeFileSync(path.join(root, '.gitignore'), IGNORE);
  fs.writeFileSync(path.join(root, 'pnpm-workspace.yaml'), WORKSPACE);
  return root;
}

/** The @ohif packages our package.json files name, as the viewer's workspace has them. */
const OHIF_PACKAGES = {
  '@ohif/core': 'platform/core',
  '@ohif/i18n': 'platform/i18n',
  '@ohif/ui': 'platform/ui',
  '@ohif/ui-next': 'platform/ui-next',
  '@ohif/extension-cornerstone': 'extensions/cornerstone',
  '@ohif/extension-default': 'extensions/default',
  '@ohif/mode-basic': 'modes/basic',
};

/** A viewer that also has OHIF's own workspace packages (what --link points at). */
function fakeViewerWithPackages() {
  const viewer = fakeViewer();
  for (const [name, dir] of Object.entries(OHIF_PACKAGES)) {
    fs.mkdirSync(path.join(viewer, dir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(viewer, dir, 'package.json'), JSON.stringify({ name, version: '3.13.9' }) + '\n');
  }
  return viewer;
}

/** A clone of this repository outside any viewer: only what the installer reads. */
function fakeClone() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hartren-clone-'));
  temps.push(root);
  for (const dir of ['extensions/ohif-assistant-extension', 'extensions/ohif-reporting-extension', 'modes/ohif-reporting-mode']) {
    fs.mkdirSync(path.join(root, dir), { recursive: true });
    fs.copyFileSync(path.join(REPO, dir, 'package.json'), path.join(root, dir, 'package.json'));
  }
  return root;
}

function run(args, repo = REPO) {
  const lines = [];
  const code = main(args, { log: line => lines.push(line), repo });
  return { code, out: lines.join('\n') };
}

const read = (viewer, file) => fs.readFileSync(path.join(viewer, file), 'utf8');
const plugin = viewer => JSON.parse(read(viewer, 'platform/app/pluginConfig.json'));

test('installs: a copy in the viewer, the plugin entries, the client libraries and .gitignore', () => {
  const viewer = fakeViewer();
  const { code, out } = run([viewer]);
  assert.equal(code, 0, out);
  const target = path.join(viewer, FOLDER);
  assert.ok(fs.existsSync(path.join(target, 'modes/ohif-reporting-mode/src/index.tsx')));
  assert.ok(!fs.existsSync(path.join(target, '.git')), 'no .git in the copy');
  assert.ok(!fs.lstatSync(target).isSymbolicLink());

  const config = plugin(viewer);
  assert.deepEqual(config.extensions.slice(2), [
    { packageName: '@hartren/ohif-assistant-extension', default: false, directory: `./${FOLDER}/extensions/ohif-assistant-extension` },
    { packageName: '@hartren/ohif-reporting-extension', default: false, directory: `./${FOLDER}/extensions/ohif-reporting-extension` },
  ]);
  assert.deepEqual(config.modes, [
    { packageName: '@ohif/mode-basic', version: '3.0.0' },
    { packageName: '@hartren/ohif-reporting-mode', directory: `./${FOLDER}/modes/ohif-reporting-mode` },
  ]);
  assert.ok(!('default' in config.modes[1]), 'the mode is never default: false (that 404s /hartren)');
  assert.deepEqual(config.public, [], 'other keys stay');

  const app = JSON.parse(read(viewer, 'platform/app/package.json'));
  assert.equal(app.dependencies['@hartren/assistant-js'], assistant.dependencies['@hartren/assistant-js']);
  assert.equal(app.dependencies['@hartren/auth'], assistant.dependencies['@hartren/auth']);
  assert.equal(app.dependencies.react, '^18.3.1');
  assert.equal(read(viewer, '.gitignore'), `${IGNORE}/${FOLDER}/\n/${STATE_FILE}\n`);
  assert.equal(
    read(viewer, 'pnpm-workspace.yaml'),
    `packages:\n  - platform/*\n  - extensions/*\n  - modes/*\n  - ${FOLDER}/extensions/*\n  - ${FOLDER}/modes/*\n\nnodeLinker: hoisted\nfrozenLockfile: true\n`,
    'our packages join the workspace, after OHIF\'s; nothing else changes'
  );
  assert.match(out, /pnpm install --no-frozen-lockfile/);
  assert.match(out, /\/hartren\?StudyInstanceUIDs=/);
});

test('says how to let pnpm take a new @hartren version when the viewer holds back new releases', () => {
  const viewer = fakeViewer();
  fs.writeFileSync(path.join(viewer, 'pnpm-workspace.yaml'), `${WORKSPACE}minimumReleaseAge: 2880\nminimumReleaseAgeExclude:\n  - '@cornerstonejs/*'\n`);
  assert.match(run([viewer]).out, /add '@hartren\/\*'\s+to minimumReleaseAgeExclude/);
  assert.match(read(viewer, 'pnpm-workspace.yaml'), /minimumReleaseAgeExclude:\n  - '@cornerstonejs\/\*'\n$/, 'the release-age settings are not changed');
  fs.writeFileSync(path.join(viewer, 'pnpm-workspace.yaml'), `${WORKSPACE}minimumReleaseAge: 2880\nminimumReleaseAgeExclude:\n  - '@hartren/*'\n`);
  assert.doesNotMatch(run([viewer]).out, /minimumReleaseAgeExclude/);
});

test('is safe to run again: the second run changes no viewer file', () => {
  const viewer = fakeViewer();
  run([viewer]);
  const before = ['platform/app/pluginConfig.json', 'platform/app/package.json', '.gitignore', 'pnpm-workspace.yaml', STATE_FILE].map(file => read(viewer, file));
  const { code, out } = run([viewer]);
  assert.equal(code, 0, out);
  assert.doesNotMatch(out, /Add |Set |Point |Refresh /);
  assert.match(out, /Already installed/);
  assert.deepEqual(['platform/app/pluginConfig.json', 'platform/app/package.json', '.gitignore', 'pnpm-workspace.yaml', STATE_FILE].map(file => read(viewer, file)), before);
});

test('--dry-run says what it would do and writes nothing', () => {
  const viewer = fakeViewer();
  const { code, out } = run([viewer, '--dry-run']);
  assert.equal(code, 0);
  assert.match(out, /Would: Copy this repository/);
  assert.match(out, /Would: Add @hartren\/ohif-reporting-mode to modes/);
  assert.match(out, /Would: Add hartren-ohif-extensions\/extensions\/\* and hartren-ohif-extensions\/modes\/\* to the packages in pnpm-workspace\.yaml/);
  assert.equal(read(viewer, 'pnpm-workspace.yaml'), WORKSPACE);
  assert.equal(read(viewer, 'platform/app/pluginConfig.json'), PLUGIN);
  assert.equal(read(viewer, 'platform/app/package.json'), APP);
  assert.equal(read(viewer, '.gitignore'), IGNORE);
  assert.ok(!fs.existsSync(path.join(viewer, FOLDER)));
  assert.ok(!fs.existsSync(path.join(viewer, STATE_FILE)));
});

test('--uninstall takes back exactly what it added', () => {
  const viewer = fakeViewer();
  run([viewer]);
  const { code, out } = run([viewer, '--uninstall']);
  assert.equal(code, 0, out);
  assert.equal(read(viewer, 'platform/app/pluginConfig.json'), PLUGIN);
  assert.equal(read(viewer, 'platform/app/package.json'), APP);
  assert.equal(read(viewer, '.gitignore'), IGNORE);
  assert.equal(read(viewer, 'pnpm-workspace.yaml'), WORKSPACE);
  assert.ok(!fs.existsSync(path.join(viewer, FOLDER)));
  assert.ok(!fs.existsSync(path.join(viewer, STATE_FILE)));
  assert.match(run([viewer, '--uninstall']).out, /Nothing to take back/);
});

test('--uninstall puts back the version of a client library the viewer already had', () => {
  const viewer = fakeViewer();
  const app = JSON.parse(APP);
  app.dependencies['@hartren/auth'] = '0.0.1';
  fs.writeFileSync(path.join(viewer, 'platform/app/package.json'), JSON.stringify(app, null, 2) + '\n');
  run([viewer]);
  run([viewer, '--uninstall']);
  const after = JSON.parse(read(viewer, 'platform/app/package.json'));
  assert.equal(after.dependencies['@hartren/auth'], '0.0.1', 'it was there before the install');
  assert.ok(!('@hartren/assistant-js' in after.dependencies));
});

test('--link links the clone, and links its @ohif packages to the viewer\'s; --uninstall removes only the links', () => {
  const viewer = fakeViewerWithPackages();
  const clone = fakeClone();
  const { code, out } = run([viewer, '--link'], clone);
  assert.equal(code, 0, out);
  assert.doesNotMatch(out, /Note: /);
  const target = path.join(viewer, FOLDER);
  assert.ok(fs.lstatSync(target).isSymbolicLink());
  assert.equal(fs.realpathSync(target), fs.realpathSync(clone));
  for (const [name, dir] of Object.entries(OHIF_PACKAGES)) {
    const linkPath = path.join(clone, 'node_modules', ...name.split('/'));
    assert.ok(fs.lstatSync(linkPath).isSymbolicLink(), `${name} is linked`);
    assert.equal(fs.realpathSync(linkPath), fs.realpathSync(path.join(viewer, dir)));
  }
  const again = run([viewer, '--link'], clone);
  assert.match(again.out, /Already installed/);
  assert.doesNotMatch(again.out, /Link |Add |Set /, 'linked once');

  const { code: undone, out: undoneOut } = run([viewer, '--uninstall'], clone);
  assert.equal(undone, 0, undoneOut);
  assert.ok(!fs.existsSync(target));
  assert.ok(!fs.existsSync(path.join(clone, 'node_modules')), 'the links, and the folders that held only them, are gone');
  for (const dir of Object.values(OHIF_PACKAGES)) {
    assert.ok(fs.existsSync(path.join(viewer, dir, 'package.json')), `the viewer's ${dir} is untouched`);
  }
  assert.ok(fs.existsSync(path.join(clone, 'modes/ohif-reporting-mode/package.json')), 'the clone itself is untouched');
});

test('--link puts back a missing @ohif link on a re-run, and keeps other node_modules content on --uninstall', () => {
  const viewer = fakeViewerWithPackages();
  const clone = fakeClone();
  assert.equal(run([viewer, '--link'], clone).code, 0);
  fs.unlinkSync(path.join(clone, 'node_modules/@ohif/ui'));
  fs.writeFileSync(path.join(clone, 'node_modules/keep.txt'), 'mine');
  const again = run([viewer, '--link'], clone);
  assert.match(again.out, /Link @ohif\/ui in /);
  assert.ok(fs.lstatSync(path.join(clone, 'node_modules/@ohif/ui')).isSymbolicLink());
  run([viewer, '--uninstall'], clone);
  assert.ok(!fs.existsSync(path.join(clone, 'node_modules/@ohif')));
  assert.equal(fs.readFileSync(path.join(clone, 'node_modules/keep.txt'), 'utf8'), 'mine');
});

test('--uninstall removes only recorded links inside the clone\'s node_modules/@ohif/', () => {
  const viewer = fakeViewerWithPackages();
  const clone = fakeClone();
  assert.equal(run([viewer, '--link'], clone).code, 0);
  // A record that also names a link elsewhere (edited by hand, or from another clone).
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'elsewhere-'));
  temps.push(elsewhere);
  const foreign = path.join(elsewhere, 'core');
  fs.symlinkSync(path.join(viewer, 'platform/core'), foreign, 'dir');
  const nested = path.join(clone, 'node_modules/@ohif/core/../../other');
  const statePath = path.join(viewer, STATE_FILE);
  const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  state.ohifLinks.push(foreign, nested);
  fs.writeFileSync(statePath, JSON.stringify(state));

  const { code, out } = run([viewer, '--uninstall'], clone);
  assert.equal(code, 0, out);
  assert.match(out, /Note: .*lists .*elsewhere-.*core.*not in .*Left alone\./);
  assert.ok(fs.lstatSync(foreign).isSymbolicLink(), 'the link outside the clone is left');
  assert.ok(!fs.existsSync(path.join(clone, 'node_modules/@ohif')), 'the clone\'s own links are removed');
  assert.ok(fs.existsSync(path.join(viewer, 'platform/core/package.json')));
});

test('--link refuses a clone already linked into another viewer, and a viewer without an @ohif package', () => {
  const first = fakeViewerWithPackages();
  const second = fakeViewerWithPackages();
  const clone = fakeClone();
  assert.equal(run([first, '--link'], clone).code, 0);
  const { code, out } = run([second, '--link'], clone);
  assert.equal(code, 1);
  assert.match(out, /already exists and is not a link to this viewer's @ohif\/core.*run --uninstall there first/);
  assert.ok(!fs.existsSync(path.join(second, FOLDER)), 'nothing was changed in the second viewer');

  const bare = fakeViewer();
  const other = fakeClone();
  const refused = run([bare, '--link'], other);
  assert.equal(refused.code, 1);
  assert.match(refused.out, /@ohif\/core is not a package of the viewer/);
});

test('--uninstall from the copy inside the viewer is refused, so the copy never stays behind without its record', () => {
  const viewer = fakeViewer();
  const clone = fakeClone();
  fs.mkdirSync(path.join(clone, 'scripts'));
  assert.equal(run([viewer], clone).code, 0);
  const copy = path.join(viewer, FOLDER);
  const { code, out } = run([viewer, '--uninstall'], copy);
  assert.equal(code, 1);
  assert.match(out, /Run --uninstall from your clone/);
  assert.ok(fs.existsSync(path.join(viewer, STATE_FILE)), 'the record stays');
  assert.match(read(viewer, '.gitignore'), new RegExp(`/${FOLDER}/`), 'the .gitignore line stays');
  assert.equal(run([viewer, '--uninstall'], clone).code, 0);
  assert.ok(!fs.existsSync(copy));
});

test('cloned into the viewer root: nothing is copied, and --uninstall leaves the clone alone', () => {
  const viewer = fakeViewer();
  // Stands in for `git clone` into the viewer root: the repository is already at <viewer>/hartren-ohif-extensions.
  fs.symlinkSync(REPO, path.join(viewer, FOLDER), 'dir');
  const { code, out } = run([viewer]);
  assert.equal(code, 0, out);
  assert.doesNotMatch(out, /Copy this repository|Link /);
  run([viewer, '--uninstall']);
  assert.ok(fs.existsSync(path.join(viewer, FOLDER)));
});

test('accepts any OHIF 3.x from 3.13 up without --force', () => {
  for (const version of ['3.13.0', '3.13.9', '3.14.0', '3.20.1']) {
    const viewer = fakeViewer({ version });
    const result = run([viewer]);
    assert.equal(result.code, 0, `${version}: ${result.out}`);
    assert.match(result.out, new RegExp(`OHIF ${version.replaceAll('.', '\\.')}`));
  }
});

test('pluginConfig entries carry no "version", on OHIF 3.13 and 3.14, and an older install loses it on re-run', () => {
  for (const version of ['3.13.9', '3.14.0']) {
    const viewer = fakeViewer({ version });
    const { code, out } = run([viewer]);
    assert.equal(code, 0, version + ': ' + out);
    const config = plugin(viewer);
    const ours = [...config.extensions, ...config.modes].filter(entry => entry.packageName.startsWith('@hartren/'));
    assert.equal(ours.length, 3);
    for (const entry of ours) assert.ok(!('version' in entry), version + ': ' + JSON.stringify(entry));
  }

  // An install made by the older installer, which wrote "version" into each entry.
  const viewer = fakeViewer({ version: '3.14.0' });
  run([viewer]);
  const old = plugin(viewer);
  for (const entry of [...old.extensions, ...old.modes]) {
    if (entry.packageName.startsWith('@hartren/')) entry.version = '0.2.0';
  }
  fs.writeFileSync(path.join(viewer, 'platform/app/pluginConfig.json'), JSON.stringify(old, null, 2) + '\n');
  const again = run([viewer]);
  assert.equal(again.code, 0, again.out);
  const updated = plugin(viewer);
  for (const entry of [...updated.extensions, ...updated.modes]) {
    if (entry.packageName.startsWith('@hartren/')) assert.ok(!('version' in entry), JSON.stringify(entry));
  }
  assert.deepEqual(updated.extensions[1], { packageName: '@ohif/extension-cornerstone', version: '3.0.0' }, "OHIF's own entries stay");
  run([viewer, '--uninstall']);
  assert.ok(!JSON.stringify(plugin(viewer)).includes('@hartren/'), 'uninstall still removes the rewritten entries');
});

test('isSupportedOhif: 3.13 up to, not including, 4.0', () => {
  for (const ok of ['3.13', '3.13.9', '3.14.0', '3.14.0-beta.2', '3.99.0']) assert.equal(isSupportedOhif(ok), true, ok);
  for (const no of ['3.12.4', '3.9.0', '2.20.0', '4.0.0', '4.1.0', '', undefined, 'unknown']) assert.equal(isSupportedOhif(no), false, String(no));
});

test('refuses a folder it did not make, another OHIF version (unless --force), and a folder that is not a viewer', () => {
  const viewer = fakeViewer();
  fs.mkdirSync(path.join(viewer, FOLDER));
  const taken = run([viewer]);
  assert.equal(taken.code, 1);
  assert.match(taken.out, /already exists and was not made by this installer/);

  const old = fakeViewer({ version: '3.12.4' });
  const refused = run([old]);
  assert.equal(refused.code, 1);
  assert.match(refused.out, /OHIF 3\.12\.4.*OHIF 3\.13 or a newer 3\.x.*--force/);
  assert.equal(read(old, 'platform/app/pluginConfig.json'), PLUGIN, 'nothing written');
  assert.equal(run([old, '--force']).code, 0);

  const next = fakeViewer({ version: '4.0.0' });
  const refusedNext = run([next]);
  assert.equal(refusedNext.code, 1);
  assert.match(refusedNext.out, /OHIF 4\.0\.0.*not 4\.0 or later.*--force/);
  assert.equal(read(next, 'platform/app/pluginConfig.json'), PLUGIN, 'nothing written');
  assert.equal(run([next, '--force']).code, 0);

  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'not-ohif-'));
  temps.push(empty);
  const notViewer = run([empty]);
  assert.equal(notViewer.code, 1);
  assert.match(notViewer.out, /not an OHIF viewer checkout/);
  assert.equal(run([]).code, 2, 'no viewer path is a usage error');
});

test('--uninstall leaves pluginConfig entries it did not add, and puts back one it changed', () => {
  const viewer = fakeViewer();
  const config = JSON.parse(PLUGIN);
  const handMade = { packageName: '@hartren/ohif-assistant-extension', default: false, version: '0.2.0', directory: `./${FOLDER}/extensions/ohif-assistant-extension` };
  const elsewhere = { packageName: '@hartren/ohif-reporting-mode', version: '0.0.9', directory: './my-fork/modes/ohif-reporting-mode' };
  config.extensions.push(handMade);
  config.modes.push(elsewhere);
  const before = JSON.stringify(config, null, 2) + '\n';
  fs.writeFileSync(path.join(viewer, 'platform/app/pluginConfig.json'), before);
  run([viewer]);
  assert.equal(plugin(viewer).modes.at(-1).directory, `./${FOLDER}/modes/ohif-reporting-mode`);
  const { out } = run([viewer, '--uninstall']);
  assert.doesNotMatch(out, /Remove @hartren\/ohif-assistant-extension/, 'it was there before the install');
  assert.equal(read(viewer, 'platform/app/pluginConfig.json'), before);
});

/** Turns the install record into one an older installer wrote: no `plugins` and no `copyFiles`. */
function makeLegacyState(viewer) {
  const file = path.join(viewer, STATE_FILE);
  const { plugins, copyFiles, ...old } = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.ok(plugins && copyFiles);
  fs.writeFileSync(file, JSON.stringify(old, null, 2) + '\n');
}

test('--uninstall of an install made by an older installer removes only its own entries, and says so', () => {
  const viewer = fakeViewer();
  const config = JSON.parse(PLUGIN);
  const elsewhere = { packageName: '@hartren/ohif-reporting-mode', version: '0.0.9', directory: './my-fork/modes/ohif-reporting-mode' };
  run([viewer]);
  makeLegacyState(viewer);
  // A hand-made entry for the same package that points somewhere else is not the installer's.
  const installed = plugin(viewer);
  installed.modes.push(elsewhere);
  fs.writeFileSync(path.join(viewer, 'platform/app/pluginConfig.json'), JSON.stringify(installed, null, 2) + '\n');

  const dry = run([viewer, '--uninstall', '--dry-run']);
  assert.match(dry.out, /Note: \.hartren-install\.json was written by an older installer/);
  assert.match(dry.out, /Would: Remove @hartren\/ohif-assistant-extension/);

  const { code, out } = run([viewer, '--uninstall']);
  assert.equal(code, 0, out);
  config.modes.push(elsewhere);
  assert.deepEqual(plugin(viewer), config, 'its three entries are gone; the other one stays');
  assert.equal(read(viewer, 'platform/app/package.json'), APP);
  assert.ok(!fs.existsSync(path.join(viewer, FOLDER)));
});

test('re-running over an install made by an older installer records its entries for a later --uninstall', () => {
  const viewer = fakeViewer();
  run([viewer]);
  makeLegacyState(viewer);
  const again = run([viewer]);
  assert.equal(again.code, 0, again.out);
  assert.match(again.out, /Note: .*older installer/);
  const state = JSON.parse(read(viewer, STATE_FILE));
  assert.deepEqual(state.plugins.map(p => p.packageName).sort(), ['@hartren/ohif-assistant-extension', '@hartren/ohif-reporting-extension', '@hartren/ohif-reporting-mode']);
  assert.ok(state.copyFiles, 'the refresh records the copy, so the next run checks for local edits');
  assert.doesNotMatch(run([viewer]).out, /older installer/);
  run([viewer, '--uninstall']);
  assert.equal(read(viewer, 'platform/app/pluginConfig.json'), PLUGIN);
});

test('a copy with local edits is not refreshed or deleted without --force', () => {
  const viewer = fakeViewer();
  run([viewer]);
  const edited = path.join(viewer, FOLDER, 'modes/ohif-reporting-mode/README.md');
  fs.appendFileSync(edited, '\nmy note\n');
  const refresh = run([viewer]);
  assert.equal(refresh.code, 1);
  assert.match(refresh.out, /has local edits \(modes\/ohif-reporting-mode\/README\.md\)/);
  assert.match(fs.readFileSync(edited, 'utf8'), /my note/, 'kept');
  const remove = run([viewer, '--uninstall']);
  assert.equal(remove.code, 1);
  assert.ok(fs.existsSync(edited), 'not deleted');
  assert.equal(run([viewer, '--force']).code, 0);
  assert.doesNotMatch(fs.readFileSync(edited, 'utf8'), /my note/, '--force refreshes the copy');
  fs.writeFileSync(path.join(viewer, FOLDER, 'mine.txt'), 'new file');
  assert.equal(run([viewer, '--uninstall']).code, 1, 'an added file counts too');
  assert.equal(run([viewer, '--uninstall', '--force']).code, 0);
  assert.ok(!fs.existsSync(path.join(viewer, FOLDER)));
});

test('pnpm-workspace.yaml: keeps its style, keeps globs it did not add, and needs a packages list', () => {
  // Quoted items, CRLF and a comment in the list: the added lines match, and --uninstall restores the bytes.
  const viewer = fakeViewer();
  const styled = "# workspace\r\npackages:\r\n  # OHIF\r\n  - 'platform/*'\r\n  - 'extensions/*'\r\n\r\nnodeLinker: hoisted\r\n";
  fs.writeFileSync(path.join(viewer, 'pnpm-workspace.yaml'), styled);
  run([viewer]);
  assert.match(read(viewer, 'pnpm-workspace.yaml'), new RegExp(`  - 'extensions/\\*'\r\n  - '${FOLDER}/extensions/\\*'\r\n  - '${FOLDER}/modes/\\*'\r\n\r\nnodeLinker`));
  run([viewer, '--uninstall']);
  assert.equal(read(viewer, 'pnpm-workspace.yaml'), styled);

  // A glob already there (added by hand) is neither added again nor removed.
  const own = fakeViewer();
  const handMade = WORKSPACE.replace('  - modes/*\n', `  - modes/*\n  - ${WORKSPACE_GLOBS[1]}\n`);
  fs.writeFileSync(path.join(own, 'pnpm-workspace.yaml'), handMade);
  assert.match(run([own]).out, new RegExp(`Add ${FOLDER}/extensions/\\* to the packages`));
  run([own, '--uninstall']);
  assert.equal(read(own, 'pnpm-workspace.yaml'), handMade);

  const flow = fakeViewer();
  const flowText = "packages: ['platform/*', 'extensions/*', 'modes/*']\nnodeLinker: hoisted\n";
  fs.writeFileSync(path.join(flow, 'pnpm-workspace.yaml'), flowText);
  const flowRun = run([flow]);
  assert.equal(flowRun.code, 1);
  assert.match(flowRun.out, /flow list \(packages: \[\.\.\.\]\).*block list/);
  assert.equal(read(flow, 'pnpm-workspace.yaml'), flowText, 'not changed');
  assert.equal(read(flow, 'platform/app/pluginConfig.json'), PLUGIN, 'nothing written');

  const none = fakeViewer();
  fs.rmSync(path.join(none, 'pnpm-workspace.yaml'));
  const refused = run([none]);
  assert.equal(refused.code, 1);
  assert.match(refused.out, /has no packages list/);
  assert.equal(read(none, 'platform/app/pluginConfig.json'), PLUGIN, 'nothing written');
});

test('the install record lists each workspace glob and each plugin entry once', () => {
  const viewer = fakeViewer();
  run([viewer]);
  const file = path.join(viewer, STATE_FILE);
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  // A record with repeats (a hand edit, or an interrupted run), and a glob taken out of the workspace by hand.
  state.workspace = [...state.workspace, WORKSPACE_GLOBS[1]];
  state.plugins = [...state.plugins, state.plugins[0]];
  fs.writeFileSync(file, JSON.stringify(state, null, 2) + '\n');
  fs.writeFileSync(path.join(viewer, 'pnpm-workspace.yaml'), read(viewer, 'pnpm-workspace.yaml').replace(`  - ${WORKSPACE_GLOBS[1]}\n`, ''));
  assert.match(run([viewer]).out, new RegExp(`Add ${FOLDER}/modes/\\* to the packages`));
  const after = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(after.workspace, WORKSPACE_GLOBS);
  assert.equal(after.plugins.length, 3);
  run([viewer, '--uninstall']);
  assert.equal(read(viewer, 'pnpm-workspace.yaml'), WORKSPACE);
  assert.equal(read(viewer, 'platform/app/pluginConfig.json'), PLUGIN);
});

test('a viewer inside this repository is refused with a clear message', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'hartren-repo-'));
  temps.push(repo);
  for (const dir of ['extensions/ohif-assistant-extension', 'extensions/ohif-reporting-extension', 'modes/ohif-reporting-mode']) {
    fs.mkdirSync(path.join(repo, dir), { recursive: true });
    fs.copyFileSync(path.join(REPO, dir, 'package.json'), path.join(repo, dir, 'package.json'));
  }
  const viewer = path.join(repo, 'OHIF');
  fs.cpSync(fakeViewer(), viewer, { recursive: true });
  const { code, out } = run([viewer], repo);
  assert.equal(code, 1);
  assert.match(out, /is inside this repository/);
  assert.ok(!fs.existsSync(path.join(viewer, FOLDER)));
});

test('install.sh runs the same installer', { skip: process.platform === 'win32' }, () => {
  const viewer = fakeViewer();
  const out = execFileSync('sh', [path.join(REPO, 'scripts/install.sh'), viewer, '--dry-run'], { encoding: 'utf8' });
  assert.match(out, /Would: Copy this repository/);
});

test('every @ohif package our code imports is a bounded OHIF 3.13 peer, resolved from the viewer workspace', () => {
  const dirs = ['extensions/ohif-assistant-extension', 'extensions/ohif-reporting-extension', 'modes/ohif-reporting-mode'];
  for (const dir of dirs) {
    const manifest = JSON.parse(fs.readFileSync(path.join(REPO, dir, 'package.json'), 'utf8'));
    const imported = new Set();
    const walk = folder => {
      for (const name of fs.readdirSync(folder)) {
        const file = path.join(folder, name);
        if (fs.statSync(file).isDirectory()) walk(file);
        else if (/\.(jsx?|tsx?)$/.test(name)) {
          for (const [, pkg] of fs.readFileSync(file, 'utf8').matchAll(/(?:from\s+|import\s*\(\s*|require\(\s*)['"](@ohif\/[\w-]+)/g)) imported.add(pkg);
        }
      }
    };
    walk(path.join(REPO, dir, 'src'));
    for (const pkg of imported) {
      assert.equal(manifest.peerDependencies?.[pkg], '>=3.13.0 <3.15.0', `${dir} imports ${pkg}`);
    }
    for (const [pkg, range] of Object.entries(manifest.peerDependencies ?? {})) {
      if (pkg.startsWith('@ohif/')) assert.equal(range, '>=3.13.0 <3.15.0', `${dir}: ${pkg} is the supported OHIF 3.13 and 3.14 line`);
    }
  }
});

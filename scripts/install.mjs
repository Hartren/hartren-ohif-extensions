#!/usr/bin/env node
/**
 * Adds the Hartren Assistant and Reporting extensions and the Reporting Viewer mode to an OHIF 3.x
 * viewer checkout (3.13 or newer), on macOS, Linux and Windows. It does what the README's manual install does:
 *
 *   1. puts this repository in the viewer root as `hartren-ohif-extensions/` (a copy, or a link with --link)
 *   2. adds the two extensions and the mode to `platform/app/pluginConfig.json`
 *   3. adds the Hartren client libraries to `platform/app/package.json`
 *   4. adds `/hartren-ohif-extensions/` (and its own `/.hartren-install.json`) to the viewer's `.gitignore`
 *   5. adds `hartren-ohif-extensions/extensions/*` and `hartren-ohif-extensions/modes/*` to the `packages`
 *      of the viewer's `pnpm-workspace.yaml`, so they are workspace packages like OHIF's own extensions
 *      and their `@ohif/extension-default/src/...` imports resolve the same way
 *   6. with --link only: links each `@ohif/*` package our packages name, in this folder's
 *      `node_modules/@ohif/`, to the viewer's own package (pnpm does not do it through a link)
 *
 * It is safe to run again: a step already done is left as it is. `--dry-run` only says what it would
 * change, and `--uninstall` takes back what an earlier run added. It writes no settings, keys or URLs:
 * the viewer's app config stays yours (see the README, Configuration).
 *
 *   node scripts/install.mjs <path-to-ohif-viewer> [--dry-run] [--uninstall] [--link] [--force]
 *
 * Plain Node.js, no packages to install. The wrappers install.sh (macOS, Linux) and install.ps1
 * (Windows) run this file.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const FOLDER = 'hartren-ohif-extensions';
/** The oldest OHIF this installs on without --force. Any newer 3.x is accepted; 4.0 and up are not. */
export const SUPPORTED_OHIF = '3.13';
const SUPPORTED_RANGE = `${SUPPORTED_OHIF} or a newer 3.x`;

/** True for OHIF 3.13 up to, not including, 4.0. An unreadable version is not supported. */
export function isSupportedOhif(version) {
  const match = /^(\d+)\.(\d+)/.exec(String(version ?? ''));
  if (!match) return false;
  const [major, minor] = [Number(match[1]), Number(match[2])];
  const [minMajor, minMinor] = SUPPORTED_OHIF.split('.').map(Number);
  return major === minMajor && minor >= minMinor;
}

/** Written in the viewer root: what this installer added, so --uninstall removes only that. */
export const STATE_FILE = '.hartren-install.json';
/** The lines this installer adds to the viewer's .gitignore: the folder, and the state file. */
const GITIGNORE_LINES = [`/${FOLDER}/`, `/${STATE_FILE}`];
/** Folders of this repository the viewer compiles, with their pluginConfig section. */
const PACKAGES = [
  { section: 'extensions', dir: 'extensions/ohif-assistant-extension', extra: { default: false } },
  { section: 'extensions', dir: 'extensions/ohif-reporting-extension', extra: { default: false } },
  { section: 'modes', dir: 'modes/ohif-reporting-mode', extra: {} },
];
/** The client libraries the viewer app needs, at the versions the Assistant extension pins. */
const CLIENT_LIBRARIES = ['@hartren/assistant-js', '@hartren/auth'];
/** The viewer's pnpm workspace gets these, so our packages resolve @ohif/* as OHIF's own extensions do. */
export const WORKSPACE_GLOBS = [`${FOLDER}/extensions/*`, `${FOLDER}/modes/*`];
/** What a copy leaves out. */
const SKIPPED = new Set(['.git', 'node_modules', 'dist', '.cache', '.DS_Store']);

const USAGE = `Adds the Hartren Assistant, Reporting and Reporting Viewer to an OHIF ${SUPPORTED_RANGE} viewer.

Usage: node scripts/install.mjs <path-to-ohif-viewer> [options]

Options:
  --dry-run    Say what would change, change nothing.
  --uninstall  Take back what an earlier run added.
  --link       Link this folder into the viewer instead of copying it (a junction on Windows),
               so changes here show in the viewer. Keep this folder where it is while it is linked.
  --force      Run on an OHIF version older than ${SUPPORTED_OHIF} or 4.0 and up, and replace or
               delete a copy that has local edits.
  --help       Show this text.`;

export class InstallError extends Error {}

const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));

/** The file's own indent and final newline, so a rewrite changes only what it must. */
function writeJsonLike(file, original, value) {
  const indent = /^[ \t]+(?=")/m.exec(original)?.[0] ?? '  ';
  const text = JSON.stringify(value, null, indent) + (original.endsWith('\n') ? '\n' : '');
  fs.writeFileSync(file, text);
}

const samePath = (a, b) => {
  try {
    return fs.realpathSync(a) === fs.realpathSync(b);
  } catch {
    return false;
  }
};

/** The viewer's OHIF version, from version.txt or the app's package.json. */
export function ohifVersion(viewer) {
  const versionFile = path.join(viewer, 'version.txt');
  if (fs.existsSync(versionFile)) {
    return fs.readFileSync(versionFile, 'utf8').trim();
  }
  return String(readJson(path.join(viewer, 'platform', 'app', 'package.json')).version ?? '').trim();
}

/** The package name and version of each folder, and the client library versions, read from this repository. */
export function repositoryPackages(repo) {
  const packages = PACKAGES.map(({ section, dir, extra }) => {
    const manifest = readJson(path.join(repo, dir, 'package.json'));
    return { section, dir, packageName: manifest.name, version: manifest.version, extra };
  });
  const assistant = readJson(path.join(repo, 'extensions', 'ohif-assistant-extension', 'package.json'));
  const libraries = CLIENT_LIBRARIES.map(name => {
    const version = assistant.dependencies?.[name];
    if (!version) {
      throw new InstallError(`${name} is missing from extensions/ohif-assistant-extension/package.json.`);
    }
    return { name, version };
  });
  return { packages, libraries };
}

/**
 * With --link, pnpm does not install the linked packages as workspace packages, and the viewer build
 * follows the link to this folder's real path, so `@ohif/*` imports (including deep ones such as
 * `@ohif/extension-default/src/...`) are looked up from here. Each `@ohif/*` package our packages
 * name gets a link in this folder's node_modules to the viewer's own copy of it.
 */
export function ohifPeerLinks(repo, viewer) {
  const wanted = new Set();
  for (const { dir } of PACKAGES) {
    const manifest = readJson(path.join(repo, dir, 'package.json'));
    for (const field of ['peerDependencies', 'dependencies']) {
      Object.keys(manifest[field] ?? {}).filter(name => name.startsWith('@ohif/')).forEach(name => wanted.add(name));
    }
  }
  const inViewer = new Map();
  for (const group of ['platform', 'extensions', 'modes']) {
    const base = path.join(viewer, group);
    if (!fs.existsSync(base)) continue;
    for (const name of fs.readdirSync(base).sort()) {
      const manifest = path.join(base, name, 'package.json');
      if (!fs.existsSync(manifest)) continue;
      try {
        const packageName = readJson(manifest).name;
        if (typeof packageName === 'string' && !inViewer.has(packageName)) inViewer.set(packageName, path.join(base, name));
      } catch {
        // not a package
      }
    }
  }
  return [...wanted].sort().map(name => {
    const target = inViewer.get(name);
    if (!target) {
      throw new InstallError(`${name} is not a package of the viewer at ${viewer}, so --link cannot point this repository at it.`);
    }
    return { name, link: path.join(repo, 'node_modules', ...name.split('/')), target };
  });
}

const linkType = () => (process.platform === 'win32' ? 'junction' : 'dir');

function viewerPaths(viewer) {
  const app = path.join(viewer, 'platform', 'app');
  return {
    app,
    pluginConfig: path.join(app, 'pluginConfig.json'),
    appPackage: path.join(app, 'package.json'),
    gitignore: path.join(viewer, '.gitignore'),
    workspace: path.join(viewer, 'pnpm-workspace.yaml'),
    target: path.join(viewer, FOLDER),
    state: path.join(viewer, STATE_FILE),
  };
}

function readState(file) {
  try {
    return readJson(file);
  } catch {
    return { placed: null, libraries: [], gitignore: [], plugins: [] };
  }
}

// No "version": OHIF 3.14 checks pluginConfig.json against a schema that rejects it, and OHIF 3.13
// never reads it. An entry an older installer wrote with "version" differs from this one, so the
// next install rewrites it without "version".
const pluginEntry = pkg => ({
  packageName: pkg.packageName,
  ...pkg.extra,
  directory: `./${FOLDER}/${pkg.dir}`,
});

/** Every file a copy holds (SKIPPED left out), as relative path -> SHA-256, to spot local edits later. */
function fileHashes(dir) {
  const out = {};
  const walk = current => {
    for (const name of fs.readdirSync(current).sort()) {
      if (SKIPPED.has(name)) continue;
      const file = path.join(current, name);
      const stat = fs.lstatSync(file);
      if (stat.isDirectory()) walk(file);
      else if (stat.isFile()) out[path.relative(dir, file).split(path.sep).join('/')] = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    }
  };
  walk(dir);
  return out;
}

/** Files of the copy that differ from what the installer wrote (changed, added or deleted). */
function editedFiles(target, recorded) {
  if (!recorded) return [];
  const now = fileHashes(target);
  const names = new Set([...Object.keys(now), ...Object.keys(recorded)]);
  return [...names].filter(name => now[name] !== recorded[name]).sort();
}

function refuseEdits(target, edited, action) {
  const shown = edited.slice(0, 5).join(', ') + (edited.length > 5 ? `, and ${edited.length - 5} more` : '');
  throw new InstallError(
    `${target} has local edits (${shown}). ${action} would lose them. Copy them back to this repository first, or run again with --force to ${action.toLowerCase()} anyway.`
  );
}

/**
 * An install record from an older installer has no `plugins` list. Its pluginConfig entries are taken to
 * be the ones for this repository's packages that point into the copy (./<FOLDER>/<dir>), as that
 * installer wrote them, and treated as added by it. Any other entry is left alone.
 */
const isLegacyState = (file, state) => fs.existsSync(file) && !!state.placed && !Array.isArray(state.plugins);

/** One entry per section and package, the first kept. */
const uniquePlugins = list => list.filter((p, i) => list.findIndex(q => q.section === p.section && q.packageName === p.packageName) === i);

function legacyPlugins(plugin, packages) {
  return packages
    .filter(pkg => Array.isArray(plugin[pkg.section]) && plugin[pkg.section].some(entry => entry?.packageName === pkg.packageName && entry?.directory === `./${FOLDER}/${pkg.dir}`))
    .map(pkg => ({ section: pkg.section, packageName: pkg.packageName, previous: null }));
}

const LEGACY_NOTE =
  `${STATE_FILE} was written by an older installer that did not record its pluginConfig entries. Only the entries for this repository's packages that point at ./${FOLDER}/ are treated as its own.`;

/**
 * The top-level `packages:` list of a pnpm-workspace.yaml, read as text so a rewrite touches only the
 * lines it adds: the globs, the index after the last item, and that item's indent and quote.
 */
function workspacePackages(text) {
  const lines = text.split('\n');
  const start = lines.findIndex(line => /^packages:\s*(#.*)?\r?$/.test(line));
  if (start === -1) return null;
  const globs = [];
  let end = start + 1;
  let indent = '  ';
  let quote = '';
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i].replace(/\r$/, '');
    const item = /^(\s+)-\s+(['"]?)(.*?)\2\s*(#.*)?$/.exec(line);
    if (item) {
      globs.push(item[3]);
      [indent, quote] = [item[1], item[2]];
      end = i + 1;
    } else if (line.trim() !== '' && !/^\s+#/.test(line)) {
      break;
    }
  }
  const eol = lines[start].endsWith('\r') ? '\r' : '';
  return { lines, globs, end, itemLine: glob => `${indent}- ${quote}${glob}${quote}${eol}` };
}

const isInside = (child, parent) => {
  const relative = path.relative(parent, child);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
};

const isSorted = keys => keys.every((key, i) => i === 0 || keys[i - 1] <= key);

/** Same keys and values, in any order. */
const sameEntry = (a, b) => {
  const keys = Object.keys(a ?? {});
  return keys.length === Object.keys(b ?? {}).length && keys.every(key => JSON.stringify(a[key]) === JSON.stringify(b?.[key]));
};

/**
 * The changes an install needs, each with a line saying what it does and how to do it. A step that is
 * already done is not listed, so running it again lists nothing.
 */
export function planInstall({ repo, viewer, link = false, force = false }) {
  const paths = viewerPaths(viewer);
  const { packages, libraries } = repositoryPackages(repo);
  const state = readState(paths.state);
  const changes = [];
  const nextState = {
    ...state,
    libraries: [...(state.libraries ?? [])],
    gitignore: [...(Array.isArray(state.gitignore) ? state.gitignore : [])],
    plugins: uniquePlugins(Array.isArray(state.plugins) ? state.plugins : []),
  };

  // 1. This repository in the viewer root.
  const realRepo = fs.realpathSync(repo);
  const realViewer = fs.existsSync(viewer) ? fs.realpathSync(viewer) : path.resolve(viewer);
  if (!samePath(repo, paths.target) && (samePath(repo, viewer) || isInside(realViewer, realRepo))) {
    throw new InstallError(
      `The viewer folder ${viewer} is inside this repository (${repo}), so the copy would go into itself. Clone this repository outside the viewer, or into ${paths.target}, and run the installer from there.`
    );
  }
  if (samePath(repo, paths.target)) {
    // Already there: cloned into the viewer, or linked by an earlier run.
  } else if (fs.existsSync(paths.target) || isLink(paths.target)) {
    if (state.placed !== 'copy') {
      throw new InstallError(
        `${paths.target} already exists and was not made by this installer. Remove it, or run the installer from that folder.`
      );
    }
    if (link) {
      throw new InstallError(`${paths.target} is a copy from an earlier run. Run --uninstall first to link instead.`);
    }
    const edited = editedFiles(paths.target, state.copyFiles);
    if (edited.length && !force) refuseEdits(paths.target, edited, 'Refreshing the copy');
    const source = fileHashes(repo);
    if (edited.length || JSON.stringify(source) !== JSON.stringify(state.copyFiles ?? null)) {
      changes.push({ say: `Refresh the copy in ${paths.target} from ${repo}`, run: () => copyRepository(repo, paths.target) });
      nextState.copyFiles = source;
    }
  } else if (link) {
    changes.push({ say: `Link ${paths.target} to ${repo}`, run: () => fs.symlinkSync(repo, paths.target, linkType()) });
    nextState.placed = 'link';
  } else {
    changes.push({ say: `Copy this repository to ${paths.target}`, run: () => copyRepository(repo, paths.target) });
    nextState.placed = 'copy';
    nextState.copyFiles = fileHashes(repo);
  }

  // 1b. Linked: this folder's node_modules/@ohif/* point at the viewer's packages.
  if (link || (state.placed === 'link' && samePath(repo, paths.target))) {
    const recordedLinks = Array.isArray(state.ohifLinks) ? state.ohifLinks : [];
    const links = ohifPeerLinks(repo, viewer);
    const toMake = [];
    for (const { name, link: linkPath, target } of links) {
      if (isLink(linkPath) && samePath(linkPath, target)) continue;
      if (fs.existsSync(linkPath) || isLink(linkPath)) {
        throw new InstallError(
          `${linkPath} already exists and is not a link to this viewer's ${name} (${target}). If this folder is linked into another viewer, run --uninstall there first; otherwise remove it and run again.`
        );
      }
      toMake.push({ name, linkPath, target });
    }
    if (toMake.length) {
      changes.push({
        say: `Link ${toMake.map(({ name }) => name).join(', ')} in ${path.join(repo, 'node_modules')} to the viewer's packages`,
        run: () => {
          for (const { linkPath, target } of toMake) {
            fs.mkdirSync(path.dirname(linkPath), { recursive: true });
            fs.symlinkSync(target, linkPath, linkType());
          }
        },
      });
    }
    nextState.ohifLinks = [...new Set([...recordedLinks, ...links.map(({ link: linkPath }) => linkPath)])];
  }

  // 2. pluginConfig.json entries.
  const pluginText = fs.readFileSync(paths.pluginConfig, 'utf8');
  const plugin = JSON.parse(pluginText);
  if (isLegacyState(paths.state, state)) {
    nextState.plugins = uniquePlugins(legacyPlugins(plugin, packages));
    changes.push({ say: null, note: LEGACY_NOTE });
  }
  let pluginChanged = false;
  for (const pkg of packages) {
    const list = Array.isArray(plugin[pkg.section]) ? plugin[pkg.section] : (plugin[pkg.section] = []);
    const wanted = pluginEntry(pkg);
    const index = list.findIndex(entry => entry?.packageName === pkg.packageName);
    // What the entry was before (null: none), so --uninstall removes only what this installer added.
    if ((index === -1 || !sameEntry(list[index], wanted)) && !nextState.plugins.some(p => p.section === pkg.section && p.packageName === pkg.packageName)) {
      nextState.plugins.push({ section: pkg.section, packageName: pkg.packageName, previous: index === -1 ? null : list[index] });
    }
    if (index === -1) {
      list.push(wanted);
      changes.push({ say: `Add ${pkg.packageName} to ${pkg.section} in platform/app/pluginConfig.json` });
      pluginChanged = true;
    } else if (!sameEntry(list[index], wanted)) {
      list[index] = wanted;
      changes.push({ say: `Point ${pkg.packageName} in platform/app/pluginConfig.json at ./${FOLDER}/${pkg.dir}` });
      pluginChanged = true;
    }
  }
  if (pluginChanged) {
    changes.push({ say: null, run: () => writeJsonLike(paths.pluginConfig, pluginText, plugin) });
  }

  // 3. Client libraries in the viewer app.
  const appText = fs.readFileSync(paths.appPackage, 'utf8');
  const app = JSON.parse(appText);
  app.dependencies = app.dependencies ?? {};
  const wasSorted = isSorted(Object.keys(app.dependencies));
  let appChanged = false;
  for (const { name, version } of libraries) {
    if (app.dependencies[name] === version) {
      continue;
    }
    changes.push({ say: `Set ${name} ${version} in platform/app/package.json dependencies` });
    // The version it had before (null: none), so --uninstall puts it back.
    if (!nextState.libraries.some(entry => entry.name === name)) {
      nextState.libraries.push({ name, previous: app.dependencies[name] ?? null });
    }
    app.dependencies[name] = version;
    appChanged = true;
  }
  if (appChanged) {
    if (wasSorted) {
      // Keep an alphabetical dependency list alphabetical, as pnpm and npm write it.
      app.dependencies = Object.fromEntries(Object.entries(app.dependencies).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    }
    changes.push({ say: null, run: () => writeJsonLike(paths.appPackage, appText, app) });
  }

  // 4. .gitignore: the folder and the state file, unless already ignored in some spelling.
  const ignore = fs.existsSync(paths.gitignore) ? fs.readFileSync(paths.gitignore, 'utf8') : '';
  const present = new Set(ignore.split(/\r?\n/).map(line => line.trim().replace(/^\//, '').replace(/\/$/, '')));
  const missing = GITIGNORE_LINES.filter(line => !present.has(line.replace(/^\//, '').replace(/\/$/, '')));
  if (missing.length) {
    changes.push({
      say: `Add ${missing.join(' and ')} to .gitignore`,
      run: () => fs.writeFileSync(paths.gitignore, ignore + (ignore && !ignore.endsWith('\n') ? '\n' : '') + missing.map(line => `${line}\n`).join('')),
    });
    nextState.gitignore.push(...missing.filter(line => !nextState.gitignore.includes(line)));
  }

  // 5. pnpm-workspace.yaml: our packages join the viewer's workspace.
  const workspaceText = fs.existsSync(paths.workspace) ? fs.readFileSync(paths.workspace, 'utf8') : null;
  const workspace = workspaceText === null ? null : workspacePackages(workspaceText);
  if (workspaceText !== null && /^packages:\s*\[/m.test(workspaceText)) {
    throw new InstallError(
      `${paths.workspace} writes packages as a flow list (packages: [...]), which this installer does not edit. Write it as a block list, one "  - <glob>" line per item under "packages:", then run again.`
    );
  }
  if (!workspace) {
    throw new InstallError(
      `${paths.workspace} has no packages list. Add ${WORKSPACE_GLOBS.join(' and ')} to the viewer's pnpm workspace packages, then run again.`
    );
  }
  const missingGlobs = WORKSPACE_GLOBS.filter(glob => !workspace.globs.includes(glob));
  if (missingGlobs.length) {
    changes.push({
      say: `Add ${missingGlobs.join(' and ')} to the packages in pnpm-workspace.yaml`,
      run: () => {
        const lines = [...workspace.lines];
        lines.splice(workspace.end, 0, ...missingGlobs.map(workspace.itemLine));
        fs.writeFileSync(paths.workspace, lines.join('\n'));
      },
    });
    nextState.workspace = [...new Set([...(Array.isArray(state.workspace) ? state.workspace : []), ...missingGlobs])];
  }

  if (changes.length) {
    changes.push({ say: null, run: () => fs.writeFileSync(paths.state, JSON.stringify(nextState, null, 2) + '\n') });
  }
  return changes;
}

/** The changes --uninstall needs: only what this installer added. */
export function planUninstall({ repo, viewer, force = false }) {
  const paths = viewerPaths(viewer);
  const state = readState(paths.state);
  const changes = [];

  // Run from the copy inside the viewer, the copy would stay behind while its record goes.
  if (state.placed === 'copy' && samePath(repo, paths.target)) {
    throw new InstallError(
      `This is the copy the installer put in ${paths.target}. Run --uninstall from your clone of this repository instead, so the copy is removed too.`
    );
  }

  // Only the entries this installer recorded: removed if it added them, put back if it changed them.
  const legacy = isLegacyState(paths.state, state) && fs.existsSync(paths.pluginConfig);
  const pluginText = fs.existsSync(paths.pluginConfig) ? fs.readFileSync(paths.pluginConfig, 'utf8') : null;
  const recorded = legacy
    ? uniquePlugins(legacyPlugins(JSON.parse(pluginText), repositoryPackages(repo).packages))
    : Array.isArray(state.plugins) ? state.plugins : [];
  if (legacy) changes.push({ say: null, note: LEGACY_NOTE });
  if (recorded.length && pluginText !== null) {
    const plugin = JSON.parse(pluginText);
    let changed = false;
    for (const { section, packageName, previous } of recorded) {
      const list = plugin[section];
      if (!Array.isArray(list)) continue;
      const index = list.findIndex(entry => entry?.packageName === packageName);
      if (index === -1) continue;
      if (previous === null) {
        list.splice(index, 1);
        changes.push({ say: `Remove ${packageName} from platform/app/pluginConfig.json` });
      } else {
        list[index] = previous;
        changes.push({ say: `Put ${packageName} in platform/app/pluginConfig.json back as it was` });
      }
      changed = true;
    }
    if (changed) changes.push({ say: null, run: () => writeJsonLike(paths.pluginConfig, pluginText, plugin) });
  }

  const libraries = Array.isArray(state.libraries) ? state.libraries : [];
  if (libraries.length && fs.existsSync(paths.appPackage)) {
    const appText = fs.readFileSync(paths.appPackage, 'utf8');
    const app = JSON.parse(appText);
    app.dependencies = app.dependencies ?? {};
    const said = libraries.map(({ name, previous }) => {
      if (previous === null) {
        delete app.dependencies[name];
        return `remove ${name}`;
      }
      app.dependencies[name] = previous;
      return `put ${name} back to ${previous}`;
    });
    changes.push({ say: `In platform/app/package.json: ${said.join(', ')}`, run: () => writeJsonLike(paths.appPackage, appText, app) });
  }

  const addedGlobs = Array.isArray(state.workspace) ? state.workspace : [];
  if (addedGlobs.length && fs.existsSync(paths.workspace)) {
    const text = fs.readFileSync(paths.workspace, 'utf8');
    const workspace = workspacePackages(text);
    if (workspace) {
      const start = workspace.lines.findIndex(line => /^packages:/.test(line));
      const lines = workspace.lines.filter((line, i) => {
        if (i <= start || i >= workspace.end) return true;
        const item = /^\s+-\s+(['"]?)(.*?)\1\s*(#.*)?\r?$/.exec(line);
        return !(item && addedGlobs.includes(item[2]));
      });
      if (lines.length !== workspace.lines.length) {
        changes.push({ say: `Remove ${addedGlobs.join(' and ')} from the packages in pnpm-workspace.yaml`, run: () => fs.writeFileSync(paths.workspace, lines.join('\n')) });
      }
    }
  }

  const addedLines = Array.isArray(state.gitignore) ? state.gitignore : [];
  if (addedLines.length && fs.existsSync(paths.gitignore)) {
    const ignore = fs.readFileSync(paths.gitignore, 'utf8');
    const lines = ignore.split('\n');
    const kept = lines.filter(line => !addedLines.includes(line.replace(/\r$/, '')));
    if (kept.length !== lines.length) {
      changes.push({ say: `Remove ${addedLines.join(' and ')} from .gitignore`, run: () => fs.writeFileSync(paths.gitignore, kept.join('\n')) });
    }
  }

  // Only links directly in this repository's node_modules/@ohif/ are ours to remove; anything else the
  // record names (an edited or foreign record) is left alone and reported.
  const ownLinkFolder = path.join(repo, 'node_modules', '@ohif');
  const recordedLinks = (Array.isArray(state.ohifLinks) ? state.ohifLinks : []).filter(l => typeof l === 'string');
  const isOwnLink = linkPath =>
    path.isAbsolute(linkPath) &&
    path.basename(linkPath) !== '..' &&
    (path.dirname(path.resolve(linkPath)) === path.resolve(ownLinkFolder) || samePath(path.dirname(linkPath), ownLinkFolder));
  const foreignLinks = recordedLinks.filter(linkPath => !isOwnLink(linkPath));
  if (foreignLinks.length) {
    changes.push({
      say: null,
      note: `${STATE_FILE} lists ${foreignLinks.join(', ')}, which ${foreignLinks.length === 1 ? 'is' : 'are'} not in ${ownLinkFolder}. Left alone.`,
    });
  }
  const ohifLinks = recordedLinks.filter(isOwnLink).filter(isLink);
  if (ohifLinks.length) {
    changes.push({
      say: `Remove the links to the viewer's packages in ${path.dirname(path.dirname(ohifLinks[0]))}`,
      run: () => {
        ohifLinks.forEach(removeLink);
        // Then the folders they were in, only if nothing else is left there.
        const folders = [...new Set(ohifLinks.map(linkPath => path.dirname(linkPath)))];
        for (const folder of [...folders, ...new Set(folders.map(folder => path.dirname(folder)))]) {
          removeEmptyFolder(folder);
        }
      },
    });
  }

  if (state.placed === 'link' && isLink(paths.target)) {
    changes.push({ say: `Remove the link ${paths.target}`, run: () => removeLink(paths.target) });
  } else if (state.placed === 'copy' && fs.existsSync(paths.target) && !samePath(repo, paths.target)) {
    const edited = editedFiles(paths.target, state.copyFiles);
    if (edited.length && !force) refuseEdits(paths.target, edited, 'Deleting the copy');
    changes.push({ say: `Delete the copy ${paths.target}`, run: () => fs.rmSync(paths.target, { recursive: true, force: true }) });
  }

  if (fs.existsSync(paths.state)) {
    changes.push({ say: null, run: () => fs.rmSync(paths.state, { force: true }) });
  }
  return changes;
}

function isLink(file) {
  try {
    return fs.lstatSync(file).isSymbolicLink();
  } catch {
    return false;
  }
}

/** A link or junction goes, never what it points at. */
function removeLink(file) {
  if (process.platform === 'win32') {
    fs.rmdirSync(file);
  } else {
    fs.unlinkSync(file);
  }
}

/** Removes a folder only when it is empty (never what is inside it). */
function removeEmptyFolder(folder) {
  try {
    if (!isLink(folder) && fs.readdirSync(folder).length === 0) fs.rmdirSync(folder);
  } catch {
    // gone already, or not empty
  }
}

function copyRepository(repo, target) {
  fs.rmSync(target, { recursive: true, force: true });
  fs.cpSync(repo, target, {
    recursive: true,
    filter: source => !SKIPPED.has(path.basename(source)),
  });
}

/** Checks the viewer folder and its OHIF version. */
export function checkViewer(viewer, { force = false } = {}) {
  const { pluginConfig, appPackage } = viewerPaths(viewer);
  if (!fs.existsSync(pluginConfig) || !fs.existsSync(appPackage)) {
    throw new InstallError(`${viewer} is not an OHIF viewer checkout: platform/app/pluginConfig.json was not found.`);
  }
  const version = ohifVersion(viewer);
  if (!isSupportedOhif(version) && !force) {
    throw new InstallError(
      `This viewer is OHIF ${version || 'of an unknown version'}. These packages are for OHIF ${SUPPORTED_RANGE} (not 4.0 or later). Use --force to install anyway.`
    );
  }
  return version;
}

/**
 * True when the viewer's pnpm refuses packages younger than minimumReleaseAge (OHIF 3.13 sets 2 days)
 * and has no exclusion for @hartren. Reported, never changed: that setting is the viewer owner's call.
 */
export function releaseAgeMayRefuse(viewer) {
  const file = path.join(viewer, 'pnpm-workspace.yaml');
  if (!fs.existsSync(file)) return false;
  const text = fs.readFileSync(file, 'utf8');
  return /^minimumReleaseAge:\s*[1-9]/m.test(text) && !/['"]?@hartren\/\*?['"]?/.test(text);
}

export function nextSteps(viewer) {
  const releaseAge = releaseAgeMayRefuse(viewer)
    ? [
        "     If pnpm refuses a new @hartren version (published less than 2 days ago), add '@hartren/*'",
        '     to minimumReleaseAgeExclude in pnpm-workspace.yaml and run it again.',
      ]
    : [];
  return [
    'Next:',
    `  1. cd "${viewer}"`,
    '  2. pnpm install --no-frozen-lockfile',
    ...releaseAge,
    '  3. pnpm start',
    '     No Hartren settings are needed. To change one, see examples/hartren.config.sample.js',
    '     and the README (Configuration).',
    '  4. Open http://localhost:3000/hartren?StudyInstanceUIDs=<uid>, or pick Reporting Viewer in the study list,',
    '     and choose Sign in with Hartren.',
  ].join('\n');
}

export function main(argv = process.argv.slice(2), { log = console.log, repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..') } = {}) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        'dry-run': { type: 'boolean', default: false },
        uninstall: { type: 'boolean', default: false },
        link: { type: 'boolean', default: false },
        force: { type: 'boolean', default: false },
        help: { type: 'boolean', default: false },
      },
    });
  } catch (error) {
    log(`${error.message}\n\n${USAGE}`);
    return 2;
  }
  const { values, positionals } = parsed;
  if (values.help) {
    log(USAGE);
    return 0;
  }
  if (positionals.length !== 1) {
    log(USAGE);
    return 2;
  }
  const viewer = path.resolve(positionals[0]);
  try {
    if (Number(process.versions.node.split('.')[0]) < 24) {
      log(`Note: OHIF ${SUPPORTED_OHIF} and newer need Node.js 24 or newer to build; this is Node.js ${process.versions.node}.`);
    }
    if (!values.uninstall) {
      const version = checkViewer(viewer, { force: values.force });
      log(`OHIF ${version} at ${viewer}`);
    }
    const changes = values.uninstall
      ? planUninstall({ repo, viewer, force: values.force })
      : planInstall({ repo, viewer, link: values.link, force: values.force });
    for (const change of changes) {
      if (change.note) log(`Note: ${change.note}`);
    }
    const said = changes.filter(change => change.say);
    if (!said.length) {
      log(values.uninstall ? 'Nothing to take back.' : 'Already installed. Nothing to change.');
    }
    for (const change of said) {
      log(`${values['dry-run'] ? 'Would: ' : ''}${change.say}`);
    }
    if (values['dry-run']) {
      return 0;
    }
    changes.forEach(change => change.run?.());
    if (!values.uninstall) {
      log(`\n${nextSteps(viewer)}`);
    } else if (said.length) {
      log(
        '\nDone. Run pnpm install --no-frozen-lockfile in the viewer to update its lockfile. In a git checkout of the viewer,\n' +
          'git checkout -- pnpm-lock.yaml and pnpm install put back the lockfile you had.'
      );
    }
    return 0;
  } catch (error) {
    if (error instanceof InstallError) {
      log(`Error: ${error.message}`);
      return 1;
    }
    throw error;
  }
}

if (process.argv[1] && samePath(process.argv[1], fileURLToPath(import.meta.url))) {
  process.exitCode = main();
}

#!/usr/bin/env node
/**
 * Builds the three Hartren OHIF packages for npm:
 *   extensions/ohif-assistant-extension  -> dist/umd/ohif-assistant-extension/index.umd.js (CSS bundled in)
 *   extensions/ohif-reporting-extension  -> dist/umd/ohif-reporting-extension/index.umd.js (CSS bundled in)
 *   modes/ohif-reporting-mode            -> dist/umd/ohif-reporting-mode/index.umd.js
 *
 * Run from the repository root after installing the build tools:
 *   npm ci --prefix ci
 *   npm run build --prefix ci
 *
 * Each package is built from a clean dist/. The build fails if webpack reports an error, if a
 * bundle is missing, if any source map (.map) is written, if a separate .css file is written
 * (consumers load only index.umd.js), or if a bundle that should carry the extension CSS does not.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');
const ciDir = path.join(repoRoot, 'ci');
const requireFromCi = createRequire(path.join(ciDir, 'package.json'));

const PACKAGES = [
  'extensions/ohif-assistant-extension',
  'extensions/ohif-reporting-extension',
  'modes/ohif-reporting-mode',
];

// CSS selectors that must appear inside each package's index.umd.js.
const REQUIRED_CSS = {
  'extensions/ohif-assistant-extension': ['.htrn-popup-signin', '.htrn-aw'],
  'extensions/ohif-reporting-extension': ['.rpt-body'],
  'modes/ohif-reporting-mode': [],
};

function fail(message) {
  console.error(`build-packages: ${message}`);
  process.exit(1);
}

let webpack;
try {
  webpack = requireFromCi('webpack');
} catch {
  fail('webpack is not installed. Run "npm ci --prefix ci" first.');
}

process.env.NODE_ENV = 'production';

function listFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? listFiles(full) : [full];
  });
}

function runWebpack(config) {
  return new Promise((resolve, reject) => {
    const compiler = webpack(config);
    compiler.run((error, stats) => {
      compiler.close(() => {
        if (error) reject(error);
        else resolve(stats);
      });
    });
  });
}

for (const rel of PACKAGES) {
  const packageDir = path.join(repoRoot, rel);
  const pkg = JSON.parse(fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8'));
  fs.rmSync(path.join(packageDir, 'dist'), { recursive: true, force: true });
  console.log(`\n== ${pkg.name}@${pkg.version}`);
  process.env.HARTREN_PACKAGE_DIR = packageDir;
  const configPath = path.join(here, 'webpack.config.cjs');
  delete requireFromCi.cache?.[configPath];
  const config = requireFromCi(configPath);
  let stats;
  try {
    stats = await runWebpack(config);
  } catch (error) {
    fail(`${pkg.name}: ${error.message}`);
  }
  const info = stats.toJson({ all: false, errors: true, warnings: true, assets: true });
  for (const warning of info.warnings || []) {
    console.warn(`   warning: ${warning.message.split('\n').slice(0, 3).join(' ')}`);
  }
  if (stats.hasErrors()) {
    for (const error of info.errors || []) console.error(error.message);
    fail(`${pkg.name}: webpack reported errors`);
  }

  const mainFile = path.join(packageDir, pkg.main);
  if (!fs.existsSync(mainFile)) fail(`${pkg.name}: ${pkg.main} was not written`);
  const cssFiles = listFiles(path.join(packageDir, 'dist')).filter(file => file.endsWith('.css'));
  if (cssFiles.length) fail(`${pkg.name}: separate CSS written, but consumers load only ${pkg.main}: ${cssFiles.map(f => path.relative(packageDir, f)).join(', ')}`);
  const bundle = fs.readFileSync(mainFile, 'utf8');
  const missingCss = (REQUIRED_CSS[rel] || []).filter(selector => !bundle.includes(selector));
  if (missingCss.length) fail(`${pkg.name}: ${pkg.main} does not contain the extension CSS (${missingCss.join(', ')})`);
  const maps = listFiles(path.join(packageDir, 'dist')).filter(file => file.endsWith('.map'));
  if (maps.length) fail(`${pkg.name}: source maps written: ${maps.map(f => path.relative(packageDir, f)).join(', ')}`);
  for (const file of listFiles(path.join(packageDir, 'dist'))) {
    console.log(`   ${path.relative(packageDir, file)}  ${(fs.statSync(file).size / 1024).toFixed(1)} KiB`);
  }
}
console.log('\nAll packages built.');

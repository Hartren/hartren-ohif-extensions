// Fails when any extension or mode source uses a name that is not defined or imported (TS2304 / TS2552),
// for example a missing import. The extensions are compiled by the OHIF viewer build, whose packages are
// not installed here, so errors about missing modules or OHIF types are expected and ignored; only
// undefined names fail. Names OHIF declares globally are listed in GLOBALS.
const ts = require('typescript');
const path = require('path');

const GLOBALS = new Set(['withAppTypes']);
const UNDEFINED_NAME = new Set([2304, 2552]);

const configPath = path.join(__dirname, 'tsconfig.extensions.json');
const config = ts.readConfigFile(configPath, ts.sys.readFile);
if (config.error) {
  console.error(ts.flattenDiagnosticMessageText(config.error.messageText, '\n'));
  process.exit(1);
}
const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, path.dirname(configPath));
if (parsed.errors && parsed.errors.length) {
  for (const err of parsed.errors) {
    console.error(ts.flattenDiagnosticMessageText(err.messageText, '\n'));
  }
  process.exit(1);
}
if (!parsed.fileNames.length) {
  console.error(`No source files resolved from ${configPath}.`);
  process.exit(1);
}

const program = ts.createProgram(parsed.fileNames, parsed.options);
const diagnostics = ts.getPreEmitDiagnostics(program);

const problems = diagnostics.filter(d => {
  if (!UNDEFINED_NAME.has(d.code) || !d.file) return false;
  const message = ts.flattenDiagnosticMessageText(d.messageText, '\n');
  const name = /Cannot find name '([^']+)'/.exec(message);
  return !(name && GLOBALS.has(name[1]));
});

const checked = parsed.fileNames.length;
if (problems.length) {
  for (const d of problems) {
    const { line, character } = d.file.getLineAndCharacterOfPosition(d.start);
    console.error(`${path.relative(process.cwd(), d.file.fileName)}(${line + 1},${character + 1}): ${ts.flattenDiagnosticMessageText(d.messageText, '\n')}`);
  }
  console.error(`Undefined names: ${problems.length} (checked ${checked} files).`);
  process.exit(1);
}
console.log(`No undefined names (checked ${checked} files).`);

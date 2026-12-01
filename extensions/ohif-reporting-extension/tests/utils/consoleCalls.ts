import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

/**
 * Source check for console calls that could leak report text, transcripts, server responses or
 * token-bearing URLs. Error objects and their messages must never be logged; only a fixed label
 * (errorLabel) or a status code is. Used by logSafety.test.ts.
 */

const SOURCE_EXTENSIONS = /\.(ts|tsx|js|jsx)$/;
const COMMON_ERROR_NAMES = ['error', 'err', 'e', 'ex', 'exc', 'exception', 'reason', 'cause', 'failure'];

export function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return SOURCE_EXTENSIONS.test(name) ? [path] : [];
  });
}

/** Removes block and line comments, keeping strings intact enough for the call scan below. */
export function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

/** Every console.<method>(...) call, with its balanced argument list. */
export function consoleCalls(text: string): string[] {
  const calls: string[] = [];
  const start = /console\s*\.\s*(log|info|debug|warn|error|trace|dir|table)\s*\(/g;
  let match: RegExpExecArray | null;
  while ((match = start.exec(text))) {
    let depth = 0;
    let quote: string | null = null;
    let end = match.index + match[0].length - 1;
    for (; end < text.length; end++) {
      const ch = text[end];
      if (quote) {
        if (ch === '\\') end++;
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === "'" || ch === '"') quote = ch;
      else if (ch === '(') depth++;
      else if (ch === ')' && --depth === 0) break;
    }
    calls.push(text.slice(match.index, end + 1));
  }
  return calls;
}

/** Names bound by catch clauses and promise .catch handlers in this file, plus the usual ones. */
export function errorNames(text: string): string[] {
  const names = new Set(COMMON_ERROR_NAMES);
  for (const m of text.matchAll(/\bcatch\s*\(\s*([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
  for (const m of text.matchAll(/\.catch\(\s*(?:async\s*)?\(?\s*([A-Za-z_$][\w$]*)\s*\)?\s*=>/g)) names.add(m[1]);
  return [...names];
}

/** Why a console call is unsafe, or null when it only logs fixed text, labels or status codes. */
export function unsafeReason(call: string, names: string[]): string | null {
  // errorLabel(x) is the sanctioned form; drop it before looking for raw errors.
  const text = call.replace(/errorLabel\([^()]*\)/g, '__label__');
  if (/\.(message|stack)\b/.test(text)) return 'logs an error message or stack';
  // Required-field labels (refusals and the on-screen check) go to the user, never to a log.
  if (/\b(missingFields|emptyRequiredFields|emptyRequiredFieldList)\b/.test(text)) return 'logs required-field labels';
  if (/\b(String|JSON\.stringify)\(\s*[A-Za-z_$]/.test(text) && names.some(n => new RegExp(`\\b(String|JSON\\.stringify)\\(\\s*${n}\\b`).test(text))) {
    return 'stringifies an error';
  }
  for (const n of names) {
    if (new RegExp(`(^|[(,+])\\s*${n}\\s*($|[),+])`).test(text.replace(/^console\s*\.\s*\w+\s*/, ''))) return `logs raw ${n}`;
    if (new RegExp(`\\$\\{\\s*${n}\\b`).test(text)) return `interpolates ${n} in a template`;
    if (new RegExp(`\\b${n}\\s*\\.\\s*(response|body|data|toString)\\b`).test(text)) return `logs a field of ${n}`;
  }
  if (/(^|[(,+])\s*[A-Za-z_$][\w$]*(Error|Err)\s*($|[),+])/.test(text.replace(/^console\s*\.\s*\w+\s*/, ''))) return 'logs a raw *Error value';
  return null;
}

/** Unsafe console calls under a source folder, as "file: reason: call". */
export function unsafeConsoleCalls(srcDir: string): string[] {
  return sourceFiles(srcDir).flatMap(file => {
    const text = stripComments(readFileSync(file, 'utf8'));
    const names = errorNames(text);
    return consoleCalls(text)
      .map(call => ({ call, reason: unsafeReason(call, names) }))
      .filter(x => x.reason)
      .map(x => `${relative(srcDir, file)}: ${x.reason}: ${x.call.replace(/\s+/g, ' ').slice(0, 120)}`);
  });
}

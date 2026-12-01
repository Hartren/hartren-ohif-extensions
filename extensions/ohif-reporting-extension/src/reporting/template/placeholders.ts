import { escapeHtml } from '../editor/sanitizeHtml';

/**
 * Template placeholders:
 *   {{D:<tag path>}}   a value of the open study, e.g. {{D:PatientID}} or {{D:PatientName.Alphabetic}}
 *   {{U:<field path>}} a value from the user's own data (GET /userData/), e.g. {{U:Radiologist.Name}}
 *   {{DateTime.Now}}   the current date and time, `YYYY-MM-DD HH:mm:ss`
 *
 * A placeholder that cannot be resolved is left exactly as written.
 */
export interface PlaceholderSources {
  /** Looks a DICOM tag path up in the open study. */
  getDicomValue?: (path: string) => string | undefined;
  /** Looks a user-defined value up. */
  getUserValue?: (path: string) => unknown;
  now?: () => Date;
}

const PLACEHOLDER = /{{(.*?)}}/g;

const pad = (n: number) => String(n).padStart(2, '0');

export function formatNow(date: Date): string {
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  );
}

/** Reads a dotted path out of a nested object; arrays are searched for the first item that has the key. */
export function readPath(root: any, path: string): string | undefined {
  if (root === null || root === undefined) {
    return undefined;
  }
  let current: any = root;
  for (const key of path.split('.')) {
    if (Array.isArray(current)) {
      const found = current.find(item => item && item[key] !== undefined);
      if (!found) {
        return '';
      }
      current = found[key];
    } else if (current && typeof current === 'object' && key in current) {
      current = current[key];
    } else {
      return '';
    }
  }
  if (current === null || current === undefined || typeof current === 'object') {
    return '';
  }
  return String(current);
}

/** Looks a dotted path up in the user's data. Arrays use their first item, as the user data lists do. */
export function readUserPath(values: unknown, path: string): string | undefined {
  let current: any = values;
  for (const key of path.split('.')) {
    if (Array.isArray(current)) {
      current = current[0];
    }
    if (current && current[key] !== undefined && current[key] !== null && current[key] !== '') {
      current = current[key];
    } else {
      return undefined;
    }
  }
  return typeof current === 'string' || typeof current === 'number' ? String(current) : undefined;
}

export function resolvePlaceholders(html: string, sources: PlaceholderSources): string {
  return html.replace(PLACEHOLDER, (placeholder, inner: string) => {
    const lowered = placeholder.toLowerCase();
    let value: string | undefined;

    if (lowered.startsWith('{{d:')) {
      const path = inner.slice(2).trim();
      value = path && sources.getDicomValue ? sources.getDicomValue(path) : undefined;
    } else if (lowered.startsWith('{{u:')) {
      const path = inner.slice(2).trim();
      value = path && sources.getUserValue ? (sources.getUserValue(path) as string | undefined) : undefined;
    } else if (lowered === '{{datetime.now}}') {
      value = formatNow((sources.now ?? (() => new Date()))());
    }

    return value ? escapeHtml(value) : placeholder;
  });
}

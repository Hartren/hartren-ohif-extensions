import { DEFAULT_HARTREN_API_URL } from './hartrenDefaults';

export type HartrenApiConfig = {
  hartrenApiUrl?: unknown;
  ohifBaseUrl?: unknown;
  /** `{ apiUrl, clientId }` for "Sign in with Hartren". */
  hartren?: { apiUrl?: unknown; reportApiUrl?: unknown } | null;
};

function trimBase(value: unknown): string {
  return typeof value === 'string' ? value.trim().replace(/\/+$/, '') : '';
}

/**
 * Hartren API base URL for the Assistant and Reporting: `hartrenApiUrl`, then `hartren.apiUrl`
 * (the sign-in config), then the Hartren API. Never empty, so no request goes to the viewer's own
 * origin by accident.
 */
export function resolveHartrenApiUrl(config: HartrenApiConfig | null | undefined): string {
  return trimBase(config?.hartrenApiUrl) || trimBase(config?.hartren?.apiUrl) || DEFAULT_HARTREN_API_URL;
}

/** Report API base: `ohifBaseUrl` when set (advanced), else the same base as everything else. */
export function resolveHartrenReportApiUrl(config: HartrenApiConfig | null | undefined): string {
  return trimBase(config?.hartren?.reportApiUrl) || trimBase(config?.ohifBaseUrl) || resolveHartrenApiUrl(config);
}

/**
 * The viewer's refreshing auth client (`window.hartrenViewerAuthClient`), used for
 * /api/sessions, Assistant and the speech WebSocket token. Prefers this over a static
 * localStorage token so a 401 can refresh once and retry.
 */

export const SESSION_EXPIRED_MESSAGE = 'Your session expired. Sign in again.';

export class SessionExpiredError extends Error {
  readonly code = 'session-expired';
  constructor(message = SESSION_EXPIRED_MESSAGE) {
    super(message);
    this.name = 'SessionExpiredError';
  }
}

export function isSessionExpiredError(error: unknown): boolean {
  return (
    error instanceof SessionExpiredError ||
    (error instanceof Error && error.name === 'SessionExpiredError')
  );
}

export type ViewerAuthClient = {
  getAccessToken(): Promise<string | null>;
  handleUnauthorized(rejectedToken?: string | null): Promise<string | null>;
  fetch(input: string, init?: RequestInit): Promise<Response>;
};

/**
 * The production-safe client from the Hartren viewer, or the dev-only full `window.hartrenAuth` instance when
 * the client is missing. Null when the viewer has not installed either.
 */
export function getViewerAuthClient(win: Window = window): ViewerAuthClient | null {
  const fromWindow = win as Window & {
    hartrenViewerAuthClient?: Partial<ViewerAuthClient>;
    hartrenAuth?: Partial<ViewerAuthClient>;
  };
  const client = fromWindow.hartrenViewerAuthClient ?? fromWindow.hartrenAuth;
  if (
    client &&
    typeof client.getAccessToken === 'function' &&
    typeof client.handleUnauthorized === 'function' &&
    typeof client.fetch === 'function'
  ) {
    return client as ViewerAuthClient;
  }
  return null;
}

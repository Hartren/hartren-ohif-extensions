/**
 * A failed call to the report API, with a title and messages that can be shown to the user as they
 * are. A failed request is always thrown as this error: it is never returned as if it were data.
 */
/** The API's code when Prelim or Sign is refused for empty required fields. */
export const REQUIRED_FIELDS_EMPTY = 'required-fields-empty';

export class ReportApiError extends Error {
  constructor(
    message: string,
    /** HTTP status, or undefined when the server could not be reached. */
    public readonly status: number | undefined,
    public readonly title: string,
    public readonly messages: string[],
    /** The server's machine-readable reason (`too_large`, `no_text_layer`, ...), when it sent one. */
    public readonly code?: string,
    /** True when the body was `application/problem+json`. */
    public readonly problemJson?: boolean,
    /** Prelim or Sign refused for empty required fields: their labels. */
    public readonly missingFields?: string[]
  ) {
    super(message);
    this.name = 'ReportApiError';
  }

  /** The report is signed (or being signed twice): the server refuses the change. */
  get isConflict(): boolean {
    return this.status === 409 && !this.isRequiredFieldsEmpty;
  }

  /** Prelim or Sign was refused because required fields are empty: the report is not signed. */
  get isRequiredFieldsEmpty(): boolean {
    return (
      this.status === 409 &&
      (this.code === REQUIRED_FIELDS_EMPTY || this.code === 'required_fields_empty' || Array.isArray(this.missingFields))
    );
  }

  static unreachable(): ReportApiError {
    const message = 'Could not reach the server. Check your connection and try again.';
    return new ReportApiError(message, undefined, 'Connection problem', [message]);
  }

  static timedOut(): ReportApiError {
    const message = 'The server did not answer in time. Please try again.';
    return new ReportApiError(message, undefined, 'Connection problem', [message]);
  }

  static async fromResponse(response: Response): Promise<ReportApiError> {
    let text = '';
    try {
      text = await response.text();
    } catch {
      // unreadable body: the status text is used below
    }

    let body: any = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }

    const status = response.status;
    const messages: string[] = body?.errors
      ? (Object.values(body.errors).flat() as string[]).filter(Boolean)
      : [];
    if (!messages.length && typeof body?.detail === 'string' && body.detail) {
      messages.push(body.detail);
    }
    if (!messages.length && typeof body?.error_description === 'string' && body.error_description) {
      messages.push(body.error_description);
    }
    if (!messages.length && typeof body?.message === 'string' && body.message) {
      messages.push(body.message);
    }
    if (!messages.length && body === null && text) {
      // The server's own sentence ("A signed report cannot be changed.", "The letter is too large to
      // save."). Anything long or not plain text is an error page and is not shown.
      const contentType = response.headers?.get?.('content-type') ?? '';
      const sentence = text.trim();
      if (/^text\/plain/i.test(contentType) && sentence.length > 0 && sentence.length <= 300) {
        messages.push(sentence);
      }
    }
    if (!messages.length) {
      messages.push(
        status === 401
          ? 'Your sign-in has expired. Please sign in again.'
          : status >= 500
            ? 'Something went wrong. Your report is still here, try again.'
            : `The server answered ${status}.`
      );
    }

    const fallbackTitle =
      status === 401
        ? 'Not signed in'
        : status === 403
          ? 'Not allowed'
          : status === 404
            ? 'Report not found'
            : status === 409
              ? 'The report cannot be changed'
              : status === 413
                ? 'Too large'
                : status >= 500
                  ? 'Something went wrong'
                  : 'The report could not be generated';

    const code =
      typeof body?.error === 'string' && body.error
        ? body.error
        : typeof body?.code === 'string' && body.code
          ? body.code
          : undefined;
    const problemJson = /application\/problem\+json/i.test(response.headers?.get?.('content-type') ?? '');
    // Only the labels (template words) of a required-fields refusal are read, capped.
    const missingFields =
      status === 409 && Array.isArray(body?.missingFields)
        ? body.missingFields.map((label: unknown) => String(label)).slice(0, 50)
        : undefined;
    return new ReportApiError(messages[0], status, body?.title || fallbackTitle, messages, code, problemJson, missingFields);
  }
}

/** Turns anything thrown into something the dialog can show. */
export function toFailure(error: unknown, fallbackTitle: string): { title: string; messages: string[] } {
  if (error instanceof ReportApiError) {
    return { title: error.title || fallbackTitle, messages: error.messages };
  }
  const message = (error as any)?.message || 'Unknown error';
  return { title: fallbackTitle, messages: [message] };
}

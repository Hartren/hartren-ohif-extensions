/**
 * A fixed label for an error, safe to log. Error messages here can carry report text, transcripts,
 * server responses or token-bearing URLs, so only the error's class name (e.g. "TypeError") is
 * ever logged, and only when it looks like one; anything else is "error".
 */
export function errorLabel(error: unknown): string {
    const name = (error as { name?: unknown } | null)?.name;
    return typeof name === 'string' && /^[A-Za-z]{0,40}Error$/.test(name) ? name : 'error';
}

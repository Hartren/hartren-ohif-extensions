/**
 * A user bubble as published on USER_MESSAGE: plain text (typed text, audio upload), or, for a
 * spoken turn, the text with the turn's id so a clearLast resend can find its own bubble.
 */
export type UserMessagePayload = string | { text: string; turnId: number };

/** The text and, for a spoken turn, the turn id of a USER_MESSAGE payload. */
export function userMessageOf(payload: unknown): { text: string; turnId?: number } {
    if (typeof payload === 'string') {
        return { text: payload };
    }
    const value = payload as { text?: unknown; turnId?: unknown } | null | undefined;
    const text = typeof value?.text === 'string' ? value.text : '';
    return typeof value?.turnId === 'number' ? { text, turnId: value.turnId } : { text };
}

/** A resent spoken turn: the bubble of turn `turnId`, which read `previous`, now reads `text`. */
export type UserMessageRevision = { turnId?: number; previous?: string; text: string };

/**
 * A spoken turn resent with clearLast: the user bubble of `revision.turnId` now reads
 * `revision.text`, and keeps that turn id. A bubble without the id (restored from an older saved
 * chat) is found by its text, the latest one first. With no such bubble (it was never shown
 * here), the text is added as a new user bubble. Returns a new array; the input is not changed.
 */
export function reviseUserBubble<T extends { content?: unknown; sender?: string; turnId?: number }>(
    messages: T[],
    revision: { turnId?: unknown; previous?: unknown },
    text: string
): T[] {
    const turnId = typeof revision?.turnId === 'number' ? revision.turnId : undefined;
    const prior = typeof revision?.previous === 'string' ? revision.previous.trim() : '';
    const byTurn = turnId === undefined ? -1 : findLastIndex(messages, m => m?.sender === 'user' && m.turnId === turnId);
    const at = byTurn >= 0 || !prior
        ? byTurn
        : findLastIndex(messages, m => m?.sender === 'user' && m.turnId === undefined && typeof m.content === 'string' && m.content.trim() === prior);
    const revised = { content: text, sender: 'user', ...(turnId === undefined ? {} : { turnId }) };
    if (at < 0) {
        return [...messages, revised as T];
    }
    const next = messages.slice();
    next[at] = { ...messages[at], ...revised };
    return next;
}

function findLastIndex<T>(items: T[], match: (item: T) => boolean): number {
    for (let at = items.length - 1; at >= 0; at -= 1) {
        if (match(items[at])) {
            return at;
        }
    }
    return -1;
}

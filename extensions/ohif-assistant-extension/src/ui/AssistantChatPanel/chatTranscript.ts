/** Plain text of each user bubble, spaces collapsed (uploads and other elements have none). */
const userTexts = (bubbles: ReadonlyArray<{ sender: string; content: unknown }>) =>
  bubbles
    .filter(m => m.sender === 'user' && typeof m.content === 'string')
    .map(m => (m.content as string).replace(/\s+/g, ' ').trim())
    .filter(text => text.length > 0);

/**
 * True when `server` has a user turn that `shown` does not: its user texts are not all found in
 * `shown`'s, in the same order. A server turn may be several shown lines sent together (spoken
 * lines, or text typed while a reply was pending, are sent as one turn). Extra lines shown only
 * here (a send still on its way, a local notice) do not count.
 */
export function hasUnshownUserTurn(
  server: ReadonlyArray<{ sender: string; content: unknown }>,
  shown: ReadonlyArray<{ sender: string; content: unknown }>,
): boolean {
  const shownTexts = userTexts(shown);
  let at = 0;
  for (const text of userTexts(server)) {
    let matchedEnd = -1;
    for (let start = at; start < shownTexts.length && matchedEnd < 0; start++) {
      let joined = '';
      for (let end = start; end < shownTexts.length; end++) {
        joined = joined ? joined + ' ' + shownTexts[end] : shownTexts[end];
        if (joined === text) {
          matchedEnd = end;
          break;
        }
        if (joined.length >= text.length) {
          break;
        }
      }
    }
    if (matchedEnd < 0) {
      return true;
    }
    at = matchedEnd + 1;
  }
  return false;
}

/** A switch from one session to a different one (not the first session, and not a clear). */
export function isOtherSession(shown: string | null, next: string | null): boolean {
  return shown !== null && next !== null && shown !== next;
}

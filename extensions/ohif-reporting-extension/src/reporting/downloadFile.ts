/**
 * Saves the CSV report export as a download, on desktop and on phones.
 *
 * Why not the shared `saveBlob` (saveAndPrint.ts): on iOS that helper opens the blob URL in a new tab
 * (`window.open(url, '_blank')`). A tab can only show a type Safari renders. JSON shows as text, so the JSON
 * export keeps `saveBlob`. A `text/csv` blob opened by navigation leaves a blank tab whose loading bar never
 * finishes on iOS, so only CSV uses this helper.
 *
 * This helper never opens a tab. It clicks a temporary `<a download>` in the same page, in the same turn
 * as the call (no await before the click), so it still runs inside the user's tap. The blob keeps its own
 * MIME type (`text/csv;charset=utf-8`), and the blob URL is revoked
 * after a delay, never straight after the click, because iOS can still be reading it.
 */

/** How long the blob URL stays alive after the click, so a slow phone download can still read it. */
export const DOWNLOAD_REVOKE_MS = 60_000;

function unrefTimer(timer: ReturnType<typeof setTimeout>): void {
  (timer as unknown as { unref?: () => void }).unref?.();
}

/**
 * Revokes `url` after `delayMs`. Not on pagehide: on a phone, switching to the Downloads view or another app
 * can fire pagehide while the browser is still reading the blob.
 */
export function revokeLater(url: string, delayMs: number = DOWNLOAD_REVOKE_MS): void {
  // Global timer, so it can be unref'd in Node/jsdom and not keep a test process alive.
  unrefTimer(setTimeout(() => URL.revokeObjectURL(url), delayMs));
}

/**
 * Downloads `blob` as `fileName` through a temporary `<a download>` clicked synchronously.
 * Returns `'downloaded'` once the click was dispatched.
 */
export function downloadBlob(blob: Blob, fileName: string, doc: Document = document): 'downloaded' {
  const url = URL.createObjectURL(blob);
  const link = doc.createElement('a');
  link.href = url;
  link.download = fileName;
  link.style.display = 'none';
  doc.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    revokeLater(url);
  }
  return 'downloaded';
}

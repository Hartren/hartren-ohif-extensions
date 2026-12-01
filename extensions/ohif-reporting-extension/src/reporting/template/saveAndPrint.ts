/**
 * Save and print helpers shared by the standalone report editor and the viewer's Reporting
 * extension. The two copies must stay byte-identical: a test in each
 * repo pins this file's SHA-256, so change both copies and both pins together
 * (scripts: `sha256sum saveAndPrint.ts`).
 */
import { createHiddenLayoutFrame, LOAD_TIMEOUT_MS, renderPdf, settleWithin, waitForImages } from './exportPdf';

/** iOS Safari/Chrome (including CriOS and iPadOS desktop UA): print() is non-blocking; blob downloads are ignored. */
export function isIOSDevice(nav: Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints'> = navigator): boolean {
  return /iPad|iPhone|iPod/.test(nav.userAgent || '') || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
}

/** Chrome and other browsers on Android: print() returns while the system print UI is still open. */
export function isAndroidDevice(nav: Pick<Navigator, 'userAgent'> = navigator): boolean {
  return /Android/i.test(nav.userAgent || '');
}

/**
 * Primary pointer is a finger, and the device has a touch screen. Used to catch Android tablets in
 * "desktop site" mode, which drop "Android" from the UA. Touch laptops stay out: they typically
 * report `(pointer: fine)` because a mouse or trackpad is the primary pointer (`any-pointer: coarse`
 * would include them).
 */
export function hasCoarsePointerTouch(
  nav: Pick<Navigator, 'maxTouchPoints'> = navigator,
  win: Pick<Window, 'matchMedia'> | null = typeof window !== 'undefined' ? window : null
): boolean {
  if ((nav.maxTouchPoints ?? 0) < 1) {
    return false;
  }
  return win != null && typeof win.matchMedia === 'function' && win.matchMedia('(pointer: coarse)').matches;
}

/**
 * A site opened from the iOS Home Screen, which runs it as a web app. There print() does nothing and
 * throws nothing, so Print shares a PDF instead (the share sheet offers Print). Safari tabs still print.
 */
export function isIOSStandalone(
  nav: Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints'> & { standalone?: boolean } = navigator,
  win: Pick<Window, 'matchMedia'> | null = typeof window !== 'undefined' ? window : null
): boolean {
  if (!isIOSDevice(nav)) {
    return false;
  }
  if (nav.standalone === true) {
    return true;
  }
  return win != null && typeof win.matchMedia === 'function' && win.matchMedia('(display-mode: standalone)').matches;
}

/** Phones and tablets only. Desktop macOS Safari and Chrome/Edge on Windows/ChromeOS stay on a plain download. */
export function isPhoneOrTablet(
  nav: Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints'> = navigator,
  win: Pick<Window, 'matchMedia'> | null = typeof window !== 'undefined' ? window : null
): boolean {
  return isIOSDevice(nav) || isAndroidDevice(nav) || hasCoarsePointerTouch(nav, win);
}

/** How long a blob URL is kept after opening it in a tab on a phone, so the user can still save it. */
export const SAVE_BLOB_REVOKE_MS = 60_000;

/** Floor for removing the print frame on desktop after print() returns. Never 0 in production. */
export const PRINT_DESKTOP_CLEANUP_MS = 1_000;

/** Long fallback if a phone print preview never signals that the user is back. */
export const PRINT_FALLBACK_MS = 120_000;

/** Ignore focus/afterprint on iOS/Android for this long after print(), so the preview is not torn down immediately. */
export const PRINT_FOCUS_GRACE_MS = 1_000;

export type SaveOutcome = 'shared' | 'downloaded' | 'cancelled';

export type PrintCleanupOptions = {
  /** Delay after print() returns on desktop. Default 1s; tests may pass 0. */
  desktopCleanupMs?: number;
  /** Fallback if a phone preview never closes. Default 120s. */
  fallbackMs?: number;
  /** Ignore early focus/afterprint on phones. Default 1s; tests may pass 0. */
  focusGraceMs?: number;
};

export type PrintOptions = PrintCleanupOptions & {
  /** Name of the PDF shared instead of printing in an iOS Home Screen app. Default 'report.pdf'. */
  pdfFileName?: string;
  /** Builds that PDF. Default renderPdf; tests pass a stub. */
  toPdf?: (html: string) => Promise<Uint8Array>;
};

type ShareNav = Navigator & {
  canShare?: (data: ShareData) => boolean;
  share?: (data: ShareData) => Promise<void>;
  userActivation?: { isActive: boolean };
};

function errorName(error: unknown): string {
  return (error as { name?: string } | undefined)?.name ?? '';
}

function isActiveGesture(nav: Navigator): boolean | undefined {
  const activation = (nav as ShareNav).userActivation;
  return activation ? activation.isActive : undefined;
}

function saveReadyLabel(fileName: string): string {
  return fileName.toLowerCase().endsWith('.pdf') ? 'PDF ready — Save' : 'HTML ready — Save';
}

/**
 * A tap target for a fresh user gesture. Resolves with the value `onSave` returns, or `'cancelled'`
 * if the user dismisses it. If `onSave` throws NotAllowedError, the button stays so they can try again.
 */
let cancelSaveReady: (() => void) | undefined;

export function presentSaveReadyButton<T>(
  host: Document,
  label: string,
  onSave: () => Promise<T>
): Promise<T | 'cancelled'> {
  cancelSaveReady?.();
  const bar = host.createElement('div');
  bar.setAttribute('data-hartren-save-ready', '');
  bar.setAttribute('role', 'status');
  Object.assign(bar.style, {
    position: 'fixed',
    left: '50%',
    bottom: '24px',
    transform: 'translateX(-50%)',
    zIndex: '2147483647',
    display: 'flex',
    gap: '8px',
    alignItems: 'center',
    padding: '10px 12px',
    borderRadius: '10px',
    background: '#1c2430',
    color: '#fff',
    font: '15px/1.2 system-ui, sans-serif',
    boxShadow: '0 4px 18px rgba(0,0,0,.28)',
  });
  const button = host.createElement('button');
  button.type = 'button';
  button.textContent = label;
  Object.assign(button.style, {
    appearance: 'none',
    border: '0',
    background: '#c4a574',
    color: '#1c2430',
    font: 'inherit',
    fontWeight: '600',
    padding: '8px 14px',
    borderRadius: '8px',
    cursor: 'pointer',
  });
  const dismiss = host.createElement('button');
  dismiss.type = 'button';
  dismiss.setAttribute('aria-label', 'Dismiss save');
  dismiss.textContent = 'Dismiss';
  Object.assign(dismiss.style, {
    appearance: 'none',
    border: '0',
    background: 'transparent',
    color: '#fff',
    font: 'inherit',
    cursor: 'pointer',
    padding: '8px',
  });
  bar.append(button, dismiss);
  host.body.appendChild(bar);
  button.focus();

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (next: () => void) => {
      if (settled) {
        return;
      }
      settled = true;
      if (cancelSaveReady === cancel) {
        cancelSaveReady = undefined;
      }
      bar.remove();
      next();
    };
    const cancel = () => finish(() => resolve('cancelled'));
    cancelSaveReady = cancel;
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        const result = await onSave();
        finish(() => resolve(result));
      } catch (error) {
        if (errorName(error) === 'NotAllowedError') {
          button.disabled = false;
          return;
        }
        finish(() => reject(error));
      }
    });
    dismiss.addEventListener('click', cancel);
  });
}

type ShareAttempt = 'shared' | 'cancelled' | 'not-allowed' | 'unavailable';

async function tryShare(nav: Navigator, file: File, fileName: string): Promise<ShareAttempt> {
  if (!isPhoneOrTablet(nav)) {
    return 'unavailable';
  }
  const shareNav = nav as ShareNav;
  if (typeof shareNav.canShare !== 'function' || typeof shareNav.share !== 'function') {
    return 'unavailable';
  }
  try {
    if (!shareNav.canShare({ files: [file] })) {
      return 'unavailable';
    }
    if (isActiveGesture(nav) === false) {
      return 'not-allowed';
    }
    await shareNav.share({ files: [file], title: fileName });
    return 'shared';
  } catch (error) {
    if (errorName(error) === 'AbortError') {
      return 'cancelled';
    }
    if (errorName(error) === 'NotAllowedError') {
      return 'not-allowed';
    }
    return 'unavailable';
  }
}

function clickDownload(host: Document, url: string, fileName: string, newTab: boolean): void {
  const link = host.createElement('a');
  link.href = url;
  link.download = fileName;
  if (newTab) {
    link.target = '_blank';
    link.rel = 'noopener';
  }
  host.body.appendChild(link);
  link.click();
  link.remove();
}

/** Returns false when a new-tab open is blocked or would be blocked (no user activation on iOS). */
function openBlob(host: Document, nav: Navigator, url: string, fileName: string): boolean {
  if (isIOSDevice(nav) && isActiveGesture(nav) === false) {
    return false;
  }
  if (isIOSDevice(nav)) {
    const win = host.defaultView ?? window;
    // Do not pass 'noopener': the HTML spec requires window.open(..., 'noopener') to return null
    // even when the tab opened, which looks like a block and would revoke the blob the tab is loading.
    const opened = win.open(url, '_blank');
    if (opened) {
      opened.opener = null;
      return true;
    }
    // window.open was blocked (or unavailable). An <a target=_blank> click only works while a
    // user gesture is still active; otherwise show the Save button for a fresh tap.
    if (isActiveGesture(nav) === true) {
      clickDownload(host, url, fileName, true);
      return true;
    }
    return false;
  }
  clickDownload(host, url, fileName, false);
  return true;
}

function unrefTimer(timer: ReturnType<typeof setTimeout>): void {
  (timer as unknown as { unref?: () => void }).unref?.();
}

function scheduleRevoke(host: Document, url: string, delayMs: number): void {
  const revoke = () => URL.revokeObjectURL(url);
  const win = host.defaultView ?? window;
  if (delayMs >= SAVE_BLOB_REVOKE_MS) {
    win.addEventListener('pagehide', revoke, { once: true });
  }
  // Use the global timer (not window.setTimeout): in Node/jsdom the latter returns a
  // number, which cannot be unref'd and would keep the test process alive for 60s.
  unrefTimer(setTimeout(revoke, delayMs));
}

/**
 * Saves a file on desktop and on the phone. On phones and tablets, tries the share sheet first.
 * Desktop always uses a plain download. If share or a new tab is blocked because the click's
 * activation expired (after an async PDF or image load), shows "PDF ready — Save" (or HTML) for a
 * fresh gesture, and does not treat the file as saved until that tap succeeds or the user cancels.
 */
export async function saveBlob(
  blob: Blob,
  fileName: string,
  nav: Navigator = navigator,
  host: Document = document
): Promise<SaveOutcome> {
  const type = blob.type || 'application/octet-stream';
  const file = new File([blob], fileName, { type });

  const deliver = async (): Promise<SaveOutcome> => {
    // Desktop never uses the share sheet, and this path stays synchronous through the
    // <a download> click so it still runs in the same turn as the user's gesture.
    if (isPhoneOrTablet(nav)) {
      const shared = await tryShare(nav, file, fileName);
      if (shared === 'shared' || shared === 'cancelled') {
        return shared;
      }
      if (shared === 'not-allowed') {
        throw Object.assign(new Error('Saving needs a fresh tap.'), { name: 'NotAllowedError' });
      }
    }
    const url = URL.createObjectURL(blob);
    const opened = openBlob(host, nav, url, fileName);
    if (!opened) {
      URL.revokeObjectURL(url);
      throw Object.assign(new Error('Saving needs a fresh tap.'), { name: 'NotAllowedError' });
    }
    scheduleRevoke(host, url, isIOSDevice(nav) ? SAVE_BLOB_REVOKE_MS : 1000);
    return 'downloaded';
  };

  try {
    return await deliver();
  } catch (error) {
    if (errorName(error) !== 'NotAllowedError') {
      throw error;
    }
    const fromButton = await presentSaveReadyButton(host, saveReadyLabel(fileName), deliver);
    return fromButton === 'cancelled' ? 'cancelled' : fromButton;
  }
}

/**
 * Prints an HTML document through a visually hidden frame laid out at the A4 content width, clipped
 * so a 658px frame cannot add horizontal scroll on a phone. `onload` and `srcdoc` are set before the
 * frame is inserted, so it loads once with the report. On iOS and Android, `print()` returns while
 * the preview is still open: the frame stays until afterprint, or until the window is focused or the
 * page becomes visible again after a short grace (so a focus right after print() does not blank the
 * preview), with a long fallback. On desktop, afterprint plus at least 1s after print() returns.
 * print() waits until the pictures have loaded and decoded (at most LOAD_TIMEOUT_MS), so a preview
 * is not blank. In an iOS Home Screen app, where print() does nothing, the report is shared as a PDF.
 */
export function printHtml(
  html: string,
  doc: Document = document,
  options: PrintOptions = {}
): Promise<void> {
  if (isIOSStandalone()) {
    return sharePdfInsteadOfPrint(html, doc, options);
  }
  const desktopCleanupMs = options.desktopCleanupMs ?? PRINT_DESKTOP_CLEANUP_MS;
  const fallbackMs = options.fallbackMs ?? PRINT_FALLBACK_MS;
  const focusGraceMs = options.focusGraceMs ?? PRINT_FOCUS_GRACE_MS;

  return new Promise((resolve, reject) => {
    const { frame, attach, remove } = createHiddenLayoutFrame(doc, {
      title: 'Report to print',
      sandbox: 'allow-same-origin allow-modals',
    });

    let finished = false;
    let cleaned = false;
    let printedAt = 0;
    let sawHidden = false;
    let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
    let desktopTimer: ReturnType<typeof setTimeout> | undefined;
    const viewHost = doc.defaultView ?? window;

    const removeListeners = () => {
      viewHost.removeEventListener('focus', onFocus);
      doc.removeEventListener('visibilitychange', onVisible);
    };
    const removeFrame = () => {
      if (cleaned) {
        return;
      }
      cleaned = true;
      if (fallbackTimer !== undefined) {
        clearTimeout(fallbackTimer);
        fallbackTimer = undefined;
      }
      if (desktopTimer !== undefined) {
        clearTimeout(desktopTimer);
        desktopTimer = undefined;
      }
      removeListeners();
      remove();
    };
    const finish = (error?: unknown) => {
      if (finished) {
        return;
      }
      finished = true;
      if (error) {
        removeFrame();
        reject(error);
      } else {
        resolve();
      }
    };

    const gracePassed = () => Date.now() - printedAt >= focusGraceMs;
    const onReturn = () => {
      if (!gracePassed()) {
        return;
      }
      removeFrame();
    };
    const onFocus = () => onReturn();
    const onVisible = () => {
      if (doc.visibilityState === 'hidden') {
        sawHidden = true;
        return;
      }
      if (doc.visibilityState === 'visible' && (sawHidden || gracePassed())) {
        onReturn();
      }
    };
    const onAfterPrint = () => onReturn();

    const printNow = () => {
      if (finished) {
        return;
      }
      try {
        const view = frame.contentWindow;
        if (!view) {
          throw new Error('The print preview could not be opened.');
        }
        view.addEventListener('afterprint', onAfterPrint);
        printedAt = Date.now();
        view.focus();
        view.print();
        const phone = isPhoneOrTablet();
        if (phone) {
          viewHost.addEventListener('focus', onFocus);
          doc.addEventListener('visibilitychange', onVisible);
          fallbackTimer = setTimeout(removeFrame, fallbackMs);
          unrefTimer(fallbackTimer);
        } else {
          desktopTimer = setTimeout(removeFrame, desktopCleanupMs);
          unrefTimer(desktopTimer);
        }
        finish();
      } catch (error) {
        finish(error);
      }
    };

    let loaded = false;
    frame.onload = () => {
      if (loaded || finished) {
        return; // printing already: never a second dialog
      }
      loaded = true;
      const pictures = frame.contentDocument ? picturesReady(frame.contentDocument) : null;
      if (pictures) {
        void pictures.then(printNow);
      } else {
        printNow();
      }
    };

    // srcdoc before the frame is inserted: a frame inserted empty loads about:blank first (Chrome fires
    // that load inside appendChild), which would print a blank page before the report.
    frame.srcdoc = html;
    attach();
  });
}

/**
 * Resolves when every picture in the print frame has loaded and decoded, or after LOAD_TIMEOUT_MS.
 * Null when there are no pictures, so print() stays in the load event.
 */
function picturesReady(frameDoc: Document): Promise<void> | null {
  const images = Array.from(frameDoc.images);
  if (images.length === 0) {
    return null;
  }
  const decoded = waitForImages(frameDoc).then(() =>
    Promise.all(images.map(image => (typeof image.decode === 'function' ? image.decode().catch(() => undefined) : undefined)))
  );
  return settleWithin(decoded, LOAD_TIMEOUT_MS);
}

/** Print in an iOS Home Screen app: the PDF goes to the share sheet, which offers Print. */
async function sharePdfInsteadOfPrint(html: string, doc: Document, options: PrintOptions): Promise<void> {
  const toPdf = options.toPdf ?? ((source: string) => renderPdf(source, { doc }));
  const pdf = await toPdf(html);
  // A copy on its own ArrayBuffer: a Uint8Array over a shared buffer is not a BlobPart.
  await saveBlob(new Blob([new Uint8Array(pdf)], { type: 'application/pdf' }), options.pdfFileName ?? 'report.pdf', navigator, doc);
}

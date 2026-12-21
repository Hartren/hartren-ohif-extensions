/**
 * Messages from a page that shows this viewer inside a frame. The page may tell the viewer that it
 * was hidden (`hartren:viewer-hidden`), shown again (`hartren:viewer-shown`) or that the signed-in
 * account changed (`hartren:viewer-account-changed`). They are accepted only from the parent window,
 * and only when its origin is listed in `hartrenAuthHostOrigins` (default: none, so every such
 * message is ignored). Shared by the Assistant and Reporting extensions.
 */

/** The exact origins listed in `hartrenAuthHostOrigins` (an array, or one string). */
export function hostOrigins(config: any = typeof window === 'undefined' ? undefined : (window as any).config): string[] {
  const raw = config?.hartren?.hostOrigins ?? config?.hartrenAuthHostOrigins ?? [];
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' && raw ? [raw] : [];
  return list.map(item => String(item).trim()).filter(Boolean);
}

/** True for a message from the parent window at a listed origin. */
export function isTrustedHostMessage(event: MessageEvent, win: any = typeof window === 'undefined' ? undefined : window): boolean {
  if (!win || win.parent === win || event?.source !== win.parent) {
    return false;
  }
  const config = win.config ?? (typeof window === 'undefined' ? undefined : (window as any).config);
  return hostOrigins(config).includes(event.origin);
}

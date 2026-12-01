/**
 * Chat composer sizing: the text box starts at two lines, grows with its text up to a few lines,
 * then scrolls. A long paste therefore shows up as a taller box (or a scrollbar) instead of
 * disappearing into a one-line field.
 */
export const COMPOSER_MIN_ROWS = 2;
export const COMPOSER_MAX_ROWS = 6;
/** Used when the computed line-height is "normal" or unavailable. */
const FALLBACK_LINE_HEIGHT = 20;

const px = (value: string | null | undefined): number => {
	const n = parseFloat(value || "");
	return Number.isFinite(n) ? n : 0;
};

/**
 * Sizes a textarea to its content, between minRows and maxRows lines, and turns on vertical
 * scrolling only once the text is taller than maxRows. Returns the height it set, or null when
 * the box is not laid out (inside a closed tray), so the caller can try again once it is shown.
 */
export function fitComposer(
	el: HTMLTextAreaElement | null | undefined,
	minRows: number = COMPOSER_MIN_ROWS,
	maxRows: number = COMPOSER_MAX_ROWS,
): number | null {
	if (!el || typeof window === "undefined") return null;
	const cs = window.getComputedStyle(el);
	const lineHeight = px(cs.lineHeight) || FALLBACK_LINE_HEIGHT;
	const padding = px(cs.paddingTop) + px(cs.paddingBottom);
	const border = px(cs.borderTopWidth) + px(cs.borderBottomWidth);
	const borderBox = cs.boxSizing === "border-box";
	// Heights below are border-box; convert at the end for content-box boxes.
	const min = lineHeight * minRows + padding + border;
	const max = lineHeight * maxRows + padding + border;

	const previous = el.style.height;
	el.style.height = "auto";
	const scroll = el.scrollHeight; // content + padding, no border
	if (scroll === 0) {
		// Not rendered (display: none). Leave it alone; it is refit when shown.
		el.style.height = previous;
		return null;
	}
	const needed = scroll + border;
	const next = Math.min(Math.max(needed, min), max);
	const cssHeight = borderBox ? next : next - padding - border;
	el.style.height = `${cssHeight}px`;
	el.style.overflowY = needed > max + 0.5 ? "auto" : "hidden";
	return next;
}

/** After a paste or a restore, keep the end of the text (where the caret is) in view. */
export function revealCaret(el: HTMLTextAreaElement | null | undefined): void {
	if (!el) return;
	const atEnd = el.selectionEnd == null || el.selectionEnd >= el.value.length;
	if (atEnd) el.scrollTop = el.scrollHeight;
}

/**
 * Refits the box whenever its width changes, including when a closed tray or panel is opened
 * (its width goes from 0 to real), so text kept while it was closed shows at full height.
 */
export function observeComposer(el: HTMLTextAreaElement | null | undefined, refit: () => void): () => void {
	if (!el || typeof ResizeObserver === "undefined") return () => {};
	let width = -1;
	const observer = new ResizeObserver((entries) => {
		const w = Math.round(entries[entries.length - 1]?.contentRect?.width ?? 0);
		if (w === width) return;
		width = w;
		refit();
	});
	observer.observe(el);
	return () => observer.disconnect();
}

type KeyCodes = { isComposing?: boolean; keyCode?: number; which?: number };

/**
 * True for an Enter that confirms an IME composition (Japanese, Chinese, ...). Safari reports
 * isComposing as already false on that Enter, but its keyCode (or which) is 229.
 */
export function isImeEnter(event: KeyCodes & { nativeEvent?: KeyCodes }): boolean {
	const n = event.nativeEvent;
	return Boolean(
		event.isComposing || n?.isComposing ||
		event.keyCode === 229 || event.which === 229 || n?.keyCode === 229 || n?.which === 229,
	);
}

/** Enter sends; Shift+Enter, or Enter while an IME is composing, is left to insert a newline. */
export function isSendKey(event: { key: string; shiftKey?: boolean } & KeyCodes & { nativeEvent?: KeyCodes }): boolean {
	if (event.key !== "Enter" || event.shiftKey) return false;
	if (isImeEnter(event)) return false;
	return true;
}

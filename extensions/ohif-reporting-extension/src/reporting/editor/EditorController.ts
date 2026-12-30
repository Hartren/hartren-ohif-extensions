import { clearAiHighlightAtNode, stripAiHighlightSpans } from '../aiHighlight';
import { renderUnplacedFindings, applyResults as applyResultsToRoot, removeSourceItem } from '../template/applyResults';
import type { ApplyOutcome, GenerateReportResult, ReportItem } from '../types';
import type { EditorPort, ImageResolver, PlacedImage } from './EditorPort';
import {
  PLACEHOLDER_IMAGE,
  deferStoredImages,
  isPlaceholder,
  isStoredImageSrc,
  restoreStoredImages,
} from './images';
import {
  DEFAULT_IMAGE_WIDTH,
  dropPlaceholderOf,
  pasteCarriesImage,
  setImageWidth,
  stripDataImages,
} from './dropPaste';
import { sanitizeHtml } from './sanitizeHtml';
import { guardSectionTitles, lockSectionTitles, unlockSectionTitles } from './sectionTitles';
import {
  KEY_IMAGES_BLOCK_ATTR,
  KEY_IMAGES_LABEL,
  insertKeyImagesBlock,
  keyImageHolderOf,
  placeKeyImage,
  removeKeyImage,
  stripTransientImageClasses,
} from './keyImageBlock';

export type FormatCommand =
  | 'bold'
  | 'italic'
  | 'underline'
  | 'insertOrderedList'
  | 'insertUnorderedList'
  | 'removeFormat'
  | 'indent'
  | 'outdent'
  | 'fontName'
  | 'fontSize'
  | 'foreColor';

/** What the toolbar shows for the text at the cursor. */
export interface FormatState {
  /** One of the toolbar's font names. */
  font: string;
  /** `2` small, `3` body, `4` large, `5` heading. */
  size: string;
  /** `#rrggbb`. */
  color: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
}

export const DEFAULT_FORMAT_STATE: FormatState = {
  font: 'Palatino',
  size: '3',
  color: '#1c2430',
  bold: false,
  italic: false,
  underline: false,
};

/** The toolbar's font name for a computed `font-family`. */
export function fontNameOf(family: string): string {
  const lowered = family.toLowerCase();
  if (lowered.includes('courier')) return 'Courier New';
  if (lowered.includes('arial') || lowered.includes('helvetica')) return 'Arial';
  if (lowered.includes('times')) return 'Times New Roman';
  if (lowered.includes('georgia')) return 'Georgia';
  return 'Palatino';
}

/** The toolbar's size key for a computed font size in pixels. */
export function fontSizeKeyOf(px: number): string {
  if (px >= 24) return '5';
  if (px >= 18) return '4';
  if (px >= 16) return '3';
  return '2';
}

export interface EditorControllerOptions {
  /** A change made by the user (typing, picking, pasting, formatting, undo, redo, placing an image). */
  onChange?: () => void;
  /** Something the toolbar shows changed: undo/redo availability or the selection's formatting. */
  onStateChange?: () => void;
  historyLimit?: number;
  /** Typing is grouped into one undo step until the user pauses this long. */
  historyDebounceMs?: number;
  /** A paste that carries an image file or inlined data: image, after any text has been inserted once. */
  onImagePaste?: (data: DataTransfer) => void;
}

const TRANSIENT_CLASSES = ['skeleton', 'rr-section-focus'];
const CONTROL_SELECTOR = 'input, textarea, select';
const STYLE_COMMANDS: FormatCommand[] = ['fontName', 'fontSize', 'foreColor'];

const isControl = (target: EventTarget | null): target is HTMLElement =>
  target instanceof HTMLElement && target.matches(CONTROL_SELECTOR);

const toHex = (value: number) => Math.max(0, Math.min(255, value)).toString(16).padStart(2, '0');

function colorToHex(color: string): string | null {
  const channels = color.match(/\d+(?:\.\d+)?/g)?.slice(0, 3).map(Number);
  if (!channels || channels.length < 3) {
    return null;
  }
  return `#${channels.map(channel => toHex(Math.round(channel))).join('')}`;
}

/** Marks the "Key images" block the editor added itself (the template has no images block): keyImageBlock.js. */
export { KEY_IMAGES_BLOCK_ATTR, KEY_IMAGES_LABEL };

/**
 * The report editor: a contentEditable element in the viewer's own DOM.
 *
 * It owns what a rich-text editor has to: undo history, formatting commands, line-break and paste
 * handling, keeping form controls' state in the markup, the loading skeleton, the lock of a signed
 * letter and the images placed on the letter. It knows nothing about templates or the API; the
 * reporting service drives it through {@link EditorPort}.
 */
/** Waits before fetching a missing picture again: three more tries, then it waits for the next change. */
export const IMAGE_RETRY_DELAYS_MS = [1000, 3000, 8000];

export class EditorController implements EditorPort {
  private history: string[] = [];
  private position = -1;
  private pendingRecord: ReturnType<typeof setTimeout> | null = null;
  private loading = false;
  private locked = false;
  /** Read-only until Edit is confirmed: the user cannot type, but Generate and placed images still can. */
  private readOnly = false;
  private savedRange: Range | null = null;
  private imageResolver: ImageResolver | null = null;
  /** Failed picture fetches per stored image, and the timer that tries them again. */
  private readonly imageRetries = new Map<string, number>();
  private imageRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly limit: number;
  private readonly debounceMs: number;
  private readonly listeners: Array<() => void> = [];

  constructor(
    private readonly root: HTMLElement,
    private readonly options: EditorControllerOptions = {}
  ) {
    this.limit = options.historyLimit ?? 100;
    this.debounceMs = options.historyDebounceMs ?? 400;

    root.setAttribute('role', 'textbox');
    root.setAttribute('aria-multiline', 'true');
    root.setAttribute('aria-label', 'Report');
    this.applyEditable();
    this.resetHistory();

    this.listen(root, 'input', event => this.onInput(event as Event));
    this.listen(root, 'change', event => this.onControlChange(event as Event));
    this.listen(root, 'keydown', event => this.onKeyDown(event as KeyboardEvent));
    this.listen(root, 'paste', event => this.onPaste(event as ClipboardEvent));
    // Section titles take no typing, deleting, merging or pasting over.
    this.listen(root, 'beforeinput', event => {
      if (!isControl(event.target)) {
        guardSectionTitles(this.root, event);
      }
    });
    this.listen(root, 'cut', event => {
      if (!isControl(event.target)) {
        guardSectionTitles(this.root, event);
      }
    });
    this.listen(root.ownerDocument, 'selectionchange', () => {
      if (this.selectionInside()) {
        this.rememberSelection();
        this.options.onStateChange?.();
      }
    });
  }

  destroy(): void {
    if (this.pendingRecord) {
      clearTimeout(this.pendingRecord);
      this.pendingRecord = null;
    }
    this.listeners.forEach(remove => remove());
    this.listeners.length = 0;
    this.imageResolver = null;
    if (this.imageRetryTimer) {
      clearTimeout(this.imageRetryTimer);
      this.imageRetryTimer = null;
    }
    this.imageRetries.clear();
  }

  // ---- EditorPort -------------------------------------------------------------------------

  getRoot(): HTMLElement {
    return this.root;
  }

  /**
   * The document as it is saved: without transient UI state (skeleton, section outline), and with
   * each stored image back at its address instead of the `blob:` URL it shows now.
   */
  getHtml(): string {
    const clone = this.root.cloneNode(true) as HTMLElement;
    TRANSIENT_CLASSES.forEach(name =>
      clone.querySelectorAll(`.${name}`).forEach(element => element.classList.remove(name))
    );
    // The standalone report editor's selection and just-placed marks, if a letter it saved has them, and the
    // section title lock: screen state, not part of the letter.
    stripTransientImageClasses(clone);
    stripAiHighlightSpans(clone);
    unlockSectionTitles(clone);
    restoreStoredImages(clone);
    stripDataImages(clone);
    if (this.locked || this.readOnly) {
      // `disabled` reflects into an attribute: the lock is a state of the screen, not part of the letter.
      clone.querySelectorAll(CONTROL_SELECTOR).forEach(control => control.removeAttribute('disabled'));
    }
    return clone.innerHTML;
  }

  setHtml(html: string, options: { resetHistory?: boolean } = {}): void {
    this.flushRecord();
    this.root.innerHTML = sanitizeHtml(html, 'document');
    this.afterContentReplaced();
    if (options.resetHistory === false) {
      this.record();
    } else {
      this.resetHistory();
    }
    this.options.onStateChange?.();
  }

  hasContent(): boolean {
    return (
      (this.root.textContent ?? '').trim() !== '' ||
      this.root.querySelector('img, input, select, textarea') !== null
    );
  }

  setLoading(loading: boolean): void {
    this.loading = loading;
    this.root.classList.toggle('rr-loading', loading);
    this.root.setAttribute('aria-busy', String(loading));
    this.root.querySelectorAll('.form-section').forEach(section => section.classList.toggle('skeleton', loading));
    this.applyEditable();
  }

  setLocked(locked: boolean): void {
    if (this.locked === locked) {
      return;
    }
    this.locked = locked;
    this.flushRecord();
    this.root.classList.toggle('rr-locked', locked);
    this.root.setAttribute('aria-readonly', String(locked || this.readOnly));
    this.applyEditable();
    this.applyLockedControls();
    this.options.onStateChange?.();
  }

  isLocked(): boolean {
    return this.locked;
  }

  setReadOnly(readOnly: boolean): void {
    if (this.readOnly === readOnly) {
      return;
    }
    this.readOnly = readOnly;
    this.flushRecord();
    this.root.classList.toggle('rr-readonly', readOnly);
    this.root.setAttribute('aria-readonly', String(this.locked || readOnly));
    this.applyEditable();
    this.applyLockedControls();
    this.options.onStateChange?.();
  }

  isReadOnly(): boolean {
    return this.readOnly;
  }

  /** Typing, picking and formatting are possible: not locked and not showing the loading skeleton. */
  isEditable(): boolean {
    return this.root.getAttribute('contenteditable') === 'true';
  }

  applyResults(results: GenerateReportResult[]): ApplyOutcome {
    this.flushRecord();
    const outcome = applyResultsToRoot(this.root, results);
    this.record();
    return outcome;
  }

  showUnplacedFindings(findings: ReportItem[]): boolean {
    this.flushRecord();
    const placed = renderUnplacedFindings(this.root, findings);
    this.record();
    return placed;
  }

  /**
   * Shows the report's key images. A template with its own images block (`.image-section-body`) gets
   * them there. Otherwise they go in a labelled "Key images" block after the last section and before
   * the signature, which is removed again when there are no images.
   */
  setKeyImages(html: string): void {
    const holder = this.root.ownerDocument.createElement('div');
    holder.innerHTML = sanitizeHtml(html, 'document');
    const replacement = holder.firstElementChild;
    if (!replacement) {
      return;
    }
    const target = this.root.querySelector('.image-section-body');
    const autoBlock = target?.closest(`[${KEY_IMAGES_BLOCK_ATTR}]`) ?? null;
    if (!target || autoBlock) {
      // The editor's own block leaves out images already on the letter anywhere but the grid it
      // replaces: placed in a field, or a picture of the block outside the grid (an older drop in
      // the standalone report editor), so an id is never on the letter twice.
      const placed = new Set(
        Array.from(this.root.querySelectorAll('img[data-report-item]'))
          .filter(image => !target?.contains(image))
          .map(image => image.getAttribute('data-report-item'))
      );
      replacement.querySelectorAll('img[data-report-item]').forEach(image => {
        if (placed.has(image.getAttribute('data-report-item'))) {
          (image.closest('.key-image__item') ?? image).remove();
        }
      });
    }
    if (target) {
      keepKeyImageSizes(target, replacement);
    }
    const hasImages = replacement.querySelector('img') !== null;
    // Key images shown on a letter nobody has changed yet are part of how it opens, not an undo step.
    const untouched = this.history.length === 1 && !this.pendingRecord;
    if (target && autoBlock && !hasImages) {
      autoBlock.remove();
    } else if (target) {
      target.replaceWith(replacement);
    } else if (hasImages) {
      insertKeyImagesBlock(this.root, replacement);
    } else {
      return;
    }
    this.afterContentReplaced();
    if (untouched) {
      this.resetHistory();
      this.options.onStateChange?.();
      return;
    }
    this.flushRecord();
    this.record();
  }

  /** A picture placed on the letter is no longer listed in the editor's own Key images block. */
  private dropFromKeyImagesBlock(itemId: string, placed: Element): void {
    const block = this.root.querySelector(`[${KEY_IMAGES_BLOCK_ATTR}]`);
    if (!block) {
      return;
    }
    block.querySelectorAll('img[data-report-item]').forEach(image => {
      if (image !== placed && image.getAttribute('data-report-item') === itemId) {
        removeKeyImage(image);
      }
    });
    if (!block.querySelector('img')) {
      block.remove();
    }
  }

  focusSection(sectionName: string): boolean {
    const section = this.findSection(sectionName);
    if (!section) {
      return false;
    }
    this.clearSectionFocus();
    section.classList.add('rr-section-focus');
    section.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    return true;
  }

  clearSectionFocus(): void {
    this.root.querySelectorAll('.rr-section-focus').forEach(node => node.classList.remove('rr-section-focus'));
  }

  getSectionRect(sectionName: string) {
    const section = this.findSection(sectionName);
    if (!section) {
      return null;
    }
    const rect = section.getBoundingClientRect();
    return { top: rect.top, left: rect.left, width: rect.width, height: rect.height };
  }

  // ---- images -----------------------------------------------------------------------------

  setImageResolver(resolve: ImageResolver | null): void {
    this.imageResolver = resolve;
    void this.resolveImages();
  }

  insertImage(image: PlacedImage, target?: EventTarget | null): boolean {
    // A read-only preview still takes a placed image: that is not typing in the letter.
    if (this.locked || this.loading) {
      return false;
    }
    const doc = this.root.ownerDocument;
    const picture = doc.createElement('img');
    picture.setAttribute('data-report-item', image.itemId);
    picture.setAttribute('alt', image.alt ?? 'Key image');
    picture.setAttribute('class', 'rr-placed-image');
    if (isStoredImageSrc(image.storedSrc)) {
      picture.setAttribute('data-image-src', image.storedSrc);
      picture.setAttribute('src', image.displaySrc || PLACEHOLDER_IMAGE);
    } else {
      picture.setAttribute('src', image.storedSrc);
    }

    if (!picture.getAttribute('width')) {
      setImageWidth(picture, DEFAULT_IMAGE_WIDTH);
    }

    this.flushRecord();
    // The drop placeholder always decides where when there is one: a drop's target is never the
    // placeholder (it takes no pointer events). In the Key images block the picture gets a holder
    // in the grid (keyImageBlock.js, shared with the standalone report editor).
    // With no drop target, the cursor counts: a cursor in the Key images block puts the picture in its grid.
    const caret = !target && this.selectionInside() ? this.root.ownerDocument.getSelection()?.anchorNode ?? null : null;
    placeKeyImage(this.root, picture, {
      target: target instanceof Node ? target : caret,
      placeholder: dropPlaceholderOf(this.root),
      // With no drop spot and no cursor, the letter's images block (the template's or the viewer's own)
      // takes it; a letter with none gets one, unless the picture goes in a field.
      fallbackToBlock: true,
      createBlock: true,
      placeElsewhere: (node: HTMLElement, placeholder: HTMLElement | null) => {
        if (placeholder) {
          placeholder.replaceWith(node);
          return;
        }
        const host = this.imageHost(target);
        if (host) {
          host.appendChild(node);
        } else if (this.selectionInside()) {
          this.insertNodeAtSelection(node);
        } else {
          this.root.appendChild(node);
        }
      },
    });
    const leftover = dropPlaceholderOf(this.root);
    if (leftover && leftover !== picture) {
      leftover.remove();
    }
    this.dropFromKeyImagesBlock(image.itemId, picture);
    lockSectionTitles(this.root); // a new Key images section's heading
    this.record();
    this.options.onChange?.();
    this.options.onStateChange?.();
    return true;
  }

  /**
   * Moves an image that is already on the letter to `target` (the drop placeholder, a field or a
   * section), keeping the same element: its picture stays on screen and nothing is fetched or
   * uploaded again. False when the image is not on the letter.
   */
  moveImage(itemId: string, target?: EventTarget | null): boolean {
    if (this.locked || this.loading || !this.isEditable()) {
      return false;
    }
    const picture = Array.from(this.root.querySelectorAll<HTMLElement>('img[data-report-item]')).find(
      image => image.getAttribute('data-report-item') === itemId
    );
    if (!picture) {
      return false;
    }
    const placeholder = dropPlaceholderOf(this.root);
    const marker = placeholder && this.root.contains(placeholder) ? placeholder : null;
    if (!marker && target instanceof Node && (target === picture || picture.contains(target))) {
      return false; // dropped on itself
    }
    if (!marker && !this.imageHost(target)) {
      return false;
    }
    this.flushRecord();
    // The placeholder always decides where when there is one; the picture takes its holder along in
    // the Key images block and leaves no empty holder behind when it moves out.
    placeKeyImage(this.root, picture, {
      target: target instanceof Node ? target : null,
      placeholder: marker,
      createBlock: true,
      placeElsewhere: (node: HTMLElement, at: HTMLElement | null) => {
        if (at) {
          at.replaceWith(node);
        } else {
          this.imageHost(target)?.appendChild(node);
        }
      },
    });
    dropPlaceholderOf(this.root)?.remove();
    lockSectionTitles(this.root); // a new Key images section's heading
    this.record();
    this.options.onChange?.();
    this.options.onStateChange?.();
    return true;
  }

  removeSourceItem(itemId: string): void {
    removeSourceItem(this.root, itemId);
  }

  removeImage(itemId: string): void {
    const placed = Array.from(this.root.querySelectorAll('img[data-report-item]')).filter(
      image => image.getAttribute('data-report-item') === itemId
    );
    if (placed.length === 0) {
      return;
    }
    this.flushRecord();
    // With its holder, so the Key images block keeps no empty frame.
    placed.forEach(image => removeKeyImage(image));
    this.record();
  }

  /** Swaps the placeholder of every stored image for its picture. Runs again for each change of the document. */
  private async resolveImages(): Promise<void> {
    const resolve = this.imageResolver;
    if (!resolve) {
      return;
    }
    const pending = Array.from(this.root.querySelectorAll('img[data-image-src]')).filter(isPlaceholder);
    await Promise.all(
      pending.map(async image => {
        const stored = image.getAttribute('data-image-src') as string;
        let url: string | null = null;
        try {
          url = await resolve(stored, image.getAttribute('data-report-item'));
        } catch {
          url = null;
        }
        // The document may have changed while the picture was on its way.
        if (url && image.isConnected && image.getAttribute('data-image-src') === stored && isPlaceholder(image)) {
          image.setAttribute('src', url);
          this.imageRetries.delete(stored);
        } else if (!url && image.isConnected) {
          this.retryImageLater(stored);
        }
      })
    );
  }

  /**
   * A picture that could not be fetched (an image saved a moment ago may not be ready yet) is tried
   * again a few times on its own, so it never stays blank until the letter is clicked.
   */
  private retryImageLater(stored: string): void {
    const tries = (this.imageRetries.get(stored) ?? 0) + 1;
    this.imageRetries.set(stored, tries);
    if (tries > IMAGE_RETRY_DELAYS_MS.length || this.imageRetryTimer || !this.imageResolver) {
      return;
    }
    this.imageRetryTimer = setTimeout(() => {
      this.imageRetryTimer = null;
      void this.resolveImages();
    }, IMAGE_RETRY_DELAYS_MS[tries - 1]);
  }

  /** The field or section an image dropped on `target` belongs to. */
  private imageHost(target?: EventTarget | null): HTMLElement | null {
    if (target instanceof Node && this.root.contains(target)) {
      const element = target instanceof Element ? target : target.parentElement;
      // The editable part of an AI field is a child of the field's container, so a drop on the
      // container itself (its padding or border) has to look down as well as up.
      const field =
        element?.closest<HTMLElement>('[data-generative]') ??
        element?.closest<HTMLElement>('[data-field-type]')?.querySelector<HTMLElement>(':scope > [data-generative]') ??
        null;
      if (field && this.root.contains(field)) {
        return field;
      }
      const section = element?.closest<HTMLElement>('section, .form-section');
      if (section && this.root.contains(section)) {
        return section;
      }
    }
    return null;
  }

  // ---- toolbar ----------------------------------------------------------------------------

  exec(command: FormatCommand, value?: string): void {
    if (!this.isEditable()) {
      return;
    }
    this.restoreSelection();
    this.flushRecord();
    if (STYLE_COMMANDS.includes(command)) {
      // Spans with a style, not <font> elements: the saved letter stays clean markup.
      this.execCommand('styleWithCSS', 'true');
    }
    this.execCommand(command, value);
    this.record();
    this.options.onChange?.();
    this.options.onStateChange?.();
  }

  /** The caret or selection in the document: the live one, or the one kept while a toolbar control has focus. */
  getSelectionRange(): Range | null {
    if (this.selectionInside()) {
      return this.root.ownerDocument.getSelection()?.getRangeAt(0) ?? null;
    }
    return this.savedRange && this.root.contains(this.savedRange.commonAncestorContainer) ? this.savedRange : null;
  }

  /** Keeps the live selection, so it survives focus moving to a toolbar control. */
  keepSelection(): void {
    if (this.selectionInside()) {
      this.rememberSelection();
    }
  }

  /** Gives focus back to the document with the kept caret or selection. */
  focusSelection(): void {
    const kept = this.savedRange;
    this.root.focus({ preventScroll: true });
    const selection = this.root.ownerDocument.getSelection?.();
    if (selection && kept && this.root.contains(kept.commonAncestorContainer)) {
      selection.removeAllRanges();
      selection.addRange(kept);
      this.savedRange = kept;
    }
  }

  /** Whether the selection is currently bold, italic, ... for the toolbar's pressed state. */
  isActive(command: FormatCommand): boolean {
    if (!this.selectionInside()) {
      return false;
    }
    try {
      return this.root.ownerDocument.queryCommandState(command);
    } catch {
      return false;
    }
  }

  /** Font, size, colour and emphasis of the text at the cursor. */
  getFormatState(): FormatState {
    const doc = this.root.ownerDocument;
    const anchor = doc.getSelection?.()?.anchorNode;
    if (!anchor || !this.root.contains(anchor)) {
      return { ...DEFAULT_FORMAT_STATE };
    }
    const element = anchor.nodeType === 1 ? (anchor as Element) : anchor.parentElement;
    const view = doc.defaultView;
    if (!element || !view) {
      return { ...DEFAULT_FORMAT_STATE };
    }
    const style = view.getComputedStyle(element);
    const size = parseFloat(style.fontSize);
    return {
      font: fontNameOf(style.fontFamily || ''),
      size: Number.isFinite(size) ? fontSizeKeyOf(size) : DEFAULT_FORMAT_STATE.size,
      color: colorToHex(style.color || '') ?? DEFAULT_FORMAT_STATE.color,
      bold: Number(style.fontWeight) >= 600 || style.fontWeight === 'bold',
      italic: style.fontStyle === 'italic',
      underline: (style.textDecorationLine || style.textDecoration || '').includes('underline'),
    };
  }

  canUndo(): boolean {
    return !this.locked && (this.position > 0 || this.pendingRecord !== null);
  }

  canRedo(): boolean {
    return !this.locked && this.position < this.history.length - 1;
  }

  undo(): void {
    if (this.locked) {
      return;
    }
    this.flushRecord();
    if (this.position > 0) {
      this.position -= 1;
      this.restore();
    }
  }

  redo(): void {
    if (this.locked) {
      return;
    }
    this.flushRecord();
    if (this.position < this.history.length - 1) {
      this.position += 1;
      this.restore();
    }
  }

  // ---- history ----------------------------------------------------------------------------

  private resetHistory(): void {
    if (this.pendingRecord) {
      clearTimeout(this.pendingRecord);
      this.pendingRecord = null;
    }
    this.history = [this.root.innerHTML];
    this.position = 0;
  }

  private record(): void {
    const snapshot = this.root.innerHTML;
    if (snapshot === this.history[this.position]) {
      return;
    }
    this.history = this.history.slice(0, this.position + 1);
    this.history.push(snapshot);
    if (this.history.length > this.limit) {
      this.history.shift();
    }
    this.position = this.history.length - 1;
    this.options.onStateChange?.();
  }

  private scheduleRecord(): void {
    if (this.pendingRecord) {
      clearTimeout(this.pendingRecord);
    }
    this.pendingRecord = setTimeout(() => {
      this.pendingRecord = null;
      this.record();
    }, this.debounceMs);
    this.options.onStateChange?.();
  }

  private flushRecord(): void {
    if (this.pendingRecord) {
      clearTimeout(this.pendingRecord);
      this.pendingRecord = null;
      this.record();
    }
  }

  private restore(): void {
    this.root.innerHTML = this.history[this.position];
    this.afterContentReplaced();
    this.options.onChange?.();
    this.options.onStateChange?.();
  }

  // ---- state ------------------------------------------------------------------------------

  /** The document is editable only when it is neither locked nor showing the loading skeleton. */
  private applyEditable(): void {
    const editable = !this.locked && !this.readOnly && !this.loading;
    this.root.setAttribute('contenteditable', editable ? 'true' : 'false');
    if (!editable) {
      // A drag still over the letter when it stops being editable (Generate starts, the report is
      // signed) leaves no drop placeholder behind.
      dropPlaceholderOf(this.root)?.remove();
    }
  }

  /** Form controls follow the lock through their property, so the saved markup does not change. */
  private applyLockedControls(): void {
    this.root.querySelectorAll<HTMLInputElement>(CONTROL_SELECTOR).forEach(control => {
      control.disabled = this.locked || this.readOnly;
    });
  }

  /** Everything that must happen after the markup inside the root was replaced. */
  private afterContentReplaced(): void {
    // Section titles never take typing, after Generate, a restore or a new letter alike.
    lockSectionTitles(this.root);
    deferStoredImages(this.root);
    if (this.locked || this.readOnly) {
      this.applyLockedControls();
    }
    void this.resolveImages();
  }

  // ---- events -----------------------------------------------------------------------------

  private listen(target: EventTarget, type: string, handler: (event: Event) => void): void {
    target.addEventListener(type, handler);
    this.listeners.push(() => target.removeEventListener(type, handler));
  }

  private onInput(event: Event): void {
    const target = event.target;
    if (isControl(target)) {
      this.mirrorControl(target);
    } else if (typeof window !== 'undefined') {
      clearAiHighlightAtNode(window.getSelection?.()?.anchorNode ?? (target as Node | null));
    }
    this.scheduleRecord();
    this.options.onChange?.();
  }

  private onControlChange(event: Event): void {
    const target = event.target;
    if (!isControl(target)) {
      return;
    }
    this.mirrorControl(target);
    this.flushRecord();
    this.record();
    this.options.onChange?.();
  }

  /**
   * Form controls keep their state in properties, but the report is saved and exported as markup.
   * Copy the state into attributes so `innerHTML` reflects what is on screen.
   */
  private mirrorControl(control: HTMLElement): void {
    const tag = control.tagName.toLowerCase();

    if (tag === 'textarea') {
      const textarea = control as HTMLTextAreaElement;
      textarea.textContent = textarea.value;
      const lines = textarea.value.split('\n').length;
      textarea.setAttribute('rows', String(Math.max(lines, 2)));
      textarea.style.height = 'auto';
      textarea.style.height = `${textarea.scrollHeight}px`;
      return;
    }

    if (tag === 'select') {
      const select = control as HTMLSelectElement;
      Array.from(select.options).forEach((option, index) => {
        if (index === select.selectedIndex) {
          option.setAttribute('selected', 'selected');
        } else {
          option.removeAttribute('selected');
        }
      });
      return;
    }

    const input = control as HTMLInputElement;
    const type = (input.type || 'text').toLowerCase();
    if (type === 'checkbox' || type === 'radio') {
      if (type === 'radio' && input.name) {
        this.root
          .querySelectorAll<HTMLInputElement>(`input[type="radio"]`)
          .forEach(other => {
            if (other.name === input.name && other !== input) {
              other.removeAttribute('checked');
            }
          });
      }
      if (input.checked) {
        input.setAttribute('checked', 'checked');
      } else {
        input.removeAttribute('checked');
      }
      return;
    }
    input.setAttribute('value', input.value);
  }

  private onKeyDown(event: KeyboardEvent): void {
    const target = event.target;
    const inControl = isControl(target);
    if (!inControl && guardSectionTitles(this.root, event)) {
      return; // would type over, delete or merge a section title
    }

    // Our own history: the browser's cannot follow changes the app makes (suggestions, restores).
    if (!inControl && (event.ctrlKey || event.metaKey) && !event.altKey) {
      const key = event.key.toLowerCase();
      if (key === 'z') {
        event.preventDefault();
        if (event.shiftKey) {
          this.redo();
        } else {
          this.undo();
        }
        return;
      }
      if (key === 'y') {
        event.preventDefault();
        this.redo();
        return;
      }
    }

    // Enter is a line break, never a new block, so the template's structure stays intact.
    if (event.key === 'Enter' && !event.isComposing) {
      const tag = target instanceof HTMLElement ? target.tagName.toLowerCase() : '';
      if (tag === 'textarea') {
        return; // a newline in the box, which the browser already does
      }
      event.preventDefault();
      if (tag === 'input' || tag === 'select' || !this.isEditable()) {
        return;
      }
      this.insertLineBreak();
      this.scheduleRecord();
      this.options.onChange?.();
    }
  }

  private onPaste(event: ClipboardEvent): void {
    if (isControl(event.target)) {
      return; // the control handles its own text
    }
    if (guardSectionTitles(this.root, event)) {
      return; // a paste over a section title
    }
    const data = event.clipboardData;
    if (!data) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (!this.isEditable()) {
      return;
    }

    const html = data.getData('text/html');
    const text = data.getData('text/plain');
    if (html) {
      const clean = sanitizeHtml(html, 'paste');
      if (clean.trim() !== '') {
        this.insertHtml(clean);
      } else if (text) {
        this.insertText(text);
      }
    } else if (text) {
      this.insertText(text);
    }
    if (pasteCarriesImage(data)) {
      this.options.onImagePaste?.(data);
    }
    this.flushRecord();
    this.record();
    this.options.onChange?.();
  }

  // ---- DOM editing helpers ----------------------------------------------------------------

  private execCommand(command: string, value?: string): boolean {
    const doc = this.root.ownerDocument;
    if (typeof doc.execCommand !== 'function') {
      return false;
    }
    try {
      return doc.execCommand(command, false, value);
    } catch {
      return false;
    }
  }

  private selectionInside(): boolean {
    const selection = this.root.ownerDocument.getSelection?.();
    if (!selection || selection.rangeCount === 0) {
      return false;
    }
    const anchor = selection.anchorNode;
    return !!anchor && this.root.contains(anchor);
  }

  /** The toolbar's selects and colour picker take focus: remember where the cursor was. */
  private rememberSelection(): void {
    const selection = this.root.ownerDocument.getSelection?.();
    if (selection && selection.rangeCount > 0) {
      this.savedRange = selection.getRangeAt(0).cloneRange();
    }
  }

  /** Puts the cursor (or selection) back in the document before a command runs. */
  private restoreSelection(): void {
    if (this.selectionInside()) {
      return;
    }
    this.root.focus();
    const selection = this.root.ownerDocument.getSelection?.();
    if (selection && this.savedRange && this.root.contains(this.savedRange.commonAncestorContainer)) {
      selection.removeAllRanges();
      selection.addRange(this.savedRange);
    }
  }

  private currentRange(): Range {
    const doc = this.root.ownerDocument;
    const selection = doc.getSelection?.();
    if (selection && selection.rangeCount > 0 && this.root.contains(selection.anchorNode)) {
      return selection.getRangeAt(0);
    }
    const range = doc.createRange();
    range.selectNodeContents(this.root);
    range.collapse(false);
    return range;
  }

  private insertNodeAtSelection(node: Node, collapseAfter = true): void {
    const doc = this.root.ownerDocument;
    const range = this.currentRange();
    range.deleteContents();
    // A fragment is emptied by the insert, so remember where its content ends.
    const last = node.nodeType === 11 ? node.lastChild : node;
    range.insertNode(node);
    if (collapseAfter && last) {
      range.setStartAfter(last);
      range.collapse(true);
      const selection = doc.getSelection?.();
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
  }

  private insertLineBreak(): void {
    if (this.execCommand('insertLineBreak')) {
      return;
    }
    const doc = this.root.ownerDocument;
    const br = doc.createElement('br');
    this.insertNodeAtSelection(br);
    // A <br> at the very end of a block shows nothing until something follows it.
    if (!br.nextSibling) {
      br.after(doc.createElement('br'));
      const range = doc.createRange();
      range.setStartAfter(br);
      range.collapse(true);
      const selection = doc.getSelection?.();
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
  }

  private insertHtml(html: string): void {
    if (this.execCommand('insertHTML', html)) {
      return;
    }
    const template = this.root.ownerDocument.createElement('template');
    template.innerHTML = html;
    this.insertNodeAtSelection(template.content);
  }

  private insertText(text: string): void {
    if (this.execCommand('insertText', text)) {
      return;
    }
    this.insertNodeAtSelection(this.root.ownerDocument.createTextNode(text));
  }

  private findSection(sectionName: string): HTMLElement | null {
    if (!sectionName) {
      return null;
    }
    const wanted = sectionName.toLowerCase();
    const sections = Array.from(this.root.querySelectorAll<HTMLElement>('[data-section-name]'));
    return sections.find(element => element.getAttribute('data-section-name')?.toLowerCase() === wanted) ?? null;
  }
}

/**
 * A picture the radiologist resized in the grid keeps its size when the editor redraws the grid
 * (an image added or deleted, a Generate).
 */
function keepKeyImageSizes(previous: Element, next: Element): void {
  const sizes = new Map<string, Element>();
  previous.querySelectorAll('img[data-report-item]').forEach(image => {
    const id = image.getAttribute('data-report-item');
    if (id && !sizes.has(id) && keyImageHolderOf(image)) {
      sizes.set(id, image);
    }
  });
  next.querySelectorAll('img[data-report-item]').forEach(image => {
    const old = sizes.get(image.getAttribute('data-report-item') ?? '');
    if (!old) {
      return;
    }
    ['width', 'height', 'style'].forEach(name => {
      const value = old.getAttribute(name);
      if (value === null) {
        image.removeAttribute(name);
      } else {
        image.setAttribute(name, value);
      }
    });
  });
}

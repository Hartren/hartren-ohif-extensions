import type { ApplyOutcome, GenerateReportResult, ReportItem } from '../types';

/** Gives a stored image its picture: returns a URL the browser can show, or `null` when there is none. */
export type ImageResolver = (storedSrc: string, itemId: string | null) => Promise<string | null>;

/** An image to place on the letter. */
export interface PlacedImage {
  /** The id of the image item, written to `data-report-item`. */
  itemId: string;
  /** What is saved with the letter: a data URL, a web address or the stored image's address. */
  storedSrc: string;
  /** What is shown now: a data URL, a web address or a `blob:` URL of the fetched picture. */
  displaySrc: string;
  alt?: string;
}

/**
 * What the reporting service needs from an editor. The service never touches the DOM itself; the
 * editor controller (or a fake in tests) implements this.
 */
export interface EditorPort {
  /** The element holding the report document. */
  getRoot(): HTMLElement;
  /** The document as it is saved: no transient state, and stored images by their address. */
  getHtml(): string;
  /** Replaces the document. `resetHistory`: start a fresh undo history (a new template or restored letter). */
  setHtml(html: string, options?: { resetHistory?: boolean }): void;
  hasContent(): boolean;

  /** Shows or hides the loading skeleton over every section and blocks editing meanwhile. */
  setLoading(loading: boolean): void;
  /** A signed letter: nothing can be edited, picked or typed. */
  setLocked(locked: boolean): void;
  /**
   * The preview is read-only until the user presses Edit and confirms: no typing, picking or formatting
   * by the user. Unlike setLocked, Generate and placed images still change the letter.
   */
  setReadOnly?(readOnly: boolean): void;
  /** Typing, picking and formatting are possible: not locked and not showing the loading skeleton. */
  isEditable?(): boolean;
  applyResults(results: GenerateReportResult[]): ApplyOutcome;
  /** Lists findings that fit no field in the Other field. Returns false when there is no such field. */
  showUnplacedFindings(findings: ReportItem[]): boolean;
  /** Re-renders the images block of a template that has its own images section. */
  setKeyImages(html: string): void;

  /** Fetches the pictures of the stored images in the document (now and whenever the document changes). */
  setImageResolver(resolve: ImageResolver | null): void;
  /** Places an image on the letter: inside `target` when it is a field or section, else at the cursor or the end. */
  insertImage(image: PlacedImage, target?: EventTarget | null): boolean;
  /** Moves an image already on the letter to `target`, keeping its picture. False when it is not there. */
  moveImage?(itemId: string, target?: EventTarget | null): boolean;
  /** Takes every placement of an image off the letter (its item was deleted). */
  removeImage(itemId: string): void;
  /** Drops a deleted item from every field's `data-source-items`. */
  removeSourceItem?(itemId: string): void;

  focusSection(sectionName: string): boolean;
  clearSectionFocus(): void;
  getSectionRect(sectionName: string): { top: number; left: number; width: number; height: number } | null;
}

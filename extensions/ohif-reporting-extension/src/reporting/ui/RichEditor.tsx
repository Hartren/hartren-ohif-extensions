import React, { useEffect, useRef, useState } from 'react';
import { checkFindingLinkMismatches, findingLinkDetails, findingLinkFromEvent } from '../letterFindingLinks';
import { useWheelScrollX } from '../../hooks/useWheelScrollX';
import { EditorController, FormatCommand } from '../editor/EditorController';
import { resolveHartrenConfig } from '../../sdk/hartrenConfig';
import { REPORTING_EVENTS } from '../service/events';
import type ReportingDataService from '../service/ReportingDataService';
import { useServiceVersion } from './useServiceVersion';
import {
  clearDropPlaceholder,
  dataImageSrcsFromHtml,
  dataUrlToFile,
  imageFilesFromDataTransfer,
  moveDropPlaceholder,
  pasteCarriesImage,
  setImageWidth,
} from '../editor/dropPaste';
import { MAX_IMAGE_BYTES, isAllowedImageType } from '../imageLimits';
import { ReportApiError } from '../api/ReportApiError';
import { ReportLockedError } from '../letter';
import { CORNERS, CORNER_LABEL, Corner, cornerPositions, resizedWidth } from '../editor/imageResize';
import { selectedKeyImage } from '../editor/keyImageBlock';
import { CheckIcon, CopyIcon } from './menuIcons';
import ReportCheckControls from './ReportCheckControls';
import { useContextualToolbar } from './contextualToolbar';
interface Props {
  service: ReportingDataService;
  /** False while the preview is hidden behind another view or the panel is collapsed. */
  active?: boolean;
}

const LETTER_EVENTS = [
  REPORTING_EVENTS.LETTER_CHANGED,
  REPORTING_EVENTS.REPORT_CHECK_CHANGED,
  // Key images added or removed change the picture on an open linked measurement card.
  REPORTING_EVENTS.ITEMS_CHANGED,
] as const;

const icon = (path: React.ReactNode) => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    {path}
  </svg>
);

const ICONS = {
  bold: icon(<path d="M4.5 3h4a2.5 2.5 0 0 1 0 5h-4zm0 5h4.5a2.5 2.5 0 0 1 0 5H4.5z" />),
  italic: icon(<path d="M10 3H7m2 10H6m3.5-10-3 10" />),
  underline: icon(<path d="M4.5 3v5a3.5 3.5 0 0 0 7 0V3M3.5 13.5h9" />),
  undo: icon(<path d="M5.5 3.5 2.5 6.5l3 3M2.5 6.5h6a4 4 0 0 1 0 8H6" />),
  redo: icon(<path d="m10.5 3.5 3 3-3 3M13.5 6.5h-6a4 4 0 0 0 0 8H10" />),
  numbered: icon(<path d="M6.5 4h7m-7 4h7m-7 4h7M2.5 3.5l1-.5v3m-1.5 4h2l-2 2.5h2" />),
  bulleted: icon(<path d="M6.5 4h7m-7 4h7m-7 4h7M3 4h.01M3 8h.01M3 12h.01" />),
  outdent: icon(<path d="M2.5 3.5h11M7 8h6.5M2.5 12.5h11M4.5 5.5 2 8l2.5 2.5" />),
  indent: icon(<path d="M2.5 3.5h11M7 8h6.5M2.5 12.5h11M2 5.5 4.5 8 2 10.5" />),
  clear: icon(<path d="M3 3.5h8M7 3.5l-2 9m5.5-2 3 3m0-3-3 3" />),
};

interface ButtonSpec {
  label: string;
  command?: FormatCommand;
  action?: 'undo' | 'redo';
  icon: React.ReactNode;
  /** Shows as pressed while the cursor is in text that has this format. */
  pressed?: 'bold' | 'italic' | 'underline';
}

const GROUPS: ButtonSpec[][] = [
  [
    { label: 'Bold', command: 'bold', icon: ICONS.bold, pressed: 'bold' },
    { label: 'Italic', command: 'italic', icon: ICONS.italic, pressed: 'italic' },
    { label: 'Underline', command: 'underline', icon: ICONS.underline, pressed: 'underline' },
  ],
  [
    { label: 'Undo', action: 'undo', icon: ICONS.undo },
    { label: 'Redo', action: 'redo', icon: ICONS.redo },
  ],
  [
    { label: 'Bulleted list', command: 'insertUnorderedList', icon: ICONS.bulleted },
    { label: 'Numbered list', command: 'insertOrderedList', icon: ICONS.numbered },
    { label: 'Outdent', command: 'outdent', icon: ICONS.outdent },
    { label: 'Indent', command: 'indent', icon: ICONS.indent },
  ],
  [{ label: 'Clear formatting', command: 'removeFormat', icon: ICONS.clear }],
];

const FONTS = ['Palatino', 'Georgia', 'Times New Roman', 'Arial', 'Courier New'];
const SIZES: Array<{ value: string; label: string }> = [
  { value: '2', label: 'Small' },
  { value: '3', label: 'Body' },
  { value: '4', label: 'Large' },
  { value: '5', label: 'Heading' },
];

/** The id an image is dragged under (set by the Report data view, read by the letter). */
export const REPORT_ITEM_DRAG_TYPE = 'text/report-item';
/** Set while an image already on the letter is dragged to another place in it. */
export const LETTER_IMAGE_MOVE_TYPE = 'text/report-image-move';

/**
 * The report editor with its toolbar, on the cream "paper" of the letter. It creates the editor
 * controller, hands it to the service, and takes it back when it unmounts. Images from the Report
 * data view can be dropped on the letter.
 */
/**
 * The picture that was clicked while it is on the letter, else (after a save rewrote the letter) the
 * picture with its id. Never just the first picture with the id: that may be another copy.
 */
function imageFor(root: ParentNode, clicked: HTMLElement | null, itemId: string): HTMLElement | null {
  return (selectedKeyImage(root, clicked, itemId) as HTMLElement | null) ?? null;
}

const isFormControl = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && target.matches('input, textarea, select');

/** A section's Copy button sits this far in from the paper's right edge (as in the standalone report editor). */
const SECTION_COPY_INSET_PX = 32;
/** Width and height of a section's Copy button (.rr-section-copy). */
const SECTION_COPY_SIZE_PX = 26;
/** How long a section's Copy button shows its check mark, and the status line keeps its words. */
const SECTION_COPY_STATUS_MS = 2500;
/** Same words as the Download menu's Copy. */
export const SECTION_COPY_FAILED = 'Could not copy. Select the text and copy it instead.';

/** A Copy button beside one section title of the letter, where it is on screen. */
export interface SectionCopyButton {
  name: string;
  label: string;
  top: number;
  left: number;
}

/** True when a field on screen has a value, the way Copy prints it (a checked box, a picked option, typed text). */
function controlHasValue(control: Element): boolean {
  if (control instanceof HTMLSelectElement) {
    return (control.options[control.selectedIndex]?.text ?? '').trim() !== '';
  }
  if (control instanceof HTMLTextAreaElement) {
    return control.value.trim() !== '';
  }
  const input = control as HTMLInputElement;
  const type = (input.type || 'text').toLowerCase();
  return type === 'checkbox' || type === 'radio' ? input.checked : (input.value ?? '').trim() !== '';
}

/**
 * True when a section on screen holds something Copy can put on the clipboard: words besides its title,
 * or a field with a value. The same rule Copy applies (ReportingDataService sectionCopyRoot, after the
 * fields become text), so a button never answers "<Section> is empty.". A section of pictures only
 * (Key images), or of empty fields only, has none.
 */
export function sectionHasCopyableText(section: Element): boolean {
  if (Array.from(section.querySelectorAll('input, select, textarea')).some(controlHasValue)) {
    return true;
  }
  return Array.from(section.childNodes).some(node => {
    if (node.nodeType === 1 && /^(H[1-6]|HEADER|SELECT|TEXTAREA|INPUT)$/i.test((node as Element).tagName)) {
      return false;
    }
    // Words outside the fields: an <option> list of an empty select is not text Copy prints.
    const clone = node.cloneNode(true) as Node;
    if (clone.nodeType === 1) {
      (clone as Element).querySelectorAll('select, textarea, input').forEach(control => control.remove());
    }
    return (clone.textContent ?? '').trim() !== '';
  });
}

/**
 * Where each section's Copy button goes: beside the section title, just inside the paper's right edge.
 * Positions are in the scrolling box `wrap`, the same frame as the image handles.
 */
export function sectionCopyButtons(paper: HTMLElement, wrap: HTMLElement): SectionCopyButton[] {
  const wrapBox = wrap.getBoundingClientRect();
  const paperBox = paper.getBoundingClientRect();
  return Array.from(paper.querySelectorAll<HTMLElement>('section[data-section-name]')).flatMap(section => {
    const name = section.getAttribute('data-section-name');
    if (!name || !sectionHasCopyableText(section)) {
      return [];
    }
    const heading = section.querySelector('h1, h2, h3, h4, header');
    const box = (heading ?? section).getBoundingClientRect();
    const label = (heading?.textContent ?? '').replace(/\s+/g, ' ').replace(/\s*:\s*$/, '').trim() || name;
    return [
      {
        name,
        label,
        // Centred on the heading: the button is taller than a heading, so its lower part stays in the
        // gap under the heading instead of reaching into the field below.
        top: Math.round(box.top - wrapBox.top + wrap.scrollTop + (box.height - SECTION_COPY_SIZE_PX) / 2),
        left: Math.round(paperBox.right - wrapBox.left + wrap.scrollLeft - SECTION_COPY_INSET_PX),
      },
    ];
  });
}

/** Shown when an upload fails for a reason with no message meant for the user. */
export const IMAGE_UPLOAD_FAILED = 'The image could not be uploaded. Check your connection and try again.';

/**
 * What to tell the user when an image could not be added. Only messages written for users are shown
 * as they are (the report API's, a signed report's); any other error gets a plain sentence, never
 * its raw text.
 */
export function imageActionError(file?: File | Blob | null, error?: unknown): string {
  if (error instanceof ReportApiError) {
    return error.messages.find(message => message.trim()) ?? IMAGE_UPLOAD_FAILED;
  }
  if (error instanceof ReportLockedError) {
    return error.message;
  }
  const type = file && 'type' in file ? String(file.type || '') : '';
  if (file && !isAllowedImageType(type)) {
    return 'Choose an image file (PNG, JPEG, GIF, WebP or BMP).';
  }
  if (file && file.size > MAX_IMAGE_BYTES) {
    return 'That image is larger than 10 MB. Choose a smaller one.';
  }
  if (error) {
    return IMAGE_UPLOAD_FAILED;
  }
  return 'The image could not be placed on the report.';
}

export default function RichEditor({ service, active = true }: Props) {
  useServiceVersion(service, LETTER_EVENTS);
  const documentRef = useRef<HTMLDivElement>(null);
  // The toolbar is one row that scrolls sideways when the panel is too narrow for it; the wheel moves it.
  const toolbarRef = useWheelScrollX<HTMLDivElement>();
  const [controller, setController] = useState<EditorController | null>(null);
  const [, setTick] = useState(0);
  const locked = service.isLocked();
  const paperWrapRef = useRef<HTMLDivElement>(null);
  const [selectedImageId, setSelectedImageId] = useState<string | null>(null);
  // The clicked picture: the handles and the resize act on it.
  const selectedImageRef = useRef<HTMLElement | null>(null);
  // Bumped on every click on a picture, so another copy of the same id gets the handles too.
  const [imageClick, setImageClick] = useState(0);
  // The four corner handles of the selected image, or null when none is shown.
  const [resizeHandle, setResizeHandleState] = useState<Record<Corner, { left: number; top: number }> | null>(null);
  const setResizeHandle = (next: Record<Corner, { left: number; top: number }> | null) =>
    setResizeHandleState(current => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
  const resizeDragRef = useRef<{ itemId: string; img: HTMLElement; corner: Corner; startX: number; startWidth: number; max: number } | null>(null);
  const stopResizeRef = useRef<(() => void) | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  // A Copy button on each section of the letter, drawn over the paper, never in it, so the saved,
  // printed, downloaded and copied report has no buttons. Shown in any report state (before Generate,
  // draft, preliminary or signed) for sections that have text to copy. A new letter re-places them.
  const hasLetter = service.getLetterState().hasLetter;
  const [sectionCopies, setSectionCopiesState] = useState<SectionCopyButton[]>([]);
  const setSectionCopies = (next: SectionCopyButton[]) =>
    setSectionCopiesState(current => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
  const [copied, setCopied] = useState<{ name: string; text: string; ok: boolean } | null>(null);
  // The linked sentence clicked in the draft, with its measurement and key image shown beside it.
  const [linkCard, setLinkCard] = useState<{
    label: string;
    suggested: boolean;
    mismatch: boolean;
    measurementExists: boolean;
    jumped: boolean | null;
    src: string | null;
    /** The Key image item shown, to reload the picture only when it changes. */
    imageId: string | null;
    /** True while the picture of the Key image is being read. */
    loading: boolean;
    top: number;
    left: number;
  } | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  // The linked sentence whose card is open, so the card follows later Key image changes.
  const linkSpanRef = useRef<Element | null>(null);
  const linkImageRequestRef = useRef(0);

  const showLinkImage = (item: unknown, imageId: string | null) => {
    const request = ++linkImageRequestRef.current;
    if (!item) {
      setLinkCard(card => (card ? { ...card, src: null, imageId: null, loading: false } : card));
      return;
    }
    setLinkCard(card => (card ? { ...card, src: null, imageId, loading: true } : card));
    service
      .getImageUrl(item as Parameters<ReportingDataService['getImageUrl']>[0])
      .then(src => {
        if (request === linkImageRequestRef.current) {
          setLinkCard(card => (card ? { ...card, src: src ?? null, loading: false } : card));
        }
      })
      .catch(() => {
        if (request === linkImageRequestRef.current) {
          setLinkCard(card => (card ? { ...card, loading: false } : card));
        }
      });
  };

  const closeLinkCard = () => {
    showLinkImage(null, null);
    linkSpanRef.current = null;
    setLinkCard(null);
  };

  // An open card follows the Key images: one added, replaced or removed after the link was made.
  useEffect(() => {
    const span = linkSpanRef.current;
    if (!linkCard || !span) {
      return;
    }
    if (!span.isConnected) {
      closeLinkCard();
      return;
    }
    const details = findingLinkDetails(span, service.getItems());
    const imageId = details?.keyImageItem ? String(details.keyImageItemId) : null;
    if (imageId !== linkCard.imageId) {
      showLinkImage(details?.keyImageItem ?? null, imageId);
    }
  });

  const copiedTimerRef = useRef<number | undefined>(undefined);
  const uploadPastedImagesRef = useRef<(data: DataTransfer) => void>(() => undefined);

  useEffect(() => {
    const element = documentRef.current;
    if (!element) {
      return undefined;
    }
    const editor = new EditorController(element, {
      onStateChange: () => setTick(value => value + 1),
      onChange: () => service.noteEdited(),
      onImagePaste: data => uploadPastedImagesRef.current(data),
    });
    setController(editor);
    service.attachEditor(editor);
    return () => {
      service.attachEditor(null);
      editor.destroy();
      setController(null);
    };
  }, [service]);


  const format = controller?.getFormatState();
  const off = !controller || locked || !controller.isEditable();
  const canEdit = () => !!controller && !locked && controller.isEditable();


  const onDragOver = (event: React.DragEvent) => {
    if (!canEdit()) {
      return;
    }
    const types = Array.from(event.dataTransfer?.types ?? []);
    const hasImage =
      types.includes(REPORT_ITEM_DRAG_TYPE) || types.includes(LETTER_IMAGE_MOVE_TYPE) || types.includes('Files') || types.includes('text/uri-list');
    if (!hasImage) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = types.includes(LETTER_IMAGE_MOVE_TYPE) ? 'move' : 'copy';
    if (documentRef.current) {
      moveDropPlaceholder(documentRef.current, event.clientX, event.clientY);
    }
  };

  const onDragLeave = (event: React.DragEvent) => {
    const root = documentRef.current;
    if (!root) {
      return;
    }
    const next = event.relatedTarget as Node | null;
    if (next && root.contains(next)) {
      return;
    }
    clearDropPlaceholder(root);
  };

  const placeDroppedImage = (work: Promise<boolean>, file?: File | Blob | null) => {
    void work
      .then(ok => {
        if (!ok) {
          setImageError(imageActionError(file));
          return;
        }
        setImageError(null);
      })
      .catch((error: unknown) => {
        setImageError(imageActionError(file, error));
      })
      .finally(() => {
        clearDropPlaceholder(documentRef.current);
      });
  };

  const onDrop = (event: React.DragEvent) => {
    if (!canEdit()) {
      return;
    }
    event.preventDefault();
    // An image already on the letter moves as it is, still showing its picture:
    // never a new copy, never fetched again.
    const moving = event.dataTransfer?.getData(LETTER_IMAGE_MOVE_TYPE);
    if (moving) {
      const moved = controller?.moveImage(moving, event.target) ?? false;
      clearDropPlaceholder(documentRef.current);
      if (moved) {
        setImageError(null);
        layoutResizeHandle();
      }
      return;
    }
    const id = event.dataTransfer?.getData(REPORT_ITEM_DRAG_TYPE);
    if (id) {
      placeDroppedImage(service.insertImageIntoLetter(id, event.target));
      return;
    }
    const file = imageFilesFromDataTransfer(event.dataTransfer)[0];
    if (!file) {
      clearDropPlaceholder(documentRef.current);
      return;
    }
    if (!isAllowedImageType(file.type) || file.size > MAX_IMAGE_BYTES) {
      setImageError(imageActionError(file));
      clearDropPlaceholder(documentRef.current);
      return;
    }
    placeDroppedImage(service.addImageFromFile(file, event.target), file);
  };

  const uploadPastedImages = (data: DataTransfer) => {
    if (!canEdit()) {
      return;
    }
    const files = imageFilesFromDataTransfer(data);
    const html = typeof data.getData === 'function' ? data.getData('text/html') : '';
    const fromHtml = files.length
      ? []
      : dataImageSrcsFromHtml(html)
          .map((src, index) => dataUrlToFile(src, `pasted-image-${index + 1}`))
          .filter((file): file is File | Blob => !!file);
    const toUpload = files.length ? files : fromHtml;
    const root = documentRef.current;
    void (async () => {
      try {
        for (const file of toUpload) {
          if (!isAllowedImageType('type' in file ? file.type : '') || file.size > MAX_IMAGE_BYTES) {
            setImageError(imageActionError(file));
            return;
          }
          const ok = await service.addImageFromFile(file, root);
          if (!ok) {
            setImageError(imageActionError(file));
            return;
          }
        }
        if (toUpload.length) {
          setImageError(null);
        }
      } catch (error) {
        setImageError(imageActionError(toUpload[0], error));
      } finally {
        clearDropPlaceholder(root);
      }
    })();
  };
  uploadPastedImagesRef.current = uploadPastedImages;

  const onPaste = (event: React.ClipboardEvent) => {
    if (!canEdit() || isFormControl(event.target) || !pasteCarriesImage(event.clipboardData)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.clipboardData) {
      uploadPastedImages(event.clipboardData);
    }
  };

  // Dragging an image that is on the letter moves that image.
  const onDragStart = (event: React.DragEvent) => {
    const img = (event.target as HTMLElement | null)?.closest?.('img[data-report-item]');
    if (!img || !documentRef.current?.contains(img) || !canEdit() || !event.dataTransfer) {
      return;
    }
    event.dataTransfer.setData(LETTER_IMAGE_MOVE_TYPE, img.getAttribute('data-report-item') ?? '');
    event.dataTransfer.effectAllowed = 'move';
  };

  // Always measured from the image as it is now, so the handles follow it after a resize, a move, a
  // save that rewrites the letter, or the picture loading.
  const layoutResizeHandle = () => {
    const paper = documentRef.current;
    const wrap = paperWrapRef.current;
    if (!paper || !wrap || !selectedImageId) {
      setResizeHandle(null);
      return;
    }
    const img = imageFor(paper, selectedImageRef.current, selectedImageId);
    selectedImageRef.current = img;
    if (!img) {
      setResizeHandle(null);
      return;
    }
    setResizeHandle(cornerPositions(img.getBoundingClientRect(), wrap.getBoundingClientRect(), { left: wrap.scrollLeft, top: wrap.scrollTop }));
  };
  const layoutRef = useRef(layoutResizeHandle);
  layoutRef.current = layoutResizeHandle;

  // A linked sentence: jump the viewer to the measurement and show it with its key image beside the sentence.
  // Works on a signed report too.
  const onFindingLinkClick = (event: React.MouseEvent): boolean => {
    const root = documentRef.current;
    const span = findingLinkFromEvent(event.target, root);
    if (!span) {
      closeLinkCard();
      return false;
    }
    const details = findingLinkDetails(span, service.getItems());
    if (!details) {
      return false;
    }
    linkSpanRef.current = span;
    const jumped = details.measurementExists ? service.jumpToMeasurement(String(details.measurementId)) : null;
    const rect = span.getBoundingClientRect();
    const wrap = paperWrapRef.current?.getBoundingClientRect();
    setLinkCard({
      label: details.label,
      suggested: details.suggested,
      mismatch: details.mismatch,
      measurementExists: details.measurementExists,
      jumped,
      src: null,
      imageId: details.keyImageItem ? String(details.keyImageItemId) : null,
      loading: !!details.keyImageItem,
      top: rect.bottom - (wrap?.top ?? 0) + (paperWrapRef.current?.scrollTop ?? 0) + 6,
      left: Math.max(4, rect.left - (wrap?.left ?? 0) + (paperWrapRef.current?.scrollLeft ?? 0)),
    });
    // Every opened card invalidates the previous card's pending image request.
    if (details.keyImageItem) {
      showLinkImage(details.keyImageItem, String(details.keyImageItemId));
    } else {
      showLinkImage(null, null);
    }
    return true;
  };

  const onSelectImage = (event: React.MouseEvent) => {
    if (onFindingLinkClick(event)) {
      return;
    }
    if (!canEdit()) {
      return;
    }
    const img = (event.target as HTMLElement | null)?.closest?.('img[data-report-item]');
    if (!img || !documentRef.current?.contains(img)) {
      selectedImageRef.current = null;
      setSelectedImageId(null);
      setResizeHandle(null);
      return;
    }
    selectedImageRef.current = img as HTMLElement;
    setSelectedImageId(img.getAttribute('data-report-item'));
    setImageClick(count => count + 1);
  };

  const onResizeStart = (corner: Corner) => (event: React.PointerEvent<HTMLButtonElement>) => {
    if (!canEdit() || !selectedImageId || !documentRef.current) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    // A drag that never ended (no pointerup reached us) must not block the next one.
    stopResizeRef.current?.();
    const img = imageFor(documentRef.current, selectedImageRef.current, selectedImageId);
    if (!img) {
      return;
    }
    const max = Math.max(64, (documentRef.current.clientWidth || 0) - 16);
    resizeDragRef.current = { itemId: selectedImageId, img, corner, startX: event.clientX, startWidth: img.getBoundingClientRect().width, max };
    const onMove = (move: PointerEvent) => {
      const drag = resizeDragRef.current;
      if (!drag || !documentRef.current) {
        return;
      }
      // The letter may have been rewritten mid-drag (a save): resize the image that is there now.
      if (!drag.img.isConnected) {
        const current = imageFor(documentRef.current, selectedImageRef.current, drag.itemId);
        if (!current) {
          return;
        }
        drag.img = current;
      }
      setImageWidth(drag.img, `${resizedWidth(drag.corner, drag.startWidth, move.clientX - drag.startX, drag.max)}px`);
      // Only the width is set, so the picture keeps its aspect ratio.
      drag.img.removeAttribute('height');
      drag.img.style.height = '';
      layoutResizeHandle();
    };
    const stop = () => {
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', stop);
      document.removeEventListener('pointercancel', stop);
      resizeDragRef.current = null;
      stopResizeRef.current = null;
      service.noteEdited();
    };
    stopResizeRef.current = stop;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', stop);
    document.addEventListener('pointercancel', stop);
  };

  useEffect(() => () => {
    stopResizeRef.current?.();
  }, []);

  useEffect(() => {
    if (!selectedImageId) {
      setResizeHandle(null);
      return undefined;
    }
    const update = () => layoutRef.current();
    update();
    const wrap = paperWrapRef.current;
    wrap?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    // The image changes size or place without a scroll: its picture loads, a save rewrites the letter,
    // text above it is typed. Follow it, or the handles sit where it used to be.
    const paper = documentRef.current;
    const observer = typeof MutationObserver !== 'undefined' && paper ? new MutationObserver(update) : null;
    observer?.observe(paper as Node, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['src', 'width', 'style'] });
    paper?.addEventListener('load', update, true);
    return () => {
      wrap?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      observer?.disconnect();
      paper?.removeEventListener('load', update, true);
    };
  }, [selectedImageId, imageClick, controller]);

  const layoutSectionCopies = () => {
    const paper = documentRef.current;
    const wrap = paperWrapRef.current;
    setSectionCopies(paper && wrap ? sectionCopyButtons(paper, wrap) : []);
  };
  const layoutCopiesRef = useRef(layoutSectionCopies);
  layoutCopiesRef.current = layoutSectionCopies;

  useEffect(() => {
    let frame: number | null = null;
    const schedule = (run: () => void): number =>
      typeof window.requestAnimationFrame === 'function' ? window.requestAnimationFrame(run) : window.setTimeout(run, 16);
    const cancel = (id: number) =>
      typeof window.cancelAnimationFrame === 'function' ? window.cancelAnimationFrame(id) : window.clearTimeout(id);
    const update = () => {
      if (frame !== null) {
        return;
      }
      frame = schedule(() => {
        frame = null;
        layoutCopiesRef.current();
      });
    };
    layoutCopiesRef.current();
    window.addEventListener('resize', update);
    // The paper and its wrapper change size or place without a window resize: the panel is dragged
    // wider or narrower, Reporting is expanded or docked, or Single and Split view are switched.
    // A window resize can also be measured before the panel has finished reflowing.
    const wrap = paperWrapRef.current;
    const sizedPaper = documentRef.current;
    const sizes = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    if (sizedPaper) {
      sizes?.observe(sizedPaper);
    }
    if (wrap) {
      sizes?.observe(wrap);
    }
    // Titles move when text above them changes, a picture loads, or a save rewrites the letter. A field
    // getting or losing its value shows or hides its section's button.
    const paper = documentRef.current;
    const observer = typeof MutationObserver !== 'undefined' && paper ? new MutationObserver(update) : null;
    observer?.observe(paper as Node, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['value', 'selected', 'checked'],
    });
    paper?.addEventListener('load', update, true);
    paper?.addEventListener('input', update, true);
    paper?.addEventListener('change', update, true);
    return () => {
      window.removeEventListener('resize', update);
      observer?.disconnect();
      sizes?.disconnect();
      paper?.removeEventListener('load', update, true);
      paper?.removeEventListener('input', update, true);
      paper?.removeEventListener('change', update, true);
      if (frame !== null) {
        cancel(frame);
      }
    };
  }, [controller, hasLetter]);

  useEffect(() => () => window.clearTimeout(copiedTimerRef.current), []);

  const cfg = resolveHartrenConfig().reporting;
  const reportCheckEnabled = cfg.enableReportCheck !== false;
  const aiHighlightEnabled = cfg.enableAiHighlight !== false;
  const [aiHighlightsVisible, setAiHighlightsVisible] = useState(aiHighlightEnabled);
  const contextual = cfg.presentation.formattingToolbar === 'contextual';
  const editorRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const floating = useContextualToolbar({
    enabled: contextual && cfg.showFormattingToolbar && active && !off,
    controller,
    hostRef: editorRef,
    barRef,
  });
  const pick = (command: FormatCommand, control: HTMLSelectElement | HTMLInputElement) => {
    controller?.exec(command, control.value);
    // A colour picker reports every move while it is open: leave it open until the user is done.
    const picking = control instanceof HTMLInputElement;
    floating.afterCommand(control, picking, picking);
  };

  const copySection = async ({ name, label }: SectionCopyButton) => {
    setCopyError(null);
    window.clearTimeout(copiedTimerRef.current);
    try {
      const result = await service.copyReport(name);
      setCopied(result ? { name, text: `${label} copied.`, ok: true } : { name, text: `${label} is empty.`, ok: false });
    } catch {
      setCopied(null);
      setCopyError(SECTION_COPY_FAILED);
      return;
    }
    copiedTimerRef.current = window.setTimeout(() => setCopied(null), SECTION_COPY_STATUS_MS);
  };

  return (
    <div className="rr-editor" ref={editorRef} data-hartren-slot="reporting.editor" data-locked={locked ? 'true' : undefined}>
      {/* Shown unless the host sets showFormattingToolbar: false. */}
      {cfg.showFormattingToolbar && (!contextual || floating.visible) && (
      <div
        className="rr-toolbar-row"
        ref={barRef}
        data-mode={contextual ? 'contextual' : 'pinned'}
        data-side={floating.placement?.side}
        style={contextual && floating.placement ? { top: floating.placement.top, left: floating.placement.left } : undefined}
        onKeyDown={floating.onBarKeyDown}
        onMouseDown={event => {
          // A press on the toolbar's own surface keeps the caret in the field.
          if (event.target === event.currentTarget || (event.target as HTMLElement).matches('.rr-toolbar, .rr-toolbar-group')) event.preventDefault();
        }}
      >
      <div className="rr-toolbar" role="toolbar" aria-label="Formatting" aria-controls="rr-document" ref={toolbarRef}>
        <div className="rr-toolbar-group">
          <select
            className="rr-tool-select"
            aria-label="Font"
            title="Font"
            disabled={off}
            value={format?.font ?? FONTS[0]}
            onChange={event => pick('fontName', event.currentTarget)}
          >
            {FONTS.map(font => (
              <option key={font} value={font}>
                {font}
              </option>
            ))}
          </select>
          <select
            className="rr-tool-select rr-tool-select--size"
            aria-label="Size"
            title="Size"
            disabled={off}
            value={format?.size ?? '3'}
            onChange={event => pick('fontSize', event.currentTarget)}
          >
            {SIZES.map(size => (
              <option key={size.value} value={size.value}>
                {size.label}
              </option>
            ))}
          </select>
        </div>
        {GROUPS.map((group, groupIndex) => (
          <div className="rr-toolbar-group" key={groupIndex}>
            {group.map(spec => {
              const disabled =
                off ||
                (spec.action === 'undo' && !controller?.canUndo()) ||
                (spec.action === 'redo' && !controller?.canRedo());
              const pressed = spec.pressed ? !!format?.[spec.pressed] : false;
              return (
                <button
                  key={spec.label}
                  type="button"
                  className="rr-tool"
                  title={spec.label}
                  aria-label={spec.label}
                  aria-pressed={spec.pressed ? pressed : undefined}
                  disabled={disabled}
                  // keep the selection in the document when a button is pressed
                  onMouseDown={event => event.preventDefault()}
                  onClick={event => {
                    const control = event.currentTarget;
                    const fromKeyboard = document.activeElement === control;
                    if (spec.action === 'undo') {
                      controller?.undo();
                    } else if (spec.action === 'redo') {
                      controller?.redo();
                    } else if (spec.command) {
                      controller?.exec(spec.command);
                    }
                    floating.afterCommand(control, fromKeyboard);
                  }}
                >
                  {spec.icon}
                </button>
              );
            })}
          </div>
        ))}
        <div className="rr-toolbar-group">
          <label className="rr-tool rr-tool--color" title="Text colour">
            <span className="rpt-sr-only">Text colour</span>
            <span className="rr-color-swatch" style={{ background: format?.color ?? '#1c2430' }} aria-hidden="true" />
            <input
              type="color"
              aria-label="Text colour"
              disabled={off}
              value={format?.color ?? '#1c2430'}
              onChange={event => pick('foreColor', event.currentTarget)}
            />
          </label>
        </div>
      </div>
      </div>
      )}
      <ReportCheckControls
        service={service}
        checkEnabled={reportCheckEnabled}
        highlightEnabled={aiHighlightEnabled}
        highlightsVisible={aiHighlightsVisible}
        onToggleHighlights={() => setAiHighlightsVisible(v => !v)}
        documentRef={documentRef}
        visible={active}
      />
      {imageError ? (
        <p className="rr-banner" role="alert" data-testid="letter-image-error">
          {imageError}
        </p>
      ) : null}
      {copyError ? (
        <p className="rr-banner" role="alert" data-testid="section-copy-error">
          <span>{copyError}</span>
          <button type="button" className="rpt-icon-button" aria-label="Dismiss" onClick={() => setCopyError(null)}>
            ×
          </button>
        </p>
      ) : null}
      <span className="rpt-sr-only" role="status" aria-live="polite" data-testid="section-copy-status">
        {copied?.text ?? ''}
      </span>
      <div className={`rr-paper-wrap${aiHighlightsVisible ? '' : ' rr-ai-hl-hidden'}`} ref={paperWrapRef}>
        <div
          id="rr-document"
          className="rr-doc"
          ref={documentRef}
          spellCheck
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
          onPaste={onPaste}
          onClick={onSelectImage}
          onInput={() => {
            // A linked value edited so it no longer matches its measurement is flagged, not kept or dropped silently.
            if (documentRef.current) {
              checkFindingLinkMismatches(documentRef.current, service.getItems());
            }
          }}
          onDragStart={onDragStart}
          onKeyDown={floating.onFieldKeyDown}
          aria-keyshortcuts={floating.visible ? 'Alt+F10 Shift+Tab' : undefined}
        />
        {linkCard ? (
          <div
            className="rr-finding-link-card"
            role="dialog"
            aria-label="Linked measurement"
            data-testid="finding-link-card"
            style={{ top: linkCard.top, left: linkCard.left }}
          >
            <div className="rr-finding-link-head">
              <span className="rr-finding-link-title">
              <strong>
                {linkCard.suggested ? 'Suggested: ' : 'Linked: '}
                {linkCard.label}
              </strong>
              {linkCard.mismatch ? <span className="rr-finding-link-flag"> The text no longer matches this measurement.</span> : null}
              {!linkCard.measurementExists ? <span> (measurement removed)</span> : null}
              {linkCard.jumped === false ? <span> Not shown in the viewer.</span> : null}
              </span>
              <button
                type="button"
                className="rpt-icon-button rr-finding-link-close"
                aria-label="Close linked measurement"
                onClick={closeLinkCard}
              >
                ×
              </button>
            </div>
            {linkCard.src ? (
              <img className="rr-finding-link-image" alt="Key image of the linked measurement" src={linkCard.src} />
            ) : linkCard.loading ? (
              <span className="rr-finding-link-none" role="status">Loading key image…</span>
            ) : (
              <span className="rr-finding-link-none">No key image for this measurement.</span>
            )}
          </div>
        ) : null}
        {sectionCopies.map(section => {
          const done = copied?.ok && copied.name === section.name;
          return (
            <button
              key={section.name}
              type="button"
              className="rr-section-copy"
              data-testid={`copy-section-${section.name}`}
              data-copied={done ? 'true' : undefined}
              aria-label={`Copy ${section.label}`}
              title={done ? copied.text : `Copy ${section.label}`}
              style={{ top: section.top, left: section.left }}
              onClick={() => void copySection(section)}
            >
              {done ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
            </button>
          );
        })}
        {!off && selectedImageId && resizeHandle
          ? CORNERS.map(corner => (
              <button
                key={corner}
                type="button"
                className="rr-image-resize-handle"
                data-corner={corner}
                data-testid={corner === 'se' ? 'image-resize-handle' : `image-resize-handle-${corner}`}
                aria-label={`Resize image from the ${CORNER_LABEL[corner]} corner`}
                style={{ left: resizeHandle[corner].left, top: resizeHandle[corner].top }}
                onPointerDown={onResizeStart(corner)}
              />
            ))
          : null}
      </div>
    </div>
  );
}

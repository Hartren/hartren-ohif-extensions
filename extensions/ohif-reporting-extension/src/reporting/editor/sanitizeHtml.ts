/**
 * Allow-list HTML sanitizer for the report editor.
 *
 * The editor lives in the viewer's own DOM (no iframe), so anything written into it runs with the
 * viewer's privileges. Model output, pasted text, restored drafts and templates all pass through
 * here first.
 *
 * Modes:
 *  - `document`  report content and templates: structure, formatting, images and form controls.
 *  - `generated` text produced by the model: like `document`, but no form controls.
 *  - `paste`     text pasted by the user: formatting tags only, no ids, classes or styles.
 */
export type SanitizeMode = 'document' | 'generated' | 'paste';

const FORMATTING_TAGS = new Set([
  'a', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'sub', 'sup', 'br', 'p', 'div', 'span',
  'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'hr', 'pre', 'code',
]);

const DOCUMENT_TAGS = new Set([
  ...FORMATTING_TAGS,
  'section', 'header', 'footer', 'article', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th',
  'caption', 'colgroup', 'col', 'img', 'figure', 'figcaption', 'label', 'small', 'mark', 'dl', 'dt', 'dd',
]);

const FORM_TAGS = new Set(['input', 'textarea', 'select', 'option', 'optgroup', 'fieldset', 'legend']);

/** Removed together with everything inside them. */
const DROP_WITH_CONTENT = new Set([
  'script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'link', 'meta',
  'base', 'title', 'template', 'noscript', 'svg', 'math', 'audio', 'video', 'source', 'track',
  'canvas', 'form', 'button', 'dialog', 'head',
]);

const SAFE_URL = /^(?:https?:|mailto:|tel:|#|\/(?!\/)|\.{0,2}\/|[^:/?#]*(?:[/?#]|$))/i;
const SAFE_IMAGE_DATA_URL = /^data:image\/(?:png|jpe?g|gif|webp|bmp);base64,[a-z0-9+/=\s]+$/i;

const GLOBAL_ATTRIBUTES = new Set([
  'id', 'class', 'title', 'lang', 'dir', 'role', 'contenteditable', 'colspan', 'rowspan', 'scope',
  'width', 'height', 'align', 'valign', 'start', 'reversed', 'type', 'value', 'checked', 'selected', 'disabled',
  'readonly', 'placeholder', 'name', 'for', 'rows', 'cols', 'min', 'max', 'step', 'maxlength',
  'multiple', 'size', 'alt', 'style', 'href', 'target', 'rel', 'src',
]);

const isDataAttribute = (name: string) => /^data-[a-z0-9_.:-]+$/i.test(name);

function isSafeStyle(value: string): boolean {
  const lowered = value.toLowerCase();
  return !/expression\s*\(|javascript:|vbscript:|@import|behavior\s*:|-moz-binding|url\s*\(\s*['"]?\s*(?!data:image\/)/.test(
    lowered
  );
}

function cleanAttributes(element: Element, mode: SanitizeMode): void {
  const tag = element.tagName.toLowerCase();
  for (const attribute of Array.from(element.attributes)) {
    const name = attribute.name.toLowerCase();
    const value = attribute.value;
    let keep = true;

    if (name.startsWith('on')) {
      keep = false;
    } else if (mode === 'paste') {
      keep = name === 'href' && tag === 'a' && SAFE_URL.test(value.trim());
    } else if (mode === 'generated' && (name === 'id' || name === 'name' || name === 'for' || name === 'class' || isDataAttribute(name))) {
      // Model text must not carry ids (they would duplicate field ids), classes or data-* hooks.
      keep = false;
    } else if (isDataAttribute(name)) {
      keep = true;
    } else if (!GLOBAL_ATTRIBUTES.has(name)) {
      keep = false;
    } else if (name === 'href') {
      keep = SAFE_URL.test(value.trim());
    } else if (name === 'src') {
      const trimmed = value.trim();
      keep = tag === 'img' && (SAFE_URL.test(trimmed) || SAFE_IMAGE_DATA_URL.test(trimmed));
    } else if (name === 'style') {
      keep = isSafeStyle(value);
    } else if (name === 'target') {
      keep = tag === 'a';
    }

    if (!keep) {
      element.removeAttribute(attribute.name);
    }
  }

  if (tag === 'a') {
    if (element.getAttribute('target') === '_blank') {
      element.setAttribute('rel', 'noopener noreferrer');
    }
  }
}

function allowedTag(tag: string, mode: SanitizeMode): boolean {
  if (mode === 'paste') {
    return FORMATTING_TAGS.has(tag);
  }
  if (DOCUMENT_TAGS.has(tag)) {
    return true;
  }
  return mode === 'document' && FORM_TAGS.has(tag);
}

function sanitizeChildren(parent: Node, mode: SanitizeMode): void {
  for (const child of Array.from(parent.childNodes)) {
    if (child.nodeType === 8) {
      // comments can hide conditional markup
      parent.removeChild(child);
      continue;
    }
    if (child.nodeType !== 1) {
      continue;
    }
    const element = child as Element;
    const tag = element.tagName.toLowerCase();

    if (DROP_WITH_CONTENT.has(tag)) {
      parent.removeChild(element);
      continue;
    }

    sanitizeChildren(element, mode);

    if (!allowedTag(tag, mode)) {
      // unknown or disallowed wrapper: keep the text and formatting inside it
      while (element.firstChild) {
        parent.insertBefore(element.firstChild, element);
      }
      parent.removeChild(element);
      continue;
    }

    cleanAttributes(element, mode);
  }
}

/** Returns sanitized markup. Never throws; unparseable input becomes an empty string. */
export function sanitizeHtml(html: string | null | undefined, mode: SanitizeMode = 'document'): string {
  if (html === null || html === undefined || html === '') {
    return '';
  }
  try {
    const doc = new DOMParser().parseFromString(`<body>${String(html)}</body>`, 'text/html');
    sanitizeChildren(doc.body, mode);
    return doc.body.innerHTML;
  } catch {
    return '';
  }
}

/** Escapes text for use inside HTML text or a double-quoted attribute. */
export function escapeHtml(text: unknown): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

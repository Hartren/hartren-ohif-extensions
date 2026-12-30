import { stripAiHighlightSpans } from './aiHighlight';
/**
 * Copy report: the report, or one section of it, on the clipboard as both rich text
 * (text/html, so a word processor keeps headings and bold) and plain text (text/plain, for an
 * EHR or RIS text box). The plain text keeps headings and line breaks, and has no markdown
 * symbols and no hidden characters (zero-width, no-break spaces, soft hyphens, carriage returns).
 *
 * Input is a printable report body: guides, controls and buttons already removed (the same
 * markup as Print and Download). This file has no React and no app imports, so the standalone
 * report editor and the viewer's Reporting use the same copy.
 */

/** Zero-width characters, word joiner, byte-order mark and soft hyphen: dropped. */
const HIDDEN_CHARACTERS = /[\u200B-\u200D\u2060\uFEFF\u00AD]/g;
/** No-break and narrow spaces: a plain space. */
const ODD_SPACES = /[\u00A0\u2007\u202F]/g;

const BLOCKS = new Set([
  "ADDRESS", "ARTICLE", "ASIDE", "BLOCKQUOTE", "DD", "DIV", "DL", "DT", "FIELDSET", "FIGCAPTION", "FIGURE",
  "FOOTER", "FORM", "HR", "MAIN", "NAV", "OL", "P", "PRE", "SECTION", "TABLE", "TBODY", "THEAD",
  "TFOOT", "UL",
]);
/** Headings, and <header>: the viewer's printable report writes its section titles as <header>. */
const HEADINGS = new Set(["H1", "H2", "H3", "H4", "H5", "H6", "HEADER"]);
const SKIPPED = new Set(["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT", "BUTTON", "IMG", "SVG", "CANVAS", "VIDEO", "AUDIO", "IFRAME", "OBJECT"]);

/** Line breaks as \n only, hidden characters dropped, odd spaces made plain. */
export function cleanCopyText(text: unknown): string {
  return String(text ?? "").replace(/\r\n?/g, "\n").replace(HIDDEN_CHARACTERS, "").replace(ODD_SPACES, " ");
}

/** Inline markdown left in report text (**bold**, __bold__, *italic*, `code`, ~~struck~~): the words only. */
function stripInlineMarkdown(text: string): string {
  return text
    .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, "$1")
    .replace(/__(?=\S)([\s\S]*?\S)__/g, "$1")
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, "$1")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?![\w*])/g, "$1$2")
    .replace(/\*\*|__/g, "");
}

/** One line of plain text: markdown headings, bullets and quotes made plain. */
function plainLine(line: string): string {
  let out = line.replace(/[ \t]+/g, " ").trim();
  out = out.replace(/^#{1,6}\s+/, "").replace(/^>\s?/, "").replace(/^[-*+]\s+/, "• ");
  // A list item whose text starts with a markdown bullet or heading mark: one marker only.
  out = out.replace(/^(•|\d+\.)\s+(?:[-*+]|#{1,6})\s+/, "$1 ");
  return stripInlineMarkdown(out).trim();
}

/**
 * The plain text of a report body. Headings stand on their own line with a blank line before;
 * paragraphs, list items, table rows and <br> break lines; a numbered list keeps its numbers.
 */
export function reportPlainText(root: Node | null | undefined): string {
  if (!root) return "";
  let out = "";
  const breakLine = (blank = false) => {
    out = out.replace(/[ \t]+$/, "");
    if (!out) return;
    if (blank) out = out.replace(/\n*$/, "\n\n");
    else if (!out.endsWith("\n")) out += "\n";
  };
  const walk = (node: Node): void => {
    if (node.nodeType === 3) {
      out += cleanCopyText(node.nodeValue).replace(/\s+/g, " ");
      return;
    }
    if (node.nodeType !== 1) return;
    const element = node as HTMLElement;
    const tag = element.tagName.toUpperCase();
    if (SKIPPED.has(tag) || element.hidden || element.getAttribute("aria-hidden") === "true") return;
    if (tag === "BR") {
      out = out.replace(/[ \t]+$/, "") + "\n";
      return;
    }
    if (HEADINGS.has(tag)) {
      breakLine(true);
      node.childNodes.forEach(walk);
      breakLine();
      return;
    }
    if (tag === "LI") {
      breakLine();
      const list = element.parentElement;
      if (list && list.tagName.toUpperCase() === "OL") {
        const start = Number(list.getAttribute("start")) || 1;
        const index = Array.from(list.children).filter((child) => child.tagName.toUpperCase() === "LI").indexOf(element);
        out += `${start + index}. `;
      } else {
        out += "• ";
      }
      node.childNodes.forEach(walk);
      breakLine();
      return;
    }
    if (tag === "TR") {
      breakLine();
      const cells = Array.from(element.children).filter((cell) => /^T[DH]$/i.test(cell.tagName));
      cells.forEach((cell, index) => {
        if (index) out += "\t";
        cell.childNodes.forEach(walk);
      });
      breakLine();
      return;
    }
    const block = BLOCKS.has(tag);
    if (block) breakLine();
    node.childNodes.forEach(walk);
    if (block) breakLine();
  };
  walk(root);
  const lines = cleanCopyText(out).split("\n").map((line) => (line.includes("\t") ? line.split("\t").map(plainLine).join("\t") : plainLine(line)));
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Attributes that can carry a script or a link, and are only kept when the URL is safe. */
const URL_ATTRIBUTES = ["href", "src", "xlink:href", "action", "formaction"];
/** javascript:, vbscript: and data: URLs. */
const UNSAFE_URL = /^(?:javascript|vbscript|data):/i;

/** Event handlers (on*) and unsafe URLs removed, so nothing pasted from the copy can run. */
function stripActiveAttributes(element: Element): void {
  Array.from(element.attributes).forEach(({ name, value }) => {
    const key = name.toLowerCase();
    // Browsers ignore spaces and control characters inside a scheme ("java\tscript:").
    const url = Array.from(value).filter((ch) => ch.charCodeAt(0) > 0x20 && ch.charCodeAt(0) !== 0x7f).join("");
    const script = /expression\(|javascript:/i.test(url);
    // data-source-items: which report items a field came from (editor only, never in a copy).
    if (key.startsWith("on") || key === "srcdoc" || key === "data-source-items" || (key === "style" && script) || (URL_ATTRIBUTES.includes(key) && UNSAFE_URL.test(url))) {
      element.removeAttribute(name);
    }
  });
}

/**
 * The rich-text copy of a report body: the same markup with images, scripts and buttons removed,
 * event handlers and javascript: links removed, hidden characters dropped and markdown symbols
 * taken out of the text.
 */
export function reportClipboardHtml(root: Element | null | undefined): string {
  if (!root) return "";
  const clone = root.cloneNode(true) as Element;
  clone.querySelectorAll("script, style, template, noscript, button, img, svg, canvas, video, audio, iframe, object, embed, frame, frameset, input, select, textarea, link, meta, base, [hidden], [aria-hidden='true']").forEach((node) => node.remove());
  [clone, ...Array.from(clone.querySelectorAll("*"))].forEach(stripActiveAttributes);
  const doc = clone.ownerDocument;
  const walker = doc.createTreeWalker(clone, 4);
  const texts: Node[] = [];
  while (walker.nextNode()) texts.push(walker.currentNode);
  texts.forEach((node) => { node.nodeValue = stripInlineMarkdown(cleanCopyText(node.nodeValue).replace(/\n/g, " ")); });
  stripAiHighlightSpans(clone);
  const html = clone.tagName.toUpperCase() === "BODY" ? clone.innerHTML : clone.outerHTML;
  return `<meta charset="utf-8"><div>${html.trim()}</div>`;
}

export interface ReportCopy {
  text: string;
  html?: string;
}

/** Where the copy goes; each defaults to the browser's own (tests pass their own). */
export interface ClipboardEnv {
  window?: Window & typeof globalThis;
  clipboard?: Partial<Pick<Clipboard, "write" | "writeText">>;
  ClipboardItem?: typeof ClipboardItem;
  Blob?: typeof Blob;
}

/**
 * Puts the copy on the clipboard: one ClipboardItem with text/plain and text/html, or, where the
 * browser has no ClipboardItem or refuses it, the plain text alone. Resolves "rich" or "text";
 * rejects when the clipboard cannot be written at all.
 */
export async function writeReportToClipboard({ text, html }: ReportCopy, env: ClipboardEnv = {}): Promise<"rich" | "text"> {
  const view = env.window ?? (typeof window !== "undefined" ? window : undefined);
  const clipboard = env.clipboard ?? view?.navigator?.clipboard;
  const Item = env.ClipboardItem ?? view?.ClipboardItem;
  const BlobType = env.Blob ?? view?.Blob ?? (typeof Blob !== "undefined" ? Blob : undefined);
  if (!clipboard) throw new Error("The clipboard is not available.");
  if (html && Item && BlobType && typeof clipboard.write === "function") {
    try {
      await clipboard.write([new Item({
        "text/plain": new BlobType([text], { type: "text/plain" }),
        "text/html": new BlobType([html], { type: "text/html" }),
      })]);
      return "rich";
    } catch {
      // Refused (permission, an unsupported type): the plain text still goes on the clipboard.
    }
  }
  if (typeof clipboard.writeText !== "function") throw new Error("The clipboard is not available.");
  await clipboard.writeText(text);
  return "text";
}

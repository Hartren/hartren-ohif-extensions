import { frameFromMeasurement, keyImageIdentity, parseKeyImageId } from "./keyImageIdentity";

/**
 * Finding to measurement links in the generated draft.
 *
 * After Generate, a sentence of the draft that renders a finding already linked to a viewer measurement
 * (Report data link, linked or suggested) is wrapped in
 *   <span class="finding-link" data-finding-link="<linkId>" data-finding="<findingId>"
 *         data-measurement="<measurementId>" data-link-state="linked|suggested"
 *         data-link-text="<sentence when linked>" [data-key-image="<keyImageId>"] [data-link-mismatch="true"]>…</span>
 * The span is part of the letter, so it is saved with the draft, kept by Sign, and carried into exports.
 * Only links the report already has are written: a value that was never measured in the viewer stays plain text.
 * Clicking a span shows the measurement and its key image (and jumps the viewer when there is one).
 * When the reader edits the sentence so its size no longer matches the measurement, the span is flagged
 * (data-link-mismatch) instead of being kept or dropped silently.
 */

export const FINDING_LINK_ATTRIBUTE = "data-finding-link";
export const FINDING_LINK_CLASS = "finding-link";
export const FINDING_LINK_MISMATCH_ATTRIBUTE = "data-link-mismatch";
export const FINDING_LINK_FLAG_CLASS = "finding-link-flag";
export const FINDING_LINK_SELECTOR = "span[" + FINDING_LINK_ATTRIBUTE + "]";

const SOURCE_ITEMS_ATTRIBUTE = "data-source-items";
const ID = /^[\w-]{1,64}$/;

const typeOf = (item: any) => String(item?.itemType ?? item?.ItemType ?? "").trim().toLowerCase();
const idOf = (item: any) => String(item?.itemID ?? item?.itemId ?? item?.ItemID ?? "");
const textOf = (item: any) => String(item?.itemText ?? item?.ItemText ?? "");

function rowOf(item: any): any {
  try {
    const parsed = JSON.parse(textOf(item));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

// ---- sizes ---------------------------------------------------------------------------------------------------

const SIZE = /(?<![\w.])(\d+(?:[.,]\d+)?)(?:\s*(?:x|×|by)\s*(\d+(?:[.,]\d+)?))?(?:\s*(?:x|×|by)\s*(\d+(?:[.,]\d+)?))?\s*(mm|millimet(?:er|re)s?|cm|centimet(?:er|re)s?)\b/gi;

function unitOf(unit: unknown): "mm" | "cm" | null {
  const u = String(unit ?? "").trim().toLowerCase();
  if (u === "mm" || u.startsWith("millimet")) return "mm";
  if (u === "cm" || u.startsWith("centimet")) return "cm";
  return null;
}

/** Sizes written in text: each number with its unit and decimals, e.g. "12 x 8 mm" gives two. */
export function sizesIn(text: unknown): Array<{ value: number; unit: string | null; decimals: number }> {
  const out: Array<{ value: number; unit: string | null; decimals: number }> = [];
  for (const match of String(text ?? "").matchAll(SIZE)) {
    const unit = unitOf(match[4]);
    for (const part of [match[1], match[2], match[3]]) {
      if (part == null) continue;
      const t = part.replace(",", ".");
      out.push({ value: Number(t), unit, decimals: t.includes(".") ? t.length - t.indexOf(".") - 1 : 0 });
    }
  }
  return out;
}

function numbersOf(value: unknown): Array<{ value: number; decimals: number }> {
  return String(value ?? "").split(/[xX×]/).map((p) => p.trim()).filter(Boolean)
    .map((p) => ({ value: Number(p.replace(",", ".")), decimals: p.replace(",", ".").includes(".") ? p.replace(",", ".").length - p.replace(",", ".").indexOf(".") - 1 : 0 }))
    .filter((n) => Number.isFinite(n.value));
}

const toMm = (n: number, unit: string) => (unit === "cm" ? n * 10 : n);

/** A size in the text equals the measurement, within the text's own rounding (mm or cm). */
function sizeMatches(size: any, measured: any): boolean {
  if (!size.unit || !measured.unit) return false;
  const inTextUnit = size.unit === measured.unit ? measured.value : measured.unit === "mm" ? measured.value / 10 : measured.value * 10;
  return Math.abs(inTextUnit - size.value) <= 0.5 * Math.pow(10, -size.decimals) + 1e-9;
}

/** The measurement's amounts: its value (one or more axes) with its unit. */
function amountsOf(row: any, snapshot: any): Array<{ value: number; unit: string }> {
  const pick = (value: unknown, unit: unknown) => {
    const u = unitOf(unit);
    const nums = numbersOf(value);
    return u && nums.length ? nums.map((n) => ({ value: n.value, unit: u })) : null;
  };
  return pick(row?.value, row?.unit) || pick(snapshot?.value, snapshot?.unit) || [];
}

// ---- words ---------------------------------------------------------------------------------------------------

const STOP = new Set(["the", "and", "with", "without", "for", "from", "this", "that", "are", "was", "were", "has", "have", "there", "which",
  "measuring", "measures", "measure", "measured", "seen", "noted", "also", "again", "about", "approximately", "size"]);

const normalize = (text: unknown) => " " + String(text ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() + " ";

function words(text: unknown): Set<string> {
  return new Set(normalize(text).split(" ").filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !STOP.has(w) && !unitOf(w)));
}

/** Every word of the finding (three letters or more, no stop words, numbers or units) is in the sentence. */
function renders(sentence: string, findingText: string): boolean {
  const own = words(findingText);
  if (!own.size) return false;
  const inside = words(sentence);
  return [...own].every((w) => inside.has(w));
}

function sharesWords(sentence: string, findingText: string): boolean {
  const own = words(findingText);
  const inside = words(sentence);
  return [...own].some((w) => inside.has(w));
}

// ---- links of the report -------------------------------------------------------------------------------------

/**
 * The links a draft can carry: each finding's confirmed linked links whose measurement row still exists
 * and was not removed. Returns [{ linkId, findingId, findingText, measurementId, state, keyImageId, amounts }].
 */
export function draftLinkCandidates(items: any): any[] {
  const list = Array.isArray(items) ? items : [];
  const measurements = new Map(list.filter((i) => typeOf(i) === "measurement").map((i) => [idOf(i), i]));
  const out: any[] = [];
  for (const finding of list.filter((i) => typeOf(i) === "finding")) {
    for (const link of Array.isArray(finding?.links) ? finding.links : []) {
      if (!link || link.state !== "linked") continue;
      const measurementId = String(link.measurementItemId ?? "");
      const row = measurements.get(measurementId);
      if (!row || link.measurementRemoved) continue;
      const linkId = String(link.linkId ?? "");
      if (!ID.test(linkId) || !ID.test(idOf(finding)) || !ID.test(measurementId)) continue;
      const keyImageId = link.keyImageItemId && ID.test(String(link.keyImageItemId)) ? String(link.keyImageItemId) : null;
      out.push({
        linkId, findingId: idOf(finding), findingText: textOf(finding), measurementId, state: link.state, keyImageId,
        amounts: amountsOf(rowOf(row), link.snapshot),
        label: labelOf(rowOf(row), link.snapshot),
      });
    }
  }
  return out;
}

function labelOf(row: any, snap: any): string {
  const name = String(row?.name ?? snap?.label ?? "").trim();
  const amount = [row?.value ?? snap?.value, row?.unit ?? snap?.unit].map((p) => String(p ?? "").trim()).filter(Boolean).join(" ");
  const where = String(row?.location ?? snap?.location ?? "").replace(/\s+/g, " ").trim();
  return [name, amount].filter(Boolean).join(" ") + (where ? " · " + where : "") || "Measurement";
}

// ---- sentences in the DOM ------------------------------------------------------------------------------------

const BLOCKS = new Set(["P", "DIV", "LI", "UL", "OL", "SECTION", "TD", "TH", "TR", "TABLE", "H1", "H2", "H3", "H4", "BLOCKQUOTE", "ARTICLE"]);

/** Text segments of a field: runs of text nodes separated by <br> or block boundaries, each split into sentences. */
function sentencesOf(field: Element): any[] {
  const doc = field.ownerDocument;
  const segments: Text[][] = [];
  let current: Text[] = [];
  const flush = () => { if (current.length) segments.push(current); current = []; };
  const visit = (node: Node) => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 3) current.push(child as Text);
      else if (child.nodeType === 1) {
        if ((child as Element).tagName === "BR") { flush(); continue; }
        const block = BLOCKS.has((child as Element).tagName);
        if (block) flush();
        visit(child);
        if (block) flush();
      }
    }
  };
  visit(field);
  flush();
  const sentences: any[] = [];
  for (const nodes of segments) {
    let text = "";
    const spans = nodes.map((node: Text) => { const start = text.length; text += node.nodeValue; return { node, start, end: text.length }; });
    const re = /(?:[^.!?;\n]|\.(?!\s|$)|[!?](?!\s|$)|;(?!\s|$))+(?:[.!?;]+(?=\s|$)|$)/g;
    let m;
    while ((m = re.exec(text))) {
      let start = m.index;
      let end = m.index + m[0].length;
      while (start < end && /\s/.test(text[start])) start++;
      while (end > start && /\s/.test(text[end - 1])) end--;
      if (end > start) sentences.push({ text: text.slice(start, end), start, end, spans, doc });
    }
  }
  return sentences;
}

function pointAt(sentence: any, offset: number): { node: Text; offset: number } | null {
  for (const span of sentence.spans as any[]) {
    if (offset >= span.start && offset <= span.end) return { node: span.node, offset: offset - span.start };
  }
  return null;
}

function linkAncestor(node: Node | null | undefined, field: Node): Element | null {
  let n: any = node?.nodeType === 1 ? node : node?.parentNode;
  while (n && n !== field) {
    if (n.nodeType === 1 && n.hasAttribute?.(FINDING_LINK_ATTRIBUTE)) return n;
    n = n.parentNode;
  }
  return null;
}

function wrapSentence(field: Element, sentence: any, candidate: any): HTMLElement | null {
  const a = pointAt(sentence, sentence.start);
  const b = pointAt(sentence, sentence.end);
  if (!a || !b) return null;
  if (linkAncestor(a.node, field) || linkAncestor(b.node, field)) return null;
  const doc = field.ownerDocument;
  const range = doc.createRange();
  try {
    range.setStart(a.node, a.offset);
    range.setEnd(b.node, b.offset);
    const span = doc.createElement("span");
    span.setAttribute(FINDING_LINK_ATTRIBUTE, candidate.linkId);
    span.setAttribute("data-finding", candidate.findingId);
    span.setAttribute("data-measurement", candidate.measurementId);
    span.setAttribute("data-link-state", candidate.state);
    span.setAttribute("data-link-text", sentence.text);
    if (candidate.keyImageId) span.setAttribute("data-key-image", candidate.keyImageId);
    span.className = FINDING_LINK_CLASS + (candidate.state === "suggested" ? " finding-link-suggested" : "");
    span.setAttribute("title", linkTitle(candidate));
    try {
      range.surroundContents(span);
    } catch {
      span.appendChild(range.extractContents());
      range.insertNode(span);
    }
    return span;
  } catch {
    return null;
  }
}

function linkTitle(candidate: any): string {
  return (candidate.state === "suggested" ? "Suggested link: " : "Linked measurement: ") + candidate.label;
}

function unwrap(span: Element): void {
  const parent = span.parentNode;
  if (!parent) return;
  (span as Element).querySelectorAll("." + FINDING_LINK_FLAG_CLASS).forEach(flag => flag.remove());
  while (span.firstChild) parent.insertBefore(span.firstChild, span);
  parent.removeChild(span);
  parent.normalize?.();
}

function sentenceTextOf(span: Element): string {
  const clone = span.cloneNode(true) as Element;
  clone.querySelectorAll("." + FINDING_LINK_FLAG_CLASS).forEach((flag) => flag.remove());
  return String(clone.textContent ?? "").replace(/\s+/g, " ").trim();
}

// ---- public API ----------------------------------------------------------------------------------------------

/**
 * After Generate: writes the links into the draft. Existing spans are checked first: a span whose link or
 * measurement no longer exists is unwrapped (its text stays); a span whose sentence the reader changed keeps
 * its flag state. Then every sentence that renders a linked finding and is not linked yet gets that link.
 * fields: the letter root. Returns the number of spans now in the letter.
 */
export function linkGeneratedFindings(root: ParentNode | null | undefined, items: any): number {
  if (!root?.querySelectorAll) return 0;
  const candidates = draftLinkCandidates(items);
  const byLink = new Map(candidates.map((c) => [c.linkId, c]));

  root.querySelectorAll(FINDING_LINK_SELECTOR).forEach((span) => {
    const candidate = byLink.get(span.getAttribute(FINDING_LINK_ATTRIBUTE));
    if (!candidate) { unwrap(span); return; }
    // Refresh what the link says now (state, key image), keep the reader's flag decision to the check below.
    span.setAttribute("data-link-state", candidate.state);
    if (candidate.keyImageId) span.setAttribute("data-key-image", candidate.keyImageId);
    span.className = FINDING_LINK_CLASS + (candidate.state === "suggested" ? " finding-link-suggested" : "") + (span.hasAttribute(FINDING_LINK_MISMATCH_ATTRIBUTE) ? " finding-link-mismatch" : "");
    span.setAttribute("title", linkTitle(candidate));
  });

  // Generated fields cite their sources; a finding listed under Other cites itself on its line.
  const fields = Array.from(root.querySelectorAll("[" + SOURCE_ITEMS_ATTRIBUTE + "], [data-rr-unplaced] [data-report-item]"));
  for (const field of fields) {
    const own = field.hasAttribute(SOURCE_ITEMS_ATTRIBUTE) ? "" : field.getAttribute("data-report-item") || "";
    const cited = new Set(((field.getAttribute(SOURCE_ITEMS_ATTRIBUTE) || "") + " " + own).split(/\s+/).filter(Boolean));
    const linkedHere = new Set<string | null>(Array.from(field.querySelectorAll(FINDING_LINK_SELECTOR)).map((s) => s.getAttribute(FINDING_LINK_ATTRIBUTE)));
    const usable = candidates.filter((c) => (cited.has(c.findingId) || cited.has(c.measurementId)) && !linkedHere.has(c.linkId));
    if (!usable.length) continue;
    for (const sentence of sentencesOf(field)) {
      const start = pointAt(sentence, sentence.start);
      if (!start || linkAncestor(start.node, field)) continue;
      const sizes = sizesIn(sentence.text);
      const fitting = usable.filter((c) => {
        if (linkedHere.has(c.linkId)) return false;
        const carriesValue = c.amounts.length > 0 && sizes.some((s) => c.amounts.some((a: any) => sizeMatches(s, a)));
        if (cited.has(c.findingId) && renders(sentence.text, c.findingText)) {
          // Confirmed linked finding: stay clickable even when dictated size disagrees with the measured value;
          // checkFindingLinkMismatches surfaces the discrepancy on this span.
          return true;
        }
        // The sentence does not repeat the finding: it must carry the measurement's value and share a word with the finding.
        return carriesValue && sharesWords(sentence.text, c.findingText);
      });
      const linkIds = new Set(fitting.map((c) => c.linkId));
      if (linkIds.size !== 1) continue; // none, or ambiguous: plain text
      const span = wrapSentence(field, sentence, fitting[0]);
      if (span) linkedHere.add(fitting[0].linkId);
    }
  }
  checkFindingLinkMismatches(root, items);
  return root.querySelectorAll(FINDING_LINK_SELECTOR).length;
}

/**
 * Flags every linked sentence whose size no longer matches its measurement, and clears the flag when it matches
 * again. A sentence that lost its size is flagged too. Links whose measurement has no size are not checked.
 * A span whose link is gone from the report is left as is here (regenerate removes it).
 * Returns true when a flag changed.
 */
export function checkFindingLinkMismatches(root: ParentNode | null | undefined, items: any): boolean {
  if (!root?.querySelectorAll) return false;
  const byLink = new Map(draftLinkCandidates(items).map((c) => [c.linkId, c]));
  let changed = false;
  root.querySelectorAll(FINDING_LINK_SELECTOR).forEach((span) => {
    const candidate = byLink.get(span.getAttribute(FINDING_LINK_ATTRIBUTE));
    const flagged = span.getAttribute(FINDING_LINK_MISMATCH_ATTRIBUTE) === "true";
    if (!candidate || !candidate.amounts.length) {
      if (flagged) {
        span.removeAttribute(FINDING_LINK_MISMATCH_ATTRIBUTE);
        span.classList.remove("finding-link-mismatch");
        changed = true;
      }
      return;
    }
    const sizes = sizesIn(sentenceTextOf(span));
    // Never flag sentences that contain no measurement/size as measurement mismatches.
    const mismatch = sizes.length > 0 && !sizes.some((s) => candidate.amounts.some((a: any) => sizeMatches(s, a)));
    if (mismatch && !flagged) {
      span.setAttribute(FINDING_LINK_MISMATCH_ATTRIBUTE, "true");
      span.classList.add("finding-link-mismatch");
      changed = true;
    } else if (!mismatch && flagged) {
      span.removeAttribute(FINDING_LINK_MISMATCH_ATTRIBUTE);
      span.classList.remove("finding-link-mismatch");
      changed = true;
    }
  });
  return changed;
}

/** The linked sentence a click landed on, or null. */
export function findingLinkFromEvent(target: any, root?: ParentNode | null): Element | null {
  const node = target?.nodeType === 1 ? target : target?.parentNode;
  const span = node?.closest?.(FINDING_LINK_SELECTOR);
  return span && (!root || root.contains(span)) ? span : null;
}

const identityParts = (identity: string) => {
  const [series, instance, frame] = identity.split("|");
  return { series: series.slice(2), instance: instance.slice(2), frame: frame ? frame.slice(2) : null };
};

/** True when a Key image identity and a measurement identity name the same image and frame. */
function sameImage(imageIdentity: string, measurementIdentity: string): boolean {
  const image = identityParts(imageIdentity);
  const measured = identityParts(measurementIdentity);
  if (image.series !== measured.series || image.instance !== measured.instance) return false;
  // An identity without a frame names the only frame of a single-frame image.
  return image.frame === null || measured.frame === null || image.frame === measured.frame;
}

/**
 * The Key image of the image a measurement was drawn on, found by the structured series, instance
 * and frame identity, whether the image was captured automatically or added by hand.
 */
export function keyImageOfMeasurement(items: any, measurementId: string | null | undefined): any {
  const list = Array.isArray(items) ? items : [];
  const measurement = measurementId ? list.find((i) => idOf(i) === String(measurementId) && typeOf(i) === "measurement") : null;
  if (!measurement) return null;
  const row = rowOf(measurement);
  const wanted = keyImageIdentity({
    series: row.series != null ? String(row.series) : undefined,
    instance: row.instance != null ? String(row.instance) : undefined,
    frame: row.frame != null ? String(row.frame) : frameFromMeasurement(row),
  });
  if (!wanted) return null;
  const study = row.studyUid ? String(row.studyUid) : null;
  return (
    list.find((i) => {
      if (typeOf(i) !== "image") return false;
      const parsed = parseKeyImageId(i.imageId);
      if (!parsed || !sameImage(parsed.identity, wanted)) return false;
      const imageStudy = i.studyUid ? String(i.studyUid) : null;
      return !study || !imageStudy || study === imageStudy;
    }) ?? null
  );
}

/**
 * What to show beside a clicked linked sentence: the measurement label, its state, whether it is flagged,
 * and the key image item (or null). Reads the live items, so it follows edits to the measurement.
 */
export function findingLinkDetails(span: Element | null | undefined, items: any): any {
  if (!span) return null;
  const list = Array.isArray(items) ? items : [];
  const linkId = span.getAttribute(FINDING_LINK_ATTRIBUTE);
  const candidate = draftLinkCandidates(list).find((c) => c.linkId === linkId);
  const measurementId = candidate?.measurementId ?? span.getAttribute("data-measurement");
  const keyImageId = candidate?.keyImageId ?? span.getAttribute("data-key-image");
  const stored = keyImageId ? list.find((i) => idOf(i) === keyImageId && typeOf(i) === "image") : null;
  // The stored key image is the one that existed when the link was made. When there was none, or it
  // was removed and added again, use the Key image of the same image as the measurement now.
  const image = stored ?? keyImageOfMeasurement(list, measurementId);
  return {
    linkId,
    measurementId,
    suggested: (candidate?.state ?? span.getAttribute("data-link-state")) === "suggested",
    mismatch: span.getAttribute(FINDING_LINK_MISMATCH_ATTRIBUTE) === "true",
    label: candidate?.label ?? "Measurement",
    measurementExists: !!candidate,
    keyImageItemId: image ? idOf(image) : null,
    keyImageItem: image ?? null,
  };
}

/** The links written in a letter, for structured exports. */
export interface LetterFindingLink {
  linkId: string | null;
  findingId: string | null;
  measurementId: string | null;
  state: string | null;
  text: string;
  mismatch: boolean;
}

export function letterFindingLinks(letterHtml: string | null | undefined, parse: (html: string) => Document): LetterFindingLink[] {
  if (!letterHtml || typeof parse !== "function") return [];
  const doc = parse(letterHtml);
  return Array.from(doc.querySelectorAll(FINDING_LINK_SELECTOR)).map((span) => ({
    linkId: span.getAttribute(FINDING_LINK_ATTRIBUTE),
    findingId: span.getAttribute("data-finding"),
    measurementId: span.getAttribute("data-measurement"),
    state: span.getAttribute("data-link-state"),
    text: sentenceTextOf(span),
    mismatch: span.getAttribute(FINDING_LINK_MISMATCH_ATTRIBUTE) === "true",
  }));
}

/** Export: a flagged link says so in print, where the editor's colour is not relied on. */
export function markMismatchesForExport(clone: ParentNode | null | undefined): void {
  clone?.querySelectorAll?.(FINDING_LINK_SELECTOR + "[" + FINDING_LINK_MISMATCH_ATTRIBUTE + '="true"]').forEach((span) => {
    if (span.querySelector(":scope > ." + FINDING_LINK_FLAG_CLASS)) return;
    const flag = (clone.ownerDocument ?? (clone as Document)).createElement("sup");
    flag.className = FINDING_LINK_FLAG_CLASS;
    flag.textContent = " [linked value edited]";
    span.appendChild(flag);
  });
}

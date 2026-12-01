/**
 * The Key images block: one rule for where a key image goes, shared by
 * the standalone report editor and the viewer. Keep the two copies of this file byte-identical.
 *
 * The block is the viewer's own "Key images" section (`[data-key-images]`) or a template's images block
 * (`.image-section-body`). Inside it every picture sits in its own holder in the grid:
 *
 *   <div class="image-section-body"><div class="sc-image-container">
 *     <div id="image{itemID}" class="key-image__item"><img class="key-image-img" data-report-item="{itemID}" ...></div>
 *   </div></div>
 *
 * A picture outside its holder, or a holder left empty, is what made images impossible to select or resize.
 *
 * A letter with no block gets one when a picture is added anywhere but a field: the viewer's own
 * "Key images" section, after the last section and before the signature (`insertKeyImagesBlock`).
 */

export const KEY_IMAGES_BLOCK_ATTR = "data-key-images";
export const KEY_IMAGES_BODY_CLASS = "image-section-body";
export const KEY_IMAGE_GRID_CLASS = "sc-image-container";
export const KEY_IMAGE_HOLDER_CLASS = "key-image__item";
export const KEY_IMAGE_CLASS = "key-image-img";
export const KEY_IMAGES_LABEL = "Key images";
export const SIGNATURE_SELECTOR = "[data-signature], .signature, .rr-signature";

/** Width of a picture in the grid when it comes with none, or with a percentage of the page (the viewer's thumbnail width). */
export const KEY_IMAGE_WIDTH = "217px";

/** Classes that only mark the screen (the selected picture, a just-placed picture). Never saved. */
export const TRANSIENT_IMAGE_CLASSES = ["is-selected", "hartren-new"];

const IMAGE_ITEM_SELECTOR = "img[data-report-item]";

function elementOf(node) {
  if (!node) return null;
  if (node.nodeType === 1) return node;
  return node.parentElement || null;
}

/** The element a drop target or caret stands for (a node, or the start of a Range). */
function spotElementOf(node) {
  const start = node && typeof node.startContainer !== "undefined" && node.nodeType === undefined ? node.startContainer : node;
  return elementOf(start);
}

/** Whether a drop spot is in a field (an AI field's box or a typed field), where a picture may sit in the text. */
export function isFieldSpot(node, root) {
  const element = spotElementOf(node);
  if (!element || !element.closest || (root && !root.contains(element))) return false;
  const field = element.closest("[data-generative]") || element.closest("[data-field-type]");
  if (!field || field.tagName === "SECTION" || field.getAttribute("data-field-type") === "INLINEFIELD") return false;
  return !root || root.contains(field);
}

function idOf(img) {
  return (img && img.getAttribute && img.getAttribute("data-report-item")) || "";
}

/** The Key images block `node` is in (a node, or the start of a Range), or null. */
export function keyImagesBlockOf(node, root) {
  const element = spotElementOf(node);
  const block = element && element.closest ? element.closest(`[${KEY_IMAGES_BLOCK_ATTR}], .${KEY_IMAGES_BODY_CLASS}`) : null;
  if (!block || (root && !root.contains(block))) return null;
  return block;
}

/** The letter's Key images block, if it has one (the viewer's own block first). */
export function letterKeyImagesBlock(root) {
  if (!root || !root.querySelector) return null;
  return root.querySelector(`[${KEY_IMAGES_BLOCK_ATTR}]`) || root.querySelector(`.${KEY_IMAGES_BODY_CLASS}`);
}

/**
 * Adds the viewer's own "Key images" section (`section#KeyImages[data-key-images=auto]`, heading "Key images")
 * before the signature when there is one, else after the last top-level section, else at the end of
 * `.panel-body` or the letter. `body` is its content (an `.image-section-body`); an empty one is made when none
 * is given. Returns the section.
 */
export function insertKeyImagesBlock(root, body = null) {
  const doc = root.ownerDocument;
  const block = doc.createElement("section");
  block.setAttribute("id", "KeyImages");
  block.setAttribute("data-section-name", "KeyImages");
  block.setAttribute(KEY_IMAGES_BLOCK_ATTR, "auto");
  block.className = "form-section rr-key-images";
  const heading = doc.createElement("h4");
  heading.setAttribute("style", "margin-top: 0.5rem;margin-bottom: 0.5rem;");
  heading.textContent = KEY_IMAGES_LABEL;
  block.append(heading);
  if (body) block.append(body);
  else keyImageGridOf(block);
  const signature = root.querySelector(SIGNATURE_SELECTOR);
  if (signature && signature.parentNode && root.contains(signature)) {
    signature.parentNode.insertBefore(block, signature);
    return block;
  }
  const sections = Array.from(root.querySelectorAll("section[data-section-name]")).filter((section) => section !== block);
  const top = sections.filter((section) => !sections.some((other) => other !== section && other.contains(section)));
  const last = top[top.length - 1];
  if (last && last.parentNode) {
    last.parentNode.insertBefore(block, last.nextSibling);
    return block;
  }
  (root.querySelector(".panel-body") || root).append(block);
  return block;
}

/** The grid of a Key images block, created (with its body) when the block has none. */
export function keyImageGridOf(block) {
  const doc = block.ownerDocument;
  let body = block.classList.contains(KEY_IMAGES_BODY_CLASS) ? block : block.querySelector(`.${KEY_IMAGES_BODY_CLASS}`);
  if (!body) {
    body = doc.createElement("div");
    body.className = KEY_IMAGES_BODY_CLASS;
    block.appendChild(body);
  }
  let grid = body.querySelector(`.${KEY_IMAGE_GRID_CLASS}`);
  if (!grid) {
    grid = doc.createElement("div");
    grid.className = KEY_IMAGE_GRID_CLASS;
    body.appendChild(grid);
  }
  return grid;
}

/** The holder a picture sits in, or null. */
export function keyImageHolderOf(img) {
  const holder = img && img.parentElement && img.parentElement.closest ? img.parentElement.closest(`.${KEY_IMAGE_HOLDER_CLASS}`) : null;
  return holder || null;
}

/** A new holder for one picture, the same as the viewer renders: `<div id="image{id}" class="key-image__item">`. */
export function createKeyImageHolder(doc, id) {
  const holder = doc.createElement("div");
  if (id) holder.setAttribute("id", `image${id}`);
  holder.className = KEY_IMAGE_HOLDER_CLASS;
  return holder;
}

/** Removes a holder that no longer holds a picture. */
export function removeEmptyKeyImageHolder(holder) {
  if (holder && holder.isConnected !== false && !holder.querySelector("img")) holder.remove();
}

/** Removes a picture together with its holder. */
export function removeKeyImage(img) {
  if (!img) return;
  const holder = keyImageHolderOf(img);
  img.remove();
  removeEmptyKeyImageHolder(holder);
}

/**
 * Puts `img` in the block's grid, in its own holder (its current one when it has one), at `placeholder`
 * when the drop placeholder is in the block, else at the end of the grid. Returns the holder.
 */
export function placeInKeyImagesBlock(img, block, placeholder) {
  const doc = block.ownerDocument;
  const grid = keyImageGridOf(block);
  const previous = keyImageHolderOf(img);
  const holder = previous || createKeyImageHolder(doc, idOf(img));
  if (img.parentNode !== holder) holder.appendChild(img);
  img.classList.add(KEY_IMAGE_CLASS);
  // A percentage would be of the holder, which is only as wide as the picture: use the thumbnail width.
  const width = img.getAttribute("width") || "";
  if (!width || /%\s*$/.test(width)) {
    img.setAttribute("width", KEY_IMAGE_WIDTH);
    img.style.width = KEY_IMAGE_WIDTH;
    img.style.maxWidth = "100%";
  }
  const at = placeholder && block.contains(placeholder) ? placeholder : null;
  const atHolder = at && at.parentElement ? at.parentElement.closest(`.${KEY_IMAGE_HOLDER_CLASS}`) : null;
  if (at && atHolder === holder) {
    // Dropped on its own place: it stays.
  } else if (at && atHolder && grid.contains(atHolder)) {
    // The placeholder fell inside another picture's holder: go before or after that holder.
    const other = atHolder.querySelector("img");
    const before = other ? Boolean(at.compareDocumentPosition(other) & 4) : true;
    if (before) atHolder.before(holder);
    else atHolder.after(holder);
  } else if (at && at.parentNode === grid) {
    at.replaceWith(holder);
  } else if (at && Boolean(at.compareDocumentPosition(grid) & 4)) {
    // Above the grid (under the block's heading): first.
    grid.prepend(holder);
  } else {
    grid.appendChild(holder);
  }
  if (at && at.isConnected) at.remove();
  return holder;
}

/**
 * Places a key image for a drop, a paste or a move. The drop placeholder always decides where when there is
 * one: a drop event's target is never the placeholder (it takes no pointer events). In the Key images block
 * the picture goes in a holder in the grid; anywhere else `placeElsewhere(img, placeholder)` puts it, and the
 * holder it leaves behind is removed. `target` is the drop target (an element or a caret Range) used when
 * there is no placeholder. With `createBlock`, a letter with no Key images block gets one (insertKeyImagesBlock)
 * unless the spot is in a field. Returns "block" or "elsewhere".
 */
export function placeKeyImage(root, img, { target = null, placeholder = null, placeElsewhere, fallbackToBlock = false, createBlock = false } = {}) {
  const marker = placeholder && root.contains(placeholder) ? placeholder : null;
  let block = keyImagesBlockOf(marker || target, root);
  if (!block && !marker && !target && fallbackToBlock) block = letterKeyImagesBlock(root);
  // A letter with no Key images block gets one for a picture added anywhere but a field.
  if (!block && createBlock && !letterKeyImagesBlock(root) && !isFieldSpot(marker || target, root)) block = insertKeyImagesBlock(root);
  if (block) {
    placeInKeyImagesBlock(img, block, marker);
    removeDuplicateKeyImages(root, img);
    return "block";
  }
  const left = keyImageHolderOf(img);
  placeElsewhere(img, marker);
  if (left && !left.contains(img)) {
    removeEmptyKeyImageHolder(left);
    img.classList.remove(KEY_IMAGE_CLASS);
  }
  if (marker && marker.isConnected && marker !== img) marker.remove();
  return "elsewhere";
}

/** Removes every other picture of the same report item in the Key images blocks, with its holder. */
export function removeDuplicateKeyImages(root, keep) {
  const id = idOf(keep);
  if (!id || !root) return;
  Array.from(root.querySelectorAll(IMAGE_ITEM_SELECTOR)).forEach((img) => {
    if (img !== keep && idOf(img) === id && keyImagesBlockOf(img, root)) removeKeyImage(img);
  });
}

/** The pictures of `root` by report item id, first one wins. */
export function keyImagesById(root) {
  const byId = new Map();
  if (!root || !root.querySelectorAll) return byId;
  Array.from(root.querySelectorAll(IMAGE_ITEM_SELECTOR)).forEach((img) => {
    const id = idOf(img);
    if (id && !byId.has(id)) byId.set(id, img);
  });
  return byId;
}

/**
 * The picture the user means: `selected` (the element that was clicked) while it is still in `root`, else
 * the first picture with `itemId` (after the letter was re-rendered, the clicked element is gone).
 */
export function selectedKeyImage(root, selected, itemId) {
  if (!root) return null;
  if (selected && selected.isConnected !== false && root.contains(selected) && (!itemId || idOf(selected) === itemId)) return selected;
  if (!itemId) return null;
  return Array.from(root.querySelectorAll(IMAGE_ITEM_SELECTOR)).find((img) => idOf(img) === itemId) || null;
}

/** Removes screen-only classes (selection, just-placed) from a copy of the letter that is about to be saved. */
export function stripTransientImageClasses(root) {
  if (!root || !root.querySelectorAll) return root;
  TRANSIENT_IMAGE_CLASSES.forEach((name) => {
    root.querySelectorAll(`.${name}`).forEach((element) => {
      element.classList.remove(name);
      if (!element.getAttribute("class")) element.removeAttribute("class");
    });
  });
  return root;
}

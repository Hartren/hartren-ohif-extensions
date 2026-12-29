import type ReportingDataService from '../service/ReportingDataService';
import { MAX_IMAGE_BYTES, dataUrlBytes } from '../imageLimits';
import type { ViewportCapture } from './captureViewport';
import { parseKeyImageId } from '../keyImageIdentity';
import { itemNoun, REPORT_INSTRUCTION_TYPE } from '../itemGroups';
import { EXPERT_ANSWERS, INSTRUCTION_ANSWERS } from '../assistantEdits';
import { formatCheckItemsForAssistant } from '../reportCheck';
import { ARTICLE_ANSWER, asText } from '@hartren/reporting';

/**
 * The commands the chat and voice assistant call to write report data.
 *
 * The item tools (record, update, sign) are defined here with the names and answers the Assistant client's
 * former shared reporting commands used. This file also keeps the viewer's includeImageInReport, which
 * captures the active viewport into Key images.
 *
 * Each command returns a string, because that is what the assistant reads back. A failure is
 * returned as text (it does not throw), so the assistant can tell the user instead of stalling.
 *
 * The names must match the tool definitions in the assistant backend: frontend commands carry no
 * schema of their own.
 */

/** What the "add image" command answers. Short sentences only: never the picture, its id or the item. */
export const ADD_IMAGE_ANSWERS = {
  added: 'Added the current image to Key images.',
  noSession: 'There is no report open, so no image was added.',
  signed: 'This report is signed, so no image was added.',
  playing: "No image was added. Pause the cine or video first, then ask again.",
  none: 'No image was added. There is no image in the active viewport to capture.',
  tooLarge: `No image was added. The captured image is larger than ${MAX_IMAGE_BYTES / (1024 * 1024)} MB.`,
  captureFailed: 'No image was added. The current image could not be captured.',
  saveFailed: 'No image was added. The image could not be saved to the report.',
} as const;

/** How a caller adds the current image. One object, so the button and the Assistant pass the same things. */
export interface AddCurrentImageOptions {
  /** False for the Images button (a hand-added item). The Assistant command leaves it unset, which flags the item. */
  fromAssistant?: boolean;
  /** Readable series/instance identity of the captured slice, stored on the item as `imageId`. */
  imageIdentity?: () => string | null;
  /** `reporting.measurementSync`, read by the caller on every add. When true, a later add of the same slice replaces the picture. */
  measurementSyncEnabled?: boolean;
}

/**
 * Captures the active viewport (canvas only, see captureViewport.ts) and adds it to the report as an
 * Image item, so it shows under Key images. A playing cine or video is refused. Writes
 * nothing without a session, on a signed report, or when there is no picture or it is over 10 MB.
 * With `reporting.measurementSync` off, the same slice can be added again (a new window/level or
 * new annotations). With the flag on, a later add of that slice keeps the picture as hand-added
 * so measurement sync will not remove it: an already hand-added item has only its picture updated
 * (`ReportItemPatch` has no ImageId), and an auto-added item is replaced by a new hand-added item
 * (plain identity) before the auto one is deleted. The identity is read after the capture, and the
 * add is skipped if it changed or became unknown during the capture (a scroll would otherwise
 * stamp the wrong slice). A failed delete of the auto item is retried once; if it still fails,
 * both items stay and sync will not remove the hand-added one.
 *
 * A new item gets a new address, so the previous auto picture is not left in the browser cache.
 * Updating only the text of an already hand-added item keeps the same item URL; a cache-busting
 * query is not added here.
 */
export async function addCurrentImage(
  service: ReportingDataService,
  capture: (() => ViewportCapture | Promise<ViewportCapture>) | undefined,
  options: AddCurrentImageOptions = {}
): Promise<string> {
  const { imageIdentity, measurementSyncEnabled = false } = options;
  if (!service.getSession?.()) {
    return ADD_IMAGE_ANSWERS.noSession;
  }
  if (service.isLocked?.()) {
    return ADD_IMAGE_ANSWERS.signed;
  }
  if (!capture) {
    return ADD_IMAGE_ANSWERS.none;
  }

  const identityBefore = imageIdentity?.() ?? null;
  let result: ViewportCapture;
  try {
    result = (await capture()) ?? { kind: 'none' };
  } catch {
    return ADD_IMAGE_ANSWERS.captureFailed;
  }
  if (result.kind === 'playing') {
    return ADD_IMAGE_ANSWERS.playing;
  }
  if (result.kind !== 'image' || !result.dataUrl) {
    return ADD_IMAGE_ANSWERS.none;
  }
  if (dataUrlBytes(result.dataUrl) > MAX_IMAGE_BYTES) {
    return ADD_IMAGE_ANSWERS.tooLarge;
  }

  const identityAfter = imageIdentity?.() ?? null;
  if (identityBefore !== identityAfter) {
    return ADD_IMAGE_ANSWERS.captureFailed;
  }
  const identity = identityAfter || undefined;

  try {
    // The Assistant flags the item; a manual "Add current image" click is a hand-added item. The
    // measurement-sync replace path keeps the caller's choice too.
    const createOptions = options.fromAssistant !== false ? { fromAssistant: true } : {};
    const payload = { itemType: 'Image', itemText: result.dataUrl, ...(identity ? { imageId: identity } : {}) };
    // Dedupe / replace is only for measurement sync. With the flag off, add another item.
    if (identity && measurementSyncEnabled) {
      const matches =
        service.getItems?.()?.filter(
          item => item.itemType === 'Image' && parseKeyImageId(item.imageId)?.identity === identity
        ) ?? [];
      const handAdded = matches.find(item => parseKeyImageId(item.imageId)?.auto === false);
      const autoAdded = matches.find(item => parseKeyImageId(item.imageId)?.auto === true);
      if (handAdded) {
        // ReportItemPatch has no ImageId, so only the picture is updated. The stored identity stays.
        await service.updateItem(String(handAdded.itemID), { itemText: result.dataUrl });
        return ADD_IMAGE_ANSWERS.added;
      }
      if (autoAdded) {
        // Creating a new item is what actually stores a hand-added identity; PATCH cannot clear `auto:`.
        await service.createItem(payload, createOptions);
        await deleteAutoItem(service, String(autoAdded.itemID));
        return ADD_IMAGE_ANSWERS.added;
      }
    }
    await service.createItem(payload, createOptions);
  } catch {
    // The lock is real once the server says so; anything else gets one fixed sentence. The error's
    // message is not passed on: it could repeat what was sent.
    return service.isLocked?.() ? ADD_IMAGE_ANSWERS.signed : ADD_IMAGE_ANSWERS.saveFailed;
  }
  return ADD_IMAGE_ANSWERS.added;
}

/** Deletes an auto-added Key image. Retries once; a leftover auto item is left for sync to drop. */
async function deleteAutoItem(service: ReportingDataService, itemID: string): Promise<void> {
  try {
    await service.deleteItem(itemID);
  } catch {
    try {
      await service.deleteItem(itemID);
    } catch {
      // The new hand-added item is already saved. A leftover auto item is removed if the last
      // measurement on this slice goes; the hand-added picture is never deleted by sync.
    }
  }
}

/** What the "delete item" command answers. One short sentence, never the item's text. */
export const DELETE_ITEM_ANSWERS = {
  noId: 'No item id was given. Read the report items first.',
  noSession: 'There is no report open, so nothing was deleted.',
  notFound: 'No report item has that id. Read the report items again.',
  signed: 'The report is signed, so nothing was deleted.',
  noPanel: 'Reporting could not be opened to confirm, so nothing was deleted.',
  kept: 'Not deleted. The radiologist kept the item.',
  failed: 'The item could not be deleted. Try again.',
} as const;

export function deletedAnswer(itemType: string | undefined): string {
  return `Deleted the ${itemNoun(itemType)}.`;
}

/**
 * The Assistant's delete. Nothing is deleted until the radiologist clicks Delete in the Report data
 * dialog (`askToRemove`): Keep, no answer, or a newer question keeps the item. Unknown ids, a
 * signed report, and no open report delete nothing. `showReportData` opens Reporting on Report data
 * first, so the question is on screen; false means it could not be opened.
 */
export async function deleteItemForAssistant(
  service: ReportingDataService,
  itemID: unknown,
  showReportData?: () => boolean | Promise<boolean>
): Promise<string> {
  const id = itemID === undefined || itemID === null ? '' : String(itemID).trim();
  if (!id) {
    return DELETE_ITEM_ANSWERS.noId;
  }
  if (!service.getSession?.()) {
    return DELETE_ITEM_ANSWERS.noSession;
  }
  if (service.isLocked?.()) {
    return DELETE_ITEM_ANSWERS.signed;
  }
  const item = service.getItems?.()?.find(candidate => String(candidate.itemID) === id);
  if (!item) {
    return DELETE_ITEM_ANSWERS.notFound;
  }
  if (showReportData && !(await showReportData())) {
    return DELETE_ITEM_ANSWERS.noPanel;
  }
  if (!(await service.askToRemove(item))) {
    return DELETE_ITEM_ANSWERS.kept;
  }
  if (service.isLocked?.()) {
    return DELETE_ITEM_ANSWERS.signed;
  }
  try {
    await service.deleteItem(id);
  } catch {
    // The error's message is not passed on; a 409 locks the service, so it is reported as signed.
    return service.isLocked?.() ? DELETE_ITEM_ANSWERS.signed : DELETE_ITEM_ANSWERS.failed;
  }
  return deletedAnswer(item.itemType);
}

/**
 * recordReportInstruction: what the radiologist wants Generate to do, style ("always
 * bold the organ names") or content ("make the impression shorter"), stored as one ReportInstruction
 * item. It stays saved and every Generate follows it.
 */
export async function recordReportInstruction(service: ReportingDataService, instructions: unknown): Promise<string> {
  const given = instructions && typeof instructions === 'object' ? (instructions as { text?: unknown }).text : instructions;
  const text = given === undefined || given === null ? '' : String(given).trim();
  if (!text) {
    return INSTRUCTION_ANSWERS.noInstruction;
  }
  if (!service.getSession?.()) {
    return INSTRUCTION_ANSWERS.noSession;
  }
  if (service.isLocked?.()) {
    return INSTRUCTION_ANSWERS.signed;
  }
  try {
    await service.createItem({ itemType: REPORT_INSTRUCTION_TYPE, itemText: text }, { fromAssistant: true });
    return INSTRUCTION_ANSWERS.recorded;
  } catch {
    return service.isLocked?.() ? INSTRUCTION_ANSWERS.signed : INSTRUCTION_ANSWERS.failed;
  }
}

/**
 * askReportExpert: the letter on screen is saved, then the server answers the question
 * from it. Not in Silent mode, which never answers aloud. Works on a signed report (a read).
 */
export async function askExpertForAssistant(
  service: ReportingDataService,
  question: unknown,
  isAssistantSilent?: () => boolean
): Promise<string> {
  if (isAssistantSilent?.()) {
    return EXPERT_ANSWERS.silent;
  }
  const text = question === undefined || question === null ? '' : String(question).trim();
  if (!text) {
    return EXPERT_ANSWERS.noQuestion;
  }
  if (!service.getSession?.()) {
    return EXPERT_ANSWERS.noSession;
  }
  try {
    const answer = (await service.askReportExpert(text))?.trim();
    return answer || EXPERT_ANSWERS.failed;
  } catch {
    return EXPERT_ANSWERS.failed;
  }
}

/** Reads a flag that may be a value or a getter, at the moment of the add. */
export function readMeasurementSyncFlag(flag: boolean | (() => boolean) | undefined): boolean {
  return typeof flag === 'function' ? !!flag() : !!flag;
}

export interface AssistantCommandOptions {
  /** Reads the active viewport's picture. Without it, "add image" answers that there is none. */
  captureActiveViewport?: () => ViewportCapture | Promise<ViewportCapture>;
  /** Readable series/instance identity of that picture, stored on the item as `imageId`. */
  imageIdentity?: () => string | null;
  /** When true (`reporting.measurementSync`), a later add of the same slice replaces the picture. */
  measurementSyncEnabled?: boolean | (() => boolean);
  /** Opens Reporting on Report data so the delete question is on screen. False when it cannot. */
  showReportData?: () => boolean | Promise<boolean>;
  /** True when the Assistant is in Silent mode, where askReportExpert does not run. */
  isAssistantSilent?: () => boolean;
  /**
   * The Assistant's signReport: opens the Sign confirmation popup and returns what to
   * say. Never signs. Without it, signReport answers that signing from the Assistant is not available.
   */
  openSignConfirmation?: () => string | Promise<string>;
}

/**
 * Report items as the Assistant sees them (getReportItems). Key images keep their place but carry
 * only their id, the "Image" type and their order among the report's key images (keyImage: 1 is
 * the first), never image data, so "delete key image 2" can name the right item.
 */
export function itemsForAssistant(items: unknown): unknown[] {
  let keyImage = 0;
  // Every item is listed in full, including the study context items the server prefilled and their birth date, so the
  // Assistant can change or delete them without dropping anything.
  return (Array.isArray(items) ? items : []).map((item: any) =>
    item?.itemType === 'Image' ? { itemID: item.itemID, itemType: 'Image', keyImage: ++keyImage } : item
  );
}

/** What signReport answers when the host has no Sign confirmation to open. */
export const SIGN_REPORT_UNAVAILABLE = 'Signing from the Assistant is not available here. Use the Sign button.';

/** Runs a command and answers its result as text, or the failure sentence. Never throws. */
export async function guarded(action: () => Promise<unknown>, failure: string): Promise<string> {
  try {
    const result = await action();
    return typeof result === 'string' ? result : JSON.stringify(result);
  } catch (error) {
    return failure + ': ' + (error instanceof Error ? error.message : 'unknown error');
  }
}

type ToolArgs = Record<string, unknown>;

/**
 * The item tools every Reporting host offers: record a finding, item, impression or recommendation, update an
 * item, add an article (not supported) and sign (opens the Sign confirmation, never signs). Same names and
 * answers as before the Assistant client moved its reporting commands out. No recording-session tools.
 */
function itemCommands(service: ReportingDataService, openSignConfirmation?: () => string | Promise<string>) {
  const record = (itemType: string, text: unknown, failure: string, organ?: string) =>
    guarded(() => service.createItem({ itemType, itemText: asText(text), organ }, { fromAssistant: true }), failure);
  return {
    recordFinding: {
      commandFn: ({ finding, organ = null }: ToolArgs = {}) =>
        record('Finding', finding, 'Could not record the finding', typeof organ === 'string' ? organ : ''),
    },
    recordReportItem: {
      commandFn: ({ itemText, itemType }: ToolArgs = {}) =>
        record(typeof itemType === 'string' && itemType ? itemType : 'ReportItem', itemText, 'Could not record the report item'),
    },
    updateReportItem: {
      commandFn: ({ itemID, itemText, itemType }: ToolArgs = {}) =>
        guarded(
          () =>
            service.updateItem(String(itemID ?? ''), {
              ...(itemText !== undefined ? { itemText: asText(itemText) } : {}),
              ...(typeof itemType === 'string' && itemType ? { itemType } : {}),
            }),
          'Could not update the report item'
        ),
    },
    recordImpression: {
      commandFn: ({ impression }: ToolArgs = {}) => record('Impression', impression, 'Could not record the impression'),
    },
    recordRecommendation: {
      commandFn: ({ recommendation }: ToolArgs = {}) => record('Recommendation', recommendation, 'Could not record the recommendation'),
    },
    addArticle: {
      commandFn: async () => ARTICLE_ANSWER,
    },
    signReport: {
      commandFn: () =>
        guarded(async () => {
          if (!openSignConfirmation) return SIGN_REPORT_UNAVAILABLE;
          return asText(await openSignConfirmation()) || SIGN_REPORT_UNAVAILABLE;
        }, 'Could not open the Sign confirmation'),
    },
  };
}

export function createAssistantCommands(service: ReportingDataService, options: AssistantCommandOptions = {}) {
  const recordInstruction = {
    commandFn: ({ instructions }: { instructions?: unknown } = {}) => recordReportInstruction(service, instructions),
  };
  return {
    ...itemCommands(service, options.openSignConfirmation),
    getReportItems: {
      commandFn: () => guarded(async () => itemsForAssistant(service.getItems()), 'Could not read the report items'),
    },
    includeImageInReport: {
      commandFn: () =>
        addCurrentImage(service, options.captureActiveViewport, {
          imageIdentity: options.imageIdentity,
          measurementSyncEnabled: readMeasurementSyncFlag(options.measurementSyncEnabled),
        }),
    },
    deleteReportItem: {
      commandFn: ({ itemID }: { itemID?: unknown } = {}) =>
        deleteItemForAssistant(service, itemID, options.showReportData),
    },
    // One tool. The older names record the same item until every published
    // prompt uses recordReportInstruction.
    recordReportInstruction: recordInstruction,
    recordStyleInstuction: recordInstruction,
    recordContentUpdateInstruction: recordInstruction,
    askReportExpert: {
      commandFn: ({ question }: { question?: unknown } = {}) =>
        askExpertForAssistant(service, question, options.isAssistantSilent),
    },
    checkReport: {
      commandFn: () =>
        guarded(async () => {
          const result = await service.checkReport({ background: false });
          if (!result) return "Couldn't check the report right now.";
          return formatCheckItemsForAssistant(result);
        }, 'Could not check the report'),
    },
  };
}

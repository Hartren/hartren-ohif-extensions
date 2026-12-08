import type { ReportItem } from './types';

/**
 * Voice edits of the generated report in the viewer: report
 * instructions that stay saved and apply on every Generate, answering questions about the report, Auto-generate after an Assistant turn, and the hand-edit
 * warning's "Do not show this again". The standalone report editor does the same (same settings keys).
 */

/** recordReportInstruction's answer to the Assistant for each outcome. */
export const INSTRUCTION_ANSWERS = {
  noInstruction: 'No instruction was given.',
  noSession: 'There is no report open, so no instruction was recorded.',
  signed: 'The report is signed, so no instruction was recorded.',
  recorded: 'Recorded the instruction. It is kept, and every Generate follows it.',
  failed: 'The instruction could not be recorded. Try again.',
} as const;

export const EXPERT_ANSWERS = {
  silent: 'This tool is only available in normal or minimal mode.',
  noQuestion: 'No question was given.',
  noSession: 'There is no report open, so there is nothing to ask about.',
  failed: 'The question about the report could not be answered. Try again.',
} as const;

/** Browser settings, per user in this browser, shared with the standalone report editor (same keys). */
export const AUTO_GENERATE_KEY = 'hartren.reporting.autoGenerate';
export const WARN_HAND_EDITS_KEY = 'hartren.reporting.warnHandEdits';

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** A saved on/off setting; `fallback` when nothing is saved or storage is unavailable. */
export function readSetting(key: string, fallback: boolean): boolean {
  let value: string | null | undefined;
  try {
    value = storage()?.getItem(key);
  } catch {
    return fallback; // storage that refuses to be read (privacy settings): the default
  }
  return value === 'true' ? true : value === 'false' ? false : fallback;
}

export function writeSetting(key: string, value: boolean): void {
  try {
    storage()?.setItem(key, value ? 'true' : 'false');
  } catch {
    // Private mode or a full quota: the setting lasts for this page only.
  }
}

/** The end of an Assistant turn, from assistant-js onResult. */
export interface TurnResult {
  toolCalls?: number;
  failed?: boolean;
  /** The turn answered another study or session than the one on screen. */
  sessionChanged?: boolean;
}

export interface TurnState {
  autoGenerate: boolean;
  signed: boolean;
  generating: boolean;
  hasLetter: boolean;
  /** Report data changed since the report was last generated (the preview's "Update report" state). */
  dataChanged: boolean;
  /** This turn itself changed Report data. A question only (askReportExpert) does not. */
  turnChangedData: boolean;
}

/**
 * One regenerate per Assistant turn: only when the turn ran tools, did not fail or belong to another
 * session, itself changed Report data (data already out of date from earlier edits does not count), a
 * report exists, Auto-generate is on, and it is not signed or generating.
 */
export function shouldRegenerateAfterTurn(turn: TurnResult | undefined, state: TurnState): boolean {
  if (!turn || turn.failed || turn.sessionChanged || !(Number(turn.toolCalls) > 0)) {
    return false;
  }
  return (
    state.autoGenerate && !state.signed && !state.generating && state.hasLetter && state.dataChanged && state.turnChangedData
  );
}

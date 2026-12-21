import { resolveHartrenConfig } from '../../sdk/hartrenConfig';

/**
 * The jump bar: the chips above the report data groups ("On the letter", "Draft inputs") that scroll
 * to a group and show how many items it holds. Off by default; hosts can enable it via
 * `window.config.hartren.reporting.showJumpBar = true`.
 */
export const SHOW_JUMP_BAR = false;

export function isShowJumpBarEnabled(fallback: boolean = SHOW_JUMP_BAR): boolean {
  const configured = resolveHartrenConfig().reporting.showJumpBar;
  return typeof configured === 'boolean' ? configured : fallback;
}

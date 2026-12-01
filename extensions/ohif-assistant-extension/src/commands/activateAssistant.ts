export const ASSISTANT_PANEL_ID =
  '@hartren/ohif-assistant-extension.panelModule.assistantPanel';

/** The side that currently holds the Assistant chat tab (right on desktop, left on mobile). */
export function sideForAssistantPanel(
  panelService?: { getPanels?: (side: string) => Array<{ id?: string }> },
  panelId: string = ASSISTANT_PANEL_ID,
): 'left' | 'right' {
  const has = (side: string) =>
    (panelService?.getPanels?.(side) || []).some((panel) => panel?.id === panelId);
  if (has('right')) return 'right';
  if (has('left')) return 'left';
  return 'right';
}

/**
 * The side panel tab to show on load: the index of `panelId` among `panels`, or 0 (the first tab)
 * when it is unset or not there.
 */
export function initialTabIndex(panels: Array<{ id?: string }> = [], panelId?: string): number {
  if (!panelId) return 0;
  const index = panels.findIndex((panel) => panel?.id === panelId);
  return index === -1 ? 0 : index;
}

/**
 * Close the right panel only when the Assistant chat tab is the one showing.
 * Otherwise switch to the chat tab (never close the panel while Measurements
 * or another tab is visible).
 */
export function activateAssistantChat({
  assistantStateService,
  panelService,
  panelId = ASSISTANT_PANEL_ID,
}: {
  assistantStateService?: {
    isChatPanelVisible?: () => boolean;
    requestChatPanel?: (open: boolean) => void;
  };
  panelService?: { activatePanel?: (id: string, forceActive?: boolean) => void };
  panelId?: string;
}): void {
  if (assistantStateService?.isChatPanelVisible?.()) {
    assistantStateService.requestChatPanel?.(false);
    return;
  }
  assistantStateService?.requestChatPanel?.(true);
  panelService?.activatePanel?.(panelId, true);
}

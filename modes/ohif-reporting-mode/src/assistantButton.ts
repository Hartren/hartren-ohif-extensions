/**
 * The toolbar button that opens the Assistant. It shows the Assistant logo, registered by
 * @hartren/ohif-assistant-extension as `assistantLogo`; the label, tooltip and command
 * are unchanged.
 */
export const ASSISTANT_TOOLBAR_ICON = 'assistantLogo';

export const assistantToolbarButton = {
  id: 'Assistant',
  uiType: 'ohif.toolButton',
  props: {
    icon: ASSISTANT_TOOLBAR_ICON,
    label: 'Assistant',
    tooltip: 'Assistant',
    commands: 'toggleAssistant',
    evaluate: 'evaluate.assistant',
  },
};

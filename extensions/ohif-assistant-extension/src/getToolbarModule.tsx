const getButtonState = (isVisible: boolean) => ({
  className: isVisible
    ? '!text-primary-active'
    : '!text-common-bright hover:!bg-primary-dark hover:text-primary-light',
  isActive: isVisible,
  isToggled: isVisible,
  tooltip: isVisible ? 'Hide Assistant' : 'Show Assistant',
});

export default function getToolbarModule({ commandsManager, servicesManager }) {
  const { assistantStateService, ohifAssistantService } = servicesManager.services;
  return [
    {
      name: 'evaluate.assistant',
      evaluate: () => {
        if (assistantStateService?.isAssistantWidgetVisible) {
          return getButtonState(!!assistantStateService.isAssistantWidgetVisible());
        }
        // Older hosts without the widget flag: fall back to whether the agent is on.
        if (!ohifAssistantService) {
          return getButtonState(false);
        }
        return getButtonState(!!ohifAssistantService.isAssistantEnabled());
      },
    },
  ];
}

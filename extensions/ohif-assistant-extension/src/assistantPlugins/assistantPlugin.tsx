export const assistantPlugin = (servicesManager) => {
  const {
    assistantStateService,
    toolbarService,
    viewportGridService,
  } = servicesManager.services;

  return {
    toggleAssistant: {
      commandFn: () => {
        // The toolbar Assistant (chat) button used to flip setAssistantEnabled, which only
        // armed or disarmed the agent. The floating widget stayed on screen, so the
        // button looked broken. It now shows or hides that widget.
        const next = !(assistantStateService?.isAssistantWidgetVisible?.() ?? true);
        assistantStateService?.setAssistantWidgetVisible?.(next);
        toolbarService?.refreshToolbarState?.({
          viewportId: viewportGridService?.getState?.()?.activeViewportId,
        });
      }
    }
  }
}

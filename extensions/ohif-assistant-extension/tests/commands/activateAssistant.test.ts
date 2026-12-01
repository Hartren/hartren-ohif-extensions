import { activateAssistantChat, ASSISTANT_PANEL_ID, initialTabIndex, sideForAssistantPanel } from '../../src/commands/activateAssistant';

describe('activateAssistantChat', () => {
  it('closes the panel only when the chat tab is visible', () => {
    const assistantStateService = {
      isChatPanelVisible: () => true,
      requestChatPanel: jest.fn(),
    };
    const panelService = { activatePanel: jest.fn() };
    activateAssistantChat({ assistantStateService, panelService });
    expect(assistantStateService.requestChatPanel).toHaveBeenCalledWith(false);
    expect(panelService.activatePanel).not.toHaveBeenCalled();
  });

  it('switches to the chat tab when the right panel is open on another tab', () => {
    const assistantStateService = {
      isChatPanelVisible: () => false,
      requestChatPanel: jest.fn(),
    };
    const panelService = { activatePanel: jest.fn() };
    activateAssistantChat({ assistantStateService, panelService });
    expect(assistantStateService.requestChatPanel).toHaveBeenCalledWith(true);
    expect(panelService.activatePanel).toHaveBeenCalledWith(ASSISTANT_PANEL_ID, true);
  });
});

describe('sideForAssistantPanel', () => {
  it('uses the right panel when the chat tab is there', () => {
    const panelService = {
      getPanels: (side: string) => (side === 'right' ? [{ id: ASSISTANT_PANEL_ID }] : [{ id: 'studies' }]),
    };
    expect(sideForAssistantPanel(panelService)).toBe('right');
  });

  it('uses the left panel in the mobile layout, where rightPanels is empty', () => {
    const panelService = {
      getPanels: (side: string) => (side === 'left' ? [{ id: 'studies' }, { id: ASSISTANT_PANEL_ID }] : []),
    };
    expect(sideForAssistantPanel(panelService)).toBe('left');
  });
});

describe('initialTabIndex', () => {
  const panels = [{ id: 'seg' }, { id: 'measurements' }, { id: ASSISTANT_PANEL_ID }];

  it('opens on the Assistant chat tab when it is asked for', () => {
    expect(initialTabIndex(panels, ASSISTANT_PANEL_ID)).toBe(2);
  });

  it('falls back to the first tab when unset or the panel is not there', () => {
    expect(initialTabIndex(panels)).toBe(0);
    expect(initialTabIndex(panels, 'missing')).toBe(0);
    expect(initialTabIndex([], ASSISTANT_PANEL_ID)).toBe(0);
    expect(initialTabIndex(undefined, ASSISTANT_PANEL_ID)).toBe(0);
  });
});

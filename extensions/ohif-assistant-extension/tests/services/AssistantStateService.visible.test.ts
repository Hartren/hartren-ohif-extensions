/**
 * Visibility flag used by the Assistant icon toggle. The constructor needs OHIF
 * viewport services, so this tests the methods on a lightweight stub instance.
 */
import AssistantStateService from '../../src/services/AssistantStateService/AssistantStateService';

jest.mock('@ohif/core', () => ({
  __esModule: true,
  default: { DicomMetadataStore: { getStudyInstanceUIDs: () => [] } },
  PubSubService: class {
    constructor(_events: any) {}
    _broadcastEvent(name: string, payload: any) {
      (this as any)._last = { name, payload };
    }
    subscribe() {
      return { unsubscribe() {} };
    }
  },
}), { virtual: true });

function makeService() {
  const viewportGridService = {
    EVENTS: {
      ACTIVE_VIEWPORT_ID_CHANGED: 'active',
      LAYOUT_CHANGED: 'layout',
      GRID_STATE_CHANGED: 'grid',
    },
    subscribe: () => ({ unsubscribe() {} }),
    getState: () => ({ viewports: [], activeViewportId: null }),
  };
  return new AssistantStateService({
    servicesManager: { services: { viewportGridService, displaySetService: {} } },
    commandsManager: {},
    configuration: {},
    extensionManager: {},
  });
}

describe('AssistantStateService chat visibility', () => {
  it('starts hidden, tracks mount, and does not treat a panel request as visible', () => {
    const service = makeService();
    expect(service.isChatPanelVisible()).toBe(false);
    service.setChatPanelVisible(true);
    expect(service.isChatPanelVisible()).toBe(true);
    service.requestChatPanel(false);
    expect(service.isChatPanelVisible()).toBe(true);
    expect((service as any)._last).toEqual({
      name: AssistantStateService.EVENTS.CHAT_PANEL_REQUEST,
      payload: { open: false },
    });
    service.setChatPanelVisible(false);
    expect(service.isChatPanelVisible()).toBe(false);
  });

  it('tells the Assistant logo when the chat panel shows or hides, once per change', () => {
    const service = makeService();
    service.setChatPanelVisible(true);
    expect((service as any)._last).toEqual({
      name: AssistantStateService.EVENTS.CHAT_PANEL_VISIBILITY_CHANGED,
      payload: { visible: true },
    });
    (service as any)._last = null;
    service.setChatPanelVisible(true);
    expect((service as any)._last).toBeNull();
    service.setChatPanelVisible(false);
    expect((service as any)._last).toEqual({
      name: AssistantStateService.EVENTS.CHAT_PANEL_VISIBILITY_CHANGED,
      payload: { visible: false },
    });
  });
});

describe('AssistantStateService widget visibility', () => {
  const key = AssistantStateService.WIDGET_VISIBLE_KEY;

  beforeEach(() => {
    localStorage.removeItem(key);
  });

  it('starts shown when nothing is stored, and remembers a hide across a new service', () => {
    const service = makeService();
    expect(service.isAssistantWidgetVisible()).toBe(true);
    expect(key).toBe('hartren.assistant.widgetVisible');
    service.setAssistantWidgetVisible(false);
    expect(service.isAssistantWidgetVisible()).toBe(false);
    expect(localStorage.getItem(key)).toBe('0');
    expect((service as any)._last).toEqual({
      name: AssistantStateService.EVENTS.ASSISTANT_WIDGET_VISIBILITY_CHANGED,
      payload: { visible: false },
    });
    const again = makeService();
    expect(again.isAssistantWidgetVisible()).toBe(false);
  });

  it('does not broadcast when the widget is already in that state', () => {
    const service = makeService();
    service.setAssistantWidgetVisible(true);
    expect((service as any)._last).toBeUndefined();
    service.setAssistantWidgetVisible(false);
    (service as any)._last = null;
    service.setAssistantWidgetVisible(false);
    expect((service as any)._last).toBeNull();
  });
});

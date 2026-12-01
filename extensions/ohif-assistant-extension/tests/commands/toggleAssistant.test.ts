import { assistantPlugin } from '../../src/assistantPlugins/assistantPlugin';
import getToolbarModule from '../../src/getToolbarModule';
import { syncAssistantToolbarButton } from '../../src/utils/syncAssistantToolbarButton';

describe('toggleAssistant', () => {
  it('shows and hides the Assistant widget, and does not flip the agent enable flag', () => {
    let visible = true;
    const assistantStateService = {
      isAssistantWidgetVisible: () => visible,
      setAssistantWidgetVisible: jest.fn((next: boolean) => {
        visible = next;
      }),
    };
    const ohifAssistantService = { setAssistantEnabled: jest.fn(), isAssistantEnabled: () => true };
    const toolbarService = { refreshToolbarState: jest.fn() };
    const viewportGridService = { getState: () => ({ activeViewportId: 'vp-1' }) };
    const { toggleAssistant } = assistantPlugin({
      services: { assistantStateService, ohifAssistantService, toolbarService, viewportGridService },
    });

    toggleAssistant.commandFn();
    expect(assistantStateService.setAssistantWidgetVisible).toHaveBeenCalledWith(false);
    expect(ohifAssistantService.setAssistantEnabled).not.toHaveBeenCalled();
    expect(toolbarService.refreshToolbarState).toHaveBeenCalledWith({ viewportId: 'vp-1' });

    toggleAssistant.commandFn();
    expect(assistantStateService.setAssistantWidgetVisible).toHaveBeenCalledWith(true);
  });
});

describe('evaluate.assistant', () => {
  it('marks the Assistant toolbar button pressed while the widget is shown', () => {
    const evaluate = getToolbarModule({
      commandsManager: {},
      servicesManager: {
        services: {
          assistantStateService: { isAssistantWidgetVisible: () => true },
        },
      },
    })[0].evaluate;

    expect(evaluate()).toMatchObject({
      isActive: true,
      isToggled: true,
      tooltip: 'Hide Assistant',
    });

    const hidden = getToolbarModule({
      commandsManager: {},
      servicesManager: {
        services: {
          assistantStateService: { isAssistantWidgetVisible: () => false },
        },
      },
    })[0].evaluate;
    expect(hidden()).toMatchObject({
      isActive: false,
      isToggled: false,
      tooltip: 'Show Assistant',
    });
  });
});

describe('syncAssistantToolbarButton', () => {
  it('sets aria-pressed on the toolbar Assistant button', () => {
    document.body.innerHTML = '<span data-cy="Assistant" data-tool="Assistant"><button type="button" aria-label="Assistant">Assistant</button></span>';
    syncAssistantToolbarButton(true);
    const root = document.querySelector('[data-cy="Assistant"]') as HTMLElement;
    const button = root.querySelector('button') as HTMLButtonElement;
    expect(root.getAttribute('aria-pressed')).toBe('true');
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.getAttribute('aria-label')).toBe('Assistant');
    syncAssistantToolbarButton(false);
    expect(button.getAttribute('aria-pressed')).toBe('false');
  });
});

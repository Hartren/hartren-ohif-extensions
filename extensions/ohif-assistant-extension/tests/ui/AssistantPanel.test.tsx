import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

jest.mock('@ohif/ui', () => ({
  Icon: (props: any) => <svg data-icon={props.name} />,
  Button: ({ children, ...rest }: any) => <button type="button" {...rest}>{children}</button>,
}), { virtual: true });

jest.mock('../../src/ui/AssistantChatPanel/AssistantChatPanel', () => ({
  __esModule: true,
  default: () => <div data-testid="chatbot" />,
}), { virtual: false });

import AssistantPanel from '../../src/ui/AssistantPanel/AssistantPanel';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe('AssistantPanel visibility', () => {
  it('marks the chat tab visible on mount and clears it on unmount', () => {
    const assistantStateService = {
      setChatPanelVisible: jest.fn(),
    };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(
        <AssistantPanel servicesManager={{ services: { assistantStateService } }} />
      );
    });
    expect(assistantStateService.setChatPanelVisible).toHaveBeenCalledWith(true);
    act(() => root.unmount());
    expect(assistantStateService.setChatPanelVisible).toHaveBeenCalledWith(false);
  });
});

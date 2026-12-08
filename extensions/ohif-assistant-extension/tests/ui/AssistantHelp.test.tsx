/**
 * The Assistant chat header has a small "?" that opens a short help popover
 * with the agreed user-facing copy.
 */
import React from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

import ChatBot from '../../src/ui/ChatBot/ChatBot';
import {
  ASSISTANT_HELP_INTRO,
  ASSISTANT_HELP_COMMANDS,
  ASSISTANT_HELP_NOTE,
} from '../../src/ui/AssistantHelp/AssistantHelp';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(cleanup);

function makeServices() {
  const ohifAssistantService = {
    getPendingHistoryMessages: jest.fn(() => null),
    clearPendingHistoryMessages: jest.fn(),
    getSessionId: jest.fn(() => 's1'),
    getClientId: jest.fn(() => 'c1'),
    forgetSessionOfOtherStudy: jest.fn(),
    fetchSessions: jest.fn(async () => []),
    resumeLatestSessionIfNeeded: jest.fn(async () => undefined),
    createAndStartNewSession: jest.fn(async () => null),
    ensureSession: jest.fn(async () => true),
    selectSession: jest.fn(async () => undefined),
  };
  const assistantStateService = {
    EVENTS: {
      AI_RESPONDED: 'ai',
      USER_MESSAGE: 'user',
      SESSION_HISTORY_LOADED: 'history',
      ACTIVE_SESSION_CHANGED: 'switched',
    },
    subscribe: jest.fn(() => ({ unsubscribe: jest.fn() })),
  };
  return { ohifAssistantService, assistantStateService };
}

async function renderChat() {
  render(
    <ChatBot
      servicesManager={{ services: makeServices() }}
      settings={{ isOpen: true, botBubble: { simStream: false } } as any}
    />
  );
  return screen.findByRole('button', { name: 'Assistant help' });
}

describe('Assistant help popover', () => {
  it('puts a ? on the chat header that opens the agreed help copy', async () => {
    const help = await renderChat();
    const header = document.querySelector('.rcb-chat-header-container');
    expect(header).toBeTruthy();
    expect(header!.contains(help)).toBe(true);
    expect(help.textContent).toBe('?');
    expect(screen.queryByRole('dialog', { name: 'Assistant help' })).toBeNull();

    fireEvent.click(help);
    const popover = screen.getByRole('dialog', { name: 'Assistant help' });
    expect(popover).toBeTruthy();
    const paragraphs = Array.from(popover.querySelectorAll('p')).map((el) => el.textContent);
    const items = Array.from(popover.querySelectorAll('li')).map((el) => el.textContent);
    expect(paragraphs).toEqual([ASSISTANT_HELP_INTRO, ASSISTANT_HELP_NOTE]);
    expect(items).toEqual([...ASSISTANT_HELP_COMMANDS]);
  });
});

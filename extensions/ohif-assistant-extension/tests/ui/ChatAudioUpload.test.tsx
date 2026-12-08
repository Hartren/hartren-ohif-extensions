import React from 'react';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';

import ChatBot from '../../src/ui/ChatBot/ChatBot';
import { NOT_AUDIO_MESSAGE } from '../../src/utils/audioFile';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(cleanup);

function makeServices() {
  const ohifAssistantService = {
    transcribeAudio: jest.fn(async () => 'liver normal'),
    addMessage: jest.fn(),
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
  const services = makeServices();
  render(
    <ChatBot
      servicesManager={{ services }}
      settings={{ isOpen: true, botBubble: { simStream: false } } as any}
    />
  );
  await screen.findByRole('button', { name: 'Upload audio' });
  return services;
}

async function pick(file: File) {
  const input = screen.getByTestId('audio-upload-input') as HTMLInputElement;
  await act(async () => {
    fireEvent.change(input, { target: { files: [file] } });
  });
}

describe('chat Upload audio control', () => {
  it('a PDF or Word pick shows the paste-the-text message and is never transcribed', async () => {
    const { ohifAssistantService } = await renderChat();
    await pick(new File(['%PDF'], 'prior.pdf', { type: 'application/pdf' }));
    await screen.findByText(NOT_AUDIO_MESSAGE);
    await pick(new File(['x'], 'prior.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    }));
    await waitFor(() => expect(screen.getAllByText(NOT_AUDIO_MESSAGE)).toHaveLength(2));
    // No attached-file chip, so Send has nothing to upload.
    expect(screen.queryByText('prior.pdf')).toBeNull();
    expect(screen.queryByText('prior.docx')).toBeNull();
    expect(ohifAssistantService.transcribeAudio).not.toHaveBeenCalled();
  });

  it('an audio pick still attaches and uploads for transcription on send', async () => {
    const { ohifAssistantService } = await renderChat();
    const wav = new File(['RIFF'], 'dictation.wav', { type: 'audio/wav' });
    await pick(wav);
    await screen.findByText('dictation.wav');
    expect(screen.queryByText(NOT_AUDIO_MESSAGE)).toBeNull();
    const send = document.querySelector('.rcb-send-button') as HTMLElement;
    expect(send).not.toBeNull();
    await act(async () => {
      fireEvent.mouseDown(send);
      fireEvent.click(send);
    });
    await waitFor(() => expect(ohifAssistantService.transcribeAudio).toHaveBeenCalledWith(wav));
  });
});

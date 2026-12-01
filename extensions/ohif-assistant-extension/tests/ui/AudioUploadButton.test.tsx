import React from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

import AudioUploadButton from '../../src/ui/ChatButtons/AudioUploadButton/AudioUploadButton';
import { createAudioUploadButton } from '../../src/utils/buttonBuilder';
import {
  AUDIO_ACCEPT,
  AUDIO_FILE_EXTENSIONS,
  isAudioFile,
  NOT_AUDIO_MESSAGE,
  UPLOAD_AUDIO_LABEL,
  UPLOAD_AUDIO_TOOLTIP,
} from '../../src/utils/audioFile';

afterEach(cleanup);

function pick(file: File) {
  const input = screen.getByTestId('audio-upload-input') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [file] } });
  return input;
}

const pdf = () => new File(['%PDF'], 'prior report.pdf', { type: 'application/pdf' });
const doc = () => new File(['x'], 'report.doc', { type: 'application/msword' });
const docx = () => new File(['x'], 'report.docx', {
  type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
});
const wav = () => new File(['RIFF'], 'dictation.wav', { type: 'audio/wav' });

describe('AudioUploadButton', () => {
  it('shows a visible "Upload audio" label with a matching accessible name and a tooltip', () => {
    render(<AudioUploadButton onFileSelect={jest.fn()} />);
    const button = screen.getByRole('button', { name: 'Upload audio' });
    expect(button.textContent).toContain('Upload audio');
    expect(UPLOAD_AUDIO_LABEL).toBe('Upload audio');
    expect(button.getAttribute('title')).toBe(UPLOAD_AUDIO_TOOLTIP);
    expect(UPLOAD_AUDIO_TOOLTIP).toMatch(/audio/i);
    expect(UPLOAD_AUDIO_TOOLTIP).toMatch(/paste its text in the chat/i);
  });

  it('uses a waveform icon, not the paperclip/attachment image', () => {
    const { container } = render(<AudioUploadButton onFileSelect={jest.fn()} />);
    const icon = container.querySelector('.rcb-audio-upload-icon');
    expect(icon?.tagName.toLowerCase()).toBe('svg');
    expect(icon?.getAttribute('data-icon')).toBe('waveform');
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
    // No background-image attachment glyph and no <img> inside the control.
    expect(container.querySelector('button img')).toBeNull();
    expect(container.querySelector('button [style*="background-image"]')).toBeNull();
  });

  it('accepts audio only in the picker', () => {
    render(<AudioUploadButton onFileSelect={jest.fn()} />);
    const input = screen.getByTestId('audio-upload-input') as HTMLInputElement;
    expect(input.accept).toBe(AUDIO_ACCEPT);
    const parts = input.accept.split(',');
    expect(parts[0]).toBe('audio/*');
    // Same list as isAudioFile, so a .webm or .m4a with no audio MIME type can be picked.
    expect(parts.slice(1)).toEqual(AUDIO_FILE_EXTENSIONS);
    expect(parts).toContain('.webm');
    expect(parts.some(p => /pdf|doc|txt/i.test(p))).toBe(false);
  });

  it('Enter or Space on the button opens the picker (keyboard click, detail 0)', () => {
    render(<AudioUploadButton onFileSelect={jest.fn()} />);
    const input = screen.getByTestId('audio-upload-input') as HTMLInputElement;
    const click = jest.spyOn(input, 'click').mockImplementation(() => {});
    fireEvent.click(screen.getByRole('button', { name: 'Upload audio' }), { detail: 0 });
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('a mouse press opens the picker once, not again on the click that follows', () => {
    render(<AudioUploadButton onFileSelect={jest.fn()} />);
    const input = screen.getByTestId('audio-upload-input') as HTMLInputElement;
    const click = jest.spyOn(input, 'click').mockImplementation(() => {});
    const button = screen.getByRole('button', { name: 'Upload audio' });
    fireEvent.mouseDown(button);
    fireEvent.click(button, { detail: 1 });
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('a disabled button does not open the picker from the keyboard', () => {
    render(<AudioUploadButton onFileSelect={jest.fn()} disabled />);
    const input = screen.getByTestId('audio-upload-input') as HTMLInputElement;
    const click = jest.spyOn(input, 'click').mockImplementation(() => {});
    fireEvent.click(screen.getByRole('button', { name: 'Upload audio' }), { detail: 0 });
    expect(click).not.toHaveBeenCalled();
  });

  it.each([
    ['PDF', pdf],
    ['Word .doc', doc],
    ['Word .docx', docx],
    ['plain text', () => new File(['x'], 'report.txt', { type: 'text/plain' })],
    ['no type, .docx name', () => new File(['x'], 'report.docx', { type: '' })],
  ])('a %s file is rejected and not uploaded', (_label, make) => {
    const onFileSelect = jest.fn();
    const onRejectFile = jest.fn();
    render(<AudioUploadButton onFileSelect={onFileSelect} onRejectFile={onRejectFile} />);
    const file = make();
    const input = pick(file);
    expect(onFileSelect).not.toHaveBeenCalled();
    expect(onRejectFile).toHaveBeenCalledWith(file);
    expect(input.value).toBe('');
  });

  it.each([
    ['audio/wav', wav],
    ['audio/mpeg', () => new File(['x'], 'note.mp3', { type: 'audio/mpeg' })],
    ['.m4a with no MIME type', () => new File(['x'], 'memo.m4a', { type: '' })],
    ['.webm recorded as video/webm', () => new File(['x'], 'rec.webm', { type: 'video/webm' })],
  ])('an audio file (%s) still uploads', (_label, make) => {
    const onFileSelect = jest.fn();
    const onRejectFile = jest.fn();
    render(<AudioUploadButton onFileSelect={onFileSelect} onRejectFile={onRejectFile} />);
    const file = make();
    pick(file);
    expect(onFileSelect).toHaveBeenCalledWith(file);
    expect(onRejectFile).not.toHaveBeenCalled();
  });

  it('createAudioUploadButton passes the reject handler through', () => {
    const onFileSelect = jest.fn();
    const onRejectFile = jest.fn();
    render(createAudioUploadButton(onFileSelect, false, onRejectFile));
    pick(pdf());
    expect(onRejectFile).toHaveBeenCalledTimes(1);
    expect(onFileSelect).not.toHaveBeenCalled();
  });

  it('uses the exact approved copy', () => {
    expect(UPLOAD_AUDIO_LABEL).toBe('Upload audio');
    expect(UPLOAD_AUDIO_TOOLTIP).toBe(
      'Upload an audio recording to transcribe. To use an existing report, paste its text in the chat.'
    );
    expect(NOT_AUDIO_MESSAGE).toBe(
      'Upload audio is for audio recordings only. To use an existing report, paste its text in the chat.'
    );
  });

  it('the rejection message says it is for audio and to paste report text, in product voice', () => {
    expect(NOT_AUDIO_MESSAGE).toMatch(/audio/i);
    expect(NOT_AUDIO_MESSAGE).toMatch(/paste its text in the chat/i);
    for (const s of [NOT_AUDIO_MESSAGE, UPLOAD_AUDIO_TOOLTIP, UPLOAD_AUDIO_LABEL]) {
      expect(s).not.toMatch(/assistant|agent/i);
    }
  });
});

describe('isAudioFile', () => {
  it('handles null and names case-insensitively', () => {
    expect(isAudioFile(null)).toBe(false);
    expect(isAudioFile({ name: 'DICTATION.WAV', type: '' })).toBe(true);
    expect(isAudioFile({ name: 'Report.PDF', type: '' })).toBe(false);
  });
});

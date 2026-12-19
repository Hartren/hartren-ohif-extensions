import {
  isAudioFile,
  NOT_AUDIO_MESSAGE,
  UPLOAD_AUDIO_LABEL,
  UPLOAD_AUDIO_TOOLTIP,
} from '../../src/utils/audioFile';

describe('Upload audio copy', () => {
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

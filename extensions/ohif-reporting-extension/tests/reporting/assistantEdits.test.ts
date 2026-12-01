import {
  AUTO_GENERATE_KEY,
  WARN_HAND_EDITS_KEY,
  readSetting,
  shouldRegenerateAfterTurn,
  writeSetting,
} from '../../src/reporting/assistantEdits';

// The saved settings, and one regenerate per Assistant turn.
const ready = { autoGenerate: true, signed: false, generating: false, hasLetter: true, dataChanged: true, turnChangedData: true };

describe('shouldRegenerateAfterTurn', () => {
  it('regenerates once for a turn that ran tools and changed data on a report', () => {
    expect(shouldRegenerateAfterTurn({ toolCalls: 2 }, ready)).toBe(true);
  });

  it.each([
    ['no tools', { toolCalls: 0 }, ready],
    ['a failed turn', { toolCalls: 1, failed: true }, ready],
    ['another session', { toolCalls: 1, sessionChanged: true }, ready],
    ['Auto-generate off', { toolCalls: 1 }, { ...ready, autoGenerate: false }],
    ['signed', { toolCalls: 1 }, { ...ready, signed: true }],
    ['already generating', { toolCalls: 1 }, { ...ready, generating: true }],
    ['no report yet', { toolCalls: 1 }, { ...ready, hasLetter: false }],
    ['nothing changed (a question only)', { toolCalls: 1 }, { ...ready, dataChanged: false }],
    ['a question only while the data was already out of date', { toolCalls: 1 }, { ...ready, turnChangedData: false }],
  ])('does not regenerate: %s', (_name, turn, state) => {
    expect(shouldRegenerateAfterTurn(turn as any, state)).toBe(false);
  });
});

describe('saved settings', () => {
  beforeEach(() => window.localStorage.clear());

  it('default when unset, then keep what was saved (same keys as the standalone report editor)', () => {
    expect(AUTO_GENERATE_KEY).toBe('hartren.reporting.autoGenerate');
    expect(WARN_HAND_EDITS_KEY).toBe('hartren.reporting.warnHandEdits');
    expect(readSetting(AUTO_GENERATE_KEY, true)).toBe(true);
    writeSetting(AUTO_GENERATE_KEY, false);
    expect(readSetting(AUTO_GENERATE_KEY, true)).toBe(false);
    writeSetting(WARN_HAND_EDITS_KEY, true);
    expect(window.localStorage.getItem(WARN_HAND_EDITS_KEY)).toBe('true');
  });

  it('give the defaults, and never throw, when storage refuses to be read or written', () => {
    const proto = Object.getPrototypeOf(window.localStorage);
    const get = jest.spyOn(proto, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    const set = jest.spyOn(proto, 'setItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    try {
      expect(readSetting(AUTO_GENERATE_KEY, true)).toBe(true);
      expect(() => writeSetting(AUTO_GENERATE_KEY, false)).not.toThrow();
    } finally {
      get.mockRestore();
      set.mockRestore();
    }
  });
});

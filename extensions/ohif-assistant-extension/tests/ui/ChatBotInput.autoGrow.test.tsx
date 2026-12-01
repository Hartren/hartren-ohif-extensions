/**
 * The chat text box starts at two lines, grows with its text up to six, then scrolls, so a long
 * paste is visibly there. Jest does no layout: line-height, padding and border are set inline and
 * scrollHeight is computed from the text (20px per line, 30 characters per line).
 */
import React, { useRef, useState } from 'react';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';

import ChatBotInput from '../../src/ui/ChatBotInput/ChatBotInput';
import { SettingsContext } from '../../src/context';
import { COMPOSER_MAX_ROWS, COMPOSER_MIN_ROWS, fitComposer, isSendKey } from '../../src/utils/composerAutoGrow';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const LINE = 20;
const PAD = 7;
const BORDER = 1;
const CHARS_PER_LINE = 30;
const MIN = COMPOSER_MIN_ROWS * LINE + 2 * PAD + 2 * BORDER; // 56
const MAX = COMPOSER_MAX_ROWS * LINE + 2 * PAD + 2 * BORDER; // 136

let hidden = false;
const lines = (text: string) =>
  text.split('\n').reduce((n, row) => n + Math.max(1, Math.ceil(row.length / CHARS_PER_LINE)), 0);

const scrollHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight');
beforeAll(() => {
  Object.defineProperty(HTMLTextAreaElement.prototype, 'scrollHeight', {
    configurable: true,
    get(this: HTMLTextAreaElement) {
      if (hidden) return 0;
      return lines(this.value) * LINE + 2 * PAD;
    },
  });
});
afterAll(() => {
  delete (HTMLTextAreaElement.prototype as any).scrollHeight;
  if (scrollHeight) Object.defineProperty(HTMLElement.prototype, 'scrollHeight', scrollHeight);
});

let observers: Array<(entries: any[]) => void> = [];
beforeEach(() => {
  hidden = false;
  observers = [];
  (globalThis as any).ResizeObserver = class {
    cb: (entries: any[]) => void;
    constructor(cb: (entries: any[]) => void) { this.cb = cb; observers.push(cb); }
    observe() {}
    disconnect() {}
  };
});
afterEach(() => {
  cleanup();
  delete (globalThis as any).ResizeObserver;
});

function Harness({ onSubmit, allowNewline = true }: { onSubmit: () => void; allowNewline?: boolean }) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [inputLength, setInputLength] = useState(0);
  return (
    <SettingsContext.Provider value={{ settings: { chatInput: { allowNewline } }, setSettings: () => null } as any}>
      <ChatBotInput
        inputRef={inputRef}
        textAreaDisabled={false}
        inputLength={inputLength}
        setInputLength={setInputLength}
        handleSubmit={async () => {
          onSubmit();
          if (inputRef.current) inputRef.current.value = '';
          setInputLength(0);
        }}
        hasFlowStarted
        setHasFlowStarted={() => {}}
        trailingButtons={[]}
        selectedAudioFile={null}
        onAudioFileRemove={() => {}}
      />
    </SettingsContext.Provider>
  );
}

function setup(props: Partial<React.ComponentProps<typeof Harness>> = {}) {
  const onSubmit = jest.fn();
  render(<Harness onSubmit={onSubmit} {...props} />);
  const box = screen.getByRole('textbox', { name: 'Message the Assistant' }) as HTMLTextAreaElement;
  // What the theme stylesheet gives it in the viewer.
  box.style.lineHeight = `${LINE}px`;
  box.style.padding = `${PAD}px 10px`;
  box.style.border = `${BORDER}px solid`;
  act(() => { fitComposer(box); });
  return { box, onSubmit };
}

const type = (box: HTMLTextAreaElement, value: string) => {
  act(() => { fireEvent.change(box, { target: { value } }); });
};
const px = (box: HTMLTextAreaElement) => parseFloat(box.style.height);

describe('chat text box: two lines, grows, then scrolls', () => {
  it('does not share a row with Upload audio and Send: the button row comes after it', () => {
    const { box } = setup();
    expect(box.parentElement?.classList.contains('rcb-chat-input')).toBe(true);
    expect(box.nextElementSibling?.classList.contains('rcb-chat-input-actions')).toBe(true);
  });

  it('is a two-row textarea with an accessible name, two lines tall when empty', () => {
    const { box } = setup();
    expect(box.tagName).toBe('TEXTAREA');
    expect(box.getAttribute('rows')).toBe('2');
    expect(box.style.boxSizing).toBe('border-box');
    expect(px(box)).toBe(MIN);
    expect(box.style.overflowY).toBe('hidden');
  });

  it('grows with the text, one line at a time', () => {
    const { box } = setup();
    type(box, 'one\ntwo\nthree\nfour');
    expect(px(box)).toBe(4 * LINE + 2 * PAD + 2 * BORDER);
    expect(box.style.overflowY).toBe('hidden');
    // Long text with no newlines wraps and grows the box too.
    type(box, 'x'.repeat(CHARS_PER_LINE * 3));
    expect(px(box)).toBe(3 * LINE + 2 * PAD + 2 * BORDER);
  });

  it('stops at six lines and scrolls past that', () => {
    const { box } = setup();
    type(box, Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n'));
    expect(px(box)).toBe(MAX);
    expect(box.style.overflowY).toBe('auto');
  });

  it('after a paste of a long report it grows to the max and shows the end of the paste', () => {
    const { box } = setup();
    let top = 0;
    Object.defineProperty(box, 'scrollTop', { configurable: true, get: () => top, set: v => { top = v; } });
    const frames: FrameRequestCallback[] = [];
    const raf = jest.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => { frames.push(cb); return 0; });
    const report = Array.from({ length: 40 }, (_, i) => `Finding ${i}: unremarkable.`).join('\n');
    // The browser fires paste, inserts the text (change), then paints the next frame.
    act(() => {
      fireEvent.paste(box);
      fireEvent.change(box, { target: { value: report, selectionStart: report.length, selectionEnd: report.length } });
    });
    expect(frames).toHaveLength(1);
    act(() => { frames.forEach(cb => cb(0)); });
    raf.mockRestore();
    expect(box.value).toBe(report);
    expect(px(box)).toBe(MAX);
    expect(box.style.overflowY).toBe('auto');
    expect(top).toBe(box.scrollHeight);
  });

  it('goes back to two lines after a send clears it', async () => {
    const { box, onSubmit } = setup();
    type(box, 'a\nb\nc\nd\ne');
    expect(px(box)).toBeGreaterThan(MIN);
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }); });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(box.value).toBe('');
    expect(px(box)).toBe(MIN);
  });

  it('text kept while the panel was closed shows at full height when it opens again', () => {
    const { box } = setup();
    hidden = true; // panel closed: display none, nothing laid out
    type(box, 'one\ntwo\nthree\nfour\nfive');
    // Not laid out: the height is left alone rather than collapsed.
    expect(px(box)).toBe(MIN);
    hidden = false; // panel opened: the box gets a width, ResizeObserver fires
    act(() => { observers.forEach(cb => cb([{ contentRect: { width: 240 } }])); });
    expect(px(box)).toBe(5 * LINE + 2 * PAD + 2 * BORDER);
  });
});

describe('chat text box keys (unchanged)', () => {
  it('Enter sends', async () => {
    const { box, onSubmit } = setup();
    type(box, 'liver normal');
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    await act(async () => { box.dispatchEvent(event); });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it('Shift+Enter inserts a newline (not prevented) and does not send', async () => {
    const { box, onSubmit } = setup();
    const event = new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true });
    await act(async () => { box.dispatchEvent(event); });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it('Enter that finishes an IME composition does not send', async () => {
    const { box, onSubmit } = setup();
    const event = new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true });
    await act(async () => { box.dispatchEvent(event); });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('Safari IME-confirming Enter (isComposing false, keyCode 229) does not send', async () => {
    const { box, onSubmit } = setup();
    type(box, '肝臓');
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter', keyCode: 229, which: 229 }); });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(box.value).toBe('肝臓');
  });

  it('isSendKey matches that rule', () => {
    expect(isSendKey({ key: 'Enter' })).toBe(true);
    expect(isSendKey({ key: 'Enter', shiftKey: true })).toBe(false);
    expect(isSendKey({ key: 'Enter', nativeEvent: { isComposing: true } })).toBe(false);
    expect(isSendKey({ key: 'Enter', isComposing: false, keyCode: 229 })).toBe(false);
    expect(isSendKey({ key: 'Enter', which: 229 })).toBe(false);
    expect(isSendKey({ key: 'Enter', nativeEvent: { isComposing: false, keyCode: 229 } })).toBe(false);
    expect(isSendKey({ key: 'Enter', keyCode: 13 })).toBe(true);
    expect(isSendKey({ key: 'a' })).toBe(false);
  });
});

describe('chat text box stylesheet agrees with the two-to-six-line sizing', () => {
  const fs = require('fs');
  const path = require('path');
  const read = (rel: string) => fs.readFileSync(path.resolve(__dirname, '../../src', rel), 'utf8');
  const rule = (css: string, selector: string) => {
    const body = css.replace(/\/\*[\s\S]*?\*\//g, '').split(selector + ' {')[1];
    return body.slice(0, body.indexOf('}'));
  };
  it.each([
    ['theme/assistantTheme.css', '.assistant-chatbot .rcb-chat-input-textarea', 7, 1],
    ['ui/ChatBotInput/ChatBotInput.css', '.rcb-chat-input-textarea', 6, 0],
  ])('%s', (sheet, selector, pad, border) => {
    const body = rule(read(sheet), selector);
    expect(body).toMatch(/line-height:\s*20px/);
    expect(body).toMatch(new RegExp(`min-height:\\s*${2 * 20 + 2 * pad + 2 * border}px`));
    expect(body).toMatch(new RegExp(`max-height:\\s*${COMPOSER_MAX_ROWS * 20 + 2 * pad + 2 * border}px`));
    expect(body).not.toMatch(/touch-action:\s*none/);
  });
  it('the text box has the full width; the buttons are on a row under it', () => {
    const box = rule(read('ui/ChatBotInput/ChatBotInput.css'), '.rcb-chat-input-textarea');
    expect(box).toMatch(/width:\s*100%/);
    expect(box).not.toMatch(/flex:\s*1\b/);
    expect(rule(read('ui/ChatBotInput/ChatBotInput.css'), '.rcb-chat-input-actions')).toMatch(/display:\s*flex/);
  });
});

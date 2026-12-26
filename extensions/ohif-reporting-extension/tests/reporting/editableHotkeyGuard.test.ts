// Viewer shortcuts must not fire while typing in the report document or the panel's editable fields.
import { installEditableHotkeyGuard, isReportingEditableKey } from '../../src/reporting/editableHotkeyGuard';

type Manager = { paused: boolean; disable: () => void; enable: () => void };

function fakeManager(): Manager {
  const manager: Manager = {
    paused: false,
    disable: () => {
      manager.paused = true;
    },
    enable: () => {
      manager.paused = false;
    },
  };
  return manager;
}

/** Mousetrap-like document bubble handler: records the key unless paused or the target is editable. */
function bindFakeHotkeys(manager: Manager, fired: string[]) {
  const handler = (event: KeyboardEvent) => {
    if (manager.paused) return;
    const path = event.composedPath();
    const target = (path[0] as HTMLElement) || (event.target as HTMLElement);
    const tag = target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) return;
    fired.push(event.key);
    event.preventDefault();
  };
  document.addEventListener('keydown', handler);
  return () => document.removeEventListener('keydown', handler);
}

function press(element: Element, key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, composed: true, ...init });
  element.dispatchEvent(event);
  return event;
}

describe('editable hotkey guard', () => {
  let manager: Manager;
  let fired: string[];
  let unbind: () => void;
  let remove: () => void;

  beforeEach(() => {
    document.body.innerHTML = `
      <div class="viewport" tabindex="0" id="viewport"></div>
      <div class="rpt-content">
        <div id="rr-document" class="rr-doc" contenteditable="true">
          <section data-section-name="Summary">
            <h4 id="title" contenteditable="false">Patient summary</h4>
            <p id="summary">Summary text</p>
          </section>
        </div>
        <textarea id="item"></textarea>
        <button id="panel-button">Generate</button>
      </div>
      <div id="host"></div>`;
    manager = fakeManager();
    fired = [];
    unbind = bindFakeHotkeys(manager, fired);
    remove = installEditableHotkeyGuard(() => manager);
  });

  afterEach(() => {
    remove();
    unbind();
    document.body.innerHTML = '';
  });

  it('does not run viewport shortcuts for keys typed in the report document', () => {
    const summary = document.getElementById('summary') as HTMLElement;
    const event = press(summary, 'r');
    press(summary, 'c');
    expect(fired).toEqual([]);
    expect(event.defaultPrevented).toBe(false);
    expect(manager.paused).toBe(false);
  });

  it('does not run viewport shortcuts when the key target is a non-editable section title inside .rr-doc', () => {
    const title = document.getElementById('title') as HTMLElement;
    press(title, 'r');
    expect(fired).toEqual([]);
  });

  it('does not run viewport shortcuts for keys in panel text fields, and keeps their own handlers', () => {
    const item = document.getElementById('item') as HTMLElement;
    const seen: string[] = [];
    item.addEventListener('keydown', e => seen.push((e as KeyboardEvent).key));
    press(item, 'l');
    expect(fired).toEqual([]);
    expect(seen).toEqual(['l']);
  });

  it('does not run viewport shortcuts for editable content inside a shadow root in the panel', () => {
    const host = document.getElementById('host') as HTMLElement;
    document.querySelector('.rpt-content')?.appendChild(host);
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = '<div id="sdoc" contenteditable="true"><p id="sp">shadow</p></div>';
    const p = shadow.getElementById('sp') as HTMLElement;
    press(p, 'r');
    expect(fired).toEqual([]);
  });

  it('still runs viewport shortcuts for keys outside editable areas', () => {
    press(document.getElementById('viewport') as HTMLElement, 'r');
    press(document.getElementById('panel-button') as HTMLElement, 'c');
    expect(fired).toEqual(['r', 'c']);
    expect(manager.paused).toBe(false);
  });

  it('does not cancel Enter, Tab or Ctrl shortcuts in the report document', () => {
    const summary = document.getElementById('summary') as HTMLElement;
    for (const key of ['Enter', 'Tab']) expect(press(summary, key).defaultPrevented).toBe(false);
    expect(press(summary, 'z', { ctrlKey: true }).defaultPrevented).toBe(false);
  });

  it('removes its listeners and restores shortcuts on cleanup', () => {
    remove();
    press(document.getElementById('summary') as HTMLElement, 'r');
    expect(manager.paused).toBe(false);
    remove = () => undefined;
  });

  it('detects editable keys from the composed path', () => {
    const summary = document.getElementById('summary') as HTMLElement;
    let captured: Event | null = null;
    summary.addEventListener('keydown', e => {
      captured = e;
    });
    press(summary, 'r');
    expect(captured && isReportingEditableKey(captured)).toBe(true);
  });
});

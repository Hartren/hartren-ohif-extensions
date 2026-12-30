// Report preview fixes: section Copy buttons, formatting toolbar, deletion in plain fields,
// the Generate pending indicator, and the linked measurement card. Synthetic data only.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import React from 'react';
import { panelApi, panelService, reportBox } from '../__fixtures__/panel';
import ReportingColumn from '../../src/ReportingColumn/ReportingColumn';
import ReportingStateService from '../../src/services/ReportingStateService/ReportingStateService';
import { canSign } from '../../src/services/ReportingStateService/reportingState';
import { updateReport } from '../../src/reportingActions';
import ReportContent from '../../src/reporting/ui/ReportContent';
import { editableFieldOf } from '../../src/reporting/ui/contextualToolbar';
import { sectionCopyButtons } from '../../src/reporting/ui/RichEditor';
import { EditorController } from '../../src/reporting/editor/EditorController';
import { findingLinkDetails } from '../../src/reporting/letterFindingLinks';
import ReportingDataService from '../../src/reporting/service/ReportingDataService';

afterEach(() => {
  cleanup();
  delete (window as any).config;
});

const toolbar = () => screen.queryByRole('toolbar', { name: 'Formatting' });

async function mountPreview() {
  const service = await panelService(panelApi());
  render(<ReportContent service={service} view="reporting" />);
  return service;
}

describe('section Copy buttons follow the paper', () => {
  it('observes the paper and its wrapper for size changes, and stops on unmount', async () => {
    const observed: Element[] = [];
    const disconnect = jest.fn();
    const original = (globalThis as any).ResizeObserver;
    (globalThis as any).ResizeObserver = class {
      observe(element: Element) {
        observed.push(element);
      }
      disconnect = disconnect;
      unobserve() {}
    };
    try {
      await mountPreview();
      const paper = reportBox();
      const wrap = paper.closest('.rr-paper-wrap');
      expect(wrap).not.toBeNull();
      expect(observed).toContain(paper);
      expect(observed).toContain(wrap);
      cleanup();
      expect(disconnect).toHaveBeenCalled();
    } finally {
      (globalThis as any).ResizeObserver = original;
    }
  });

  it('centres each button on its heading, so it stays out of the field below', () => {
    const wrap = document.createElement('div');
    const paper = document.createElement('div');
    paper.innerHTML =
      '<section data-section-name="Findings"><h4>Findings</h4><div data-field-type="GENERATIVE"><div data-generative><p>Nodule.</p></div></div></section>';
    wrap.appendChild(paper);
    document.body.appendChild(wrap);
    const rect = (top: number, height: number, right: number) =>
      ({ top, height, right, bottom: top + height, left: 0, width: right, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
    wrap.getBoundingClientRect = () => rect(0, 500, 400);
    paper.getBoundingClientRect = () => rect(0, 500, 400);
    paper.querySelector('h4')!.getBoundingClientRect = () => rect(100, 16, 380);
    const [button] = sectionCopyButtons(paper, wrap);
    // Heading middle at 108, button is 26 high, so its top is at 95.
    expect(button.top).toBe(95);
    expect(button.left).toBe(400 - 32);
    wrap.remove();
  });
});

describe('formatting toolbar only for rich-text fields', () => {
  const root = () => {
    const element = document.createElement('div');
    element.innerHTML =
      '<section data-section-name="Comparison"><h4 contenteditable="false">Comparison</h4><p><label contenteditable="false">Comparison</label><textarea id="cmp"></textarea></p><p class="plain">Plain words</p></section>' +
      '<section data-section-name="Impression"><h4 contenteditable="false">Impression</h4><div id="imp" data-field-type="GENERATIVE"><div data-generative><p id="t">Text</p></div></div></section>';
    document.body.appendChild(element);
    return element;
  };

  it('returns the rich-text field, and nothing for headings, labels, plain fields or section space', () => {
    const element = root();
    expect(editableFieldOf(element, element.querySelector('#t'))).toBe(element.querySelector('[data-generative]'));
    expect(editableFieldOf(element, element.querySelector('section'))).toBeNull();
    expect(editableFieldOf(element, element.querySelector('.plain'))).toBeNull();
    expect(editableFieldOf(element, element.querySelector('h4'))).toBeNull();
    expect(editableFieldOf(element, element.querySelector('label'))).toBeNull();
    expect(editableFieldOf(element, element.querySelector('#cmp'))).toBeNull();
    element.remove();
  });

  it('hides when the empty space of a heading row is clicked, and shows again in a rich-text field', async () => {
    await mountPreview();
    const paper = reportBox();
    const rich = paper.querySelector('[data-generative]') as HTMLElement;
    fireEvent.focusIn(paper);
    fireEvent.click(rich);
    expect(toolbar()).toBeTruthy();
    const section = paper.querySelector('section[data-section-name]') as HTMLElement;
    fireEvent.click(section);
    expect(toolbar()).toBeNull();
  });
});

describe('deletion keys in plain fields', () => {
  const LETTER =
    '<div class="panel-body">' +
    '<section data-section-name="Comparison"><h4>Comparison</h4><p><label>Comparison</label><textarea id="cmp">k alpha beta</textarea></p></section>' +
    '<section data-section-name="Findings"><h4>Findings</h4><div data-field-type="GENERATIVE"><div data-generative><p id="f1">Liver normal.</p></div></div></section>' +
    '</div>';

  const beforeInput = (target: HTMLElement, inputType: string) => {
    const event = new Event('beforeinput', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'inputType', { value: inputType });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };

  function setup() {
    document.body.innerHTML = '<div id="editor"></div>';
    const editor = document.getElementById('editor') as HTMLElement;
    const controller = new EditorController(editor, { historyDebounceMs: 400 });
    controller.setHtml(LETTER);
    return { editor, controller };
  }

  it('does not cancel Backspace or Delete in a plain textarea, even when the document selection sits before a heading', () => {
    const { editor } = setup();
    const textarea = editor.querySelector('#cmp') as HTMLTextAreaElement;
    // The document selection left just before the next section heading.
    const heading = editor.querySelectorAll('h4')[1];
    const range = document.createRange();
    range.setStartBefore(heading);
    range.collapse(true);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    for (const type of ['deleteContentBackward', 'deleteWordBackward', 'deleteContentForward', 'deleteWordForward']) {
      expect(beforeInput(textarea, type)).toBe(false);
    }
  });

  it('still protects a section heading in the rich text', () => {
    const { editor } = setup();
    const text = editor.querySelector('#f1')!.firstChild!;
    const range = document.createRange();
    range.setStart(text, 0);
    range.collapse(true);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    expect(beforeInput(editor, 'deleteContentBackward')).toBe(true);
  });
});

describe('Generate pending indicator on a new report', () => {
  const load = async (items: any[]) => {
    const service = new ReportingDataService({ api: panelApi({}, { items }) } as any);
    service.setSession({ sessionId: 's1', reportId: 'r1' });
    await service.initialize();
    return service;
  };

  it('is not pending when the report only holds study details the server added', async () => {
    const service = await load([
      { itemID: 'T1', itemType: 'Technique', itemText: 'CT chest.', source: 'Dicom' },
      { itemID: 'P1', itemType: 'PatientInfo', itemText: 'Female', source: 'Order' },
    ]);
    expect(service.isReportStale()).toBe(false);
  });

  it('is pending once dictation or typed data is there', async () => {
    const service = await load([
      { itemID: 'T1', itemType: 'Technique', itemText: 'CT chest.', source: 'Dicom' },
      { itemID: 'F1', itemType: 'Finding', itemText: 'Nodule.', source: 'Dictation' },
    ]);
    expect(service.isReportStale()).toBe(true);
  });

  it('clears after Generate, including one that returns no content', async () => {
    const service = await panelService(panelApi({}, { items: [{ itemID: 'F1', itemType: 'Finding', itemText: 'Nodule.' }] }));
    render(<ReportContent service={service} view="reporting" />);
    expect(service.isReportStale()).toBe(true);
    await act(async () => {
      await service.updateReport({ allowZeroFindings: true });
    });
    expect(service.isReportStale()).toBe(false);
  });
});

describe('Generate pending indicator through the Reporting panel action', () => {
  const metadata = [
    { itemID: 'T1', itemType: 'Technique', itemText: 'CT chest.', source: 'Dicom' },
    { itemID: 'P1', itemType: 'PatientInfo', itemText: 'Female', source: 'Order' },
  ];
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    cleanup();
    cleanups.splice(0).forEach(stop => stop());
  });

  async function mount(items: typeof metadata) {
    const stored: Array<{ itemID: string; itemType: string; itemText: string; source?: string }> = items.map(item => ({ ...item }));
    let sequence = 0;
    const api = panelApi({
      getReport: jest.fn(async () => ({ reportID: 'r1', items: stored.map(item => ({ ...item })) })),
      createItem: jest.fn(async (_s: string, _r: string, input: { itemType: string; itemText: string }) => {
        const item = { itemID: `N${++sequence}`, ...input };
        stored.push(item);
        return item;
      }),
    });
    const service = await panelService(api);
    const state = new ReportingStateService();
    state.setAvailable(true);
    state.setStale(service.isReportStale());
    const stop = service.onStaleChange(({ isStale }) => state.setStale(isStale));
    const servicesManager = {
      services: {
        reportingStateService: state,
        reportingDataService: service,
        uiNotificationService: { show: jest.fn() },
        ohifAssistantService: {
          isAssistantEnabled: () => true,
          ensureSession: async () => true,
          getSessionId: () => 's1',
          getSessionError: () => null,
        },
        assistantStateService: {
          EVENTS: { ACTIVE_SESSION_CHANGED: 'active' },
          subscribe: () => ({ unsubscribe: () => undefined }),
        },
      },
    };
    render(<ReportingColumn servicesManager={servicesManager} />);
    cleanups.push(() => {
      stop();
      service.destroy();
    });
    const hold = (method: 'render' | 'saveLetter') => {
      let release!: () => void;
      const gate = new Promise<void>(resolve => (release = resolve));
      const original = api[method].getMockImplementation();
      api[method].mockImplementationOnce(async (...args: unknown[]) => {
        await gate;
        return original(...args);
      });
      return () => release();
    };
    return { api, service, state, servicesManager, hold };
  }

  const button = () => document.querySelector('button.rpt-generate') as HTMLButtonElement;

  function expectPending(p: Awaited<ReturnType<typeof mount>>, pending: boolean) {
    expect(p.service.isReportStale()).toBe(pending);
    expect(p.state.getState().isStale).toBe(pending);
    expect(p.state.getState().updating).toBe(false);
    expect(button()).toBeTruthy();
    expect(button().getAttribute('data-stale')).toBe(pending ? 'true' : null);
  }

  it('keeps a finding added while Generate is in flight pending until the next Generate', async () => {
    const p = await mount([...metadata, { itemID: 'F1', itemType: 'Finding', itemText: 'Nodule.', source: 'Dictation' }]);
    const release = p.hold('render');
    let done!: Promise<void>;
    await act(async () => {
      done = updateReport(p.servicesManager);
    });
    expect(p.api.render).toHaveBeenCalledTimes(1);

    await act(async () => {
      await p.service.createItem({ itemType: 'Finding', itemText: 'Small pleural effusion.', source: 'Dictation' });
    });
    await act(async () => {
      release();
      await done;
    });
    expect(button().textContent).toContain('Update');
    expectPending(p, true);
    expect(canSign(p.state.getState())).toBe(false);

    await act(async () => {
      await updateReport(p.servicesManager);
    });
    expect(p.api.render).toHaveBeenCalledTimes(2);
    expectPending(p, false);
    expect(canSign(p.state.getState())).toBe(true);
  });

  it('keeps data added or changed while the generated draft is being saved pending', async () => {
    const p = await mount([...metadata, { itemID: 'F1', itemType: 'Finding', itemText: 'Nodule.', source: 'Dictation' }]);
    const release = p.hold('saveLetter');
    let done!: Promise<void>;
    await act(async () => {
      done = updateReport(p.servicesManager);
    });
    expect(p.api.saveLetter).toHaveBeenCalledTimes(1);
    await act(async () => {
      await p.service.updateItem('F1', { itemText: 'Two nodules.' });
    });
    await act(async () => {
      release();
      await done;
    });
    expectPending(p, true);

    await act(async () => {
      await updateReport(p.servicesManager);
    });
    expectPending(p, false);
  });

  it('clears an empty Generate on a new report with only automatic study details', async () => {
    const p = await mount(metadata);
    expectPending(p, false);
    await act(async () => {
      await updateReport(p.servicesManager);
    });
    expect(p.api.render).not.toHaveBeenCalled();
    expect(p.service.isZeroFindingsConfirmPending()).toBe(true);
    expectPending(p, false);

    await act(async () => {
      await updateReport(p.servicesManager, { allowZeroFindings: true });
    });
    expect(p.api.render).toHaveBeenCalledTimes(1);
    expect(p.state.getState().hasRendered).toBe(true);
    expectPending(p, false);
  });

  it('keeps findings pending when Generate fails', async () => {
    const p = await mount([{ itemID: 'F1', itemType: 'Finding', itemText: 'Nodule.', source: 'Dictation' }]);
    p.api.render.mockRejectedValueOnce(new Error('Generation failed'));
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await act(async () => {
        await updateReport(p.servicesManager);
      });
    } finally {
      log.mockRestore();
    }
    expectPending(p, true);
  });
});

describe('linked measurement card key image', () => {
  const measurement = (extra: Record<string, unknown> = {}) => ({
    itemID: 'M1',
    itemType: 'Measurement',
    itemText: JSON.stringify({ name: 'Length', value: '33.1', unit: 'mm', series: '3', instance: '38', ...extra }),
  });
  const finding = (keyImageItemId: string | null) => ({
    itemID: 'F1',
    itemType: 'Finding',
    itemText: 'Mass.',
    links: [{ linkId: 'L1', state: 'linked', measurementItemId: 'M1', keyImageItemId }],
  });
  const span = () => {
    const element = document.createElement('span');
    element.setAttribute('data-finding-link', 'L1');
    element.setAttribute('data-measurement', 'M1');
    element.textContent = 'Mass.';
    return element;
  };

  it('uses the stored key image while it exists', () => {
    const items = [finding('I1'), measurement(), { itemID: 'I1', itemType: 'Image', itemText: 'x', imageId: 'auto:s:3|i:38|f:1' }];
    expect(findingLinkDetails(span(), items).keyImageItemId).toBe('I1');
  });

  it('finds a key image added or replaced after the link, automatic or manual', () => {
    const later = [finding(null), measurement(), { itemID: 'I2', itemType: 'Image', itemText: 'x', imageId: 's:3|i:38' }];
    expect(findingLinkDetails(span(), later).keyImageItemId).toBe('I2');
    const replaced = [finding('I1'), measurement(), { itemID: 'I3', itemType: 'Image', itemText: 'x', imageId: 'auto:s:3|i:38|f:1' }];
    expect(findingLinkDetails(span(), replaced).keyImageItemId).toBe('I3');
  });

  it('does not use another image, another frame, or an image of another study', () => {
    expect(findingLinkDetails(span(), [finding(null), measurement(), { itemID: 'I4', itemType: 'Image', itemText: 'x', imageId: 's:3|i:39' }]).keyImageItemId).toBeNull();
    const otherFrame = [finding(null), measurement({ frame: 2 }), { itemID: 'I5', itemType: 'Image', itemText: 'x', imageId: 'auto:s:3|i:38|f:1' }];
    expect(findingLinkDetails(span(), otherFrame).keyImageItemId).toBeNull();
    const otherStudy = [
      finding(null),
      measurement({ studyUid: '1.2.3' }),
      { itemID: 'I6', itemType: 'Image', itemText: 'x', imageId: 's:3|i:38', studyUid: '1.2.4' },
    ];
    expect(findingLinkDetails(span(), otherStudy).keyImageItemId).toBeNull();
  });

  const mountCards = async () => {
    const items = [
      finding('I1'),
      measurement(),
      { itemID: 'I1', itemType: 'Image', itemText: 'stored image', imageId: 's:3|i:38' },
      {
        itemID: 'F2',
        itemType: 'Finding',
        itemText: 'Cyst.',
        links: [{ linkId: 'L2', state: 'linked', measurementItemId: 'M2', keyImageItemId: null }],
      },
      { ...measurement({ name: 'Cyst length', value: '12', instance: '40' }), itemID: 'M2' },
    ];
    const service = await panelService(
      panelApi({}, {
        items,
        templateId: 'user/brain',
        letterHtml:
          '<div><section data-section-name="Findings"><h4>Findings</h4>' +
          '<p><span class="finding-link" data-finding-link="L1" data-measurement="M1">Mass.</span></p>' +
          '<p><span class="finding-link" data-finding-link="L2" data-measurement="M2">Cyst.</span></p>' +
          '</section></div>',
        letterStatus: 'Draft',
        letterUpdatedAt: '2026-10-14T10:00:00Z',
      })
    );
    let resolveImage!: (src: string | null) => void;
    const imageUrl = jest.spyOn(service, 'getImageUrl').mockImplementation(
      () => new Promise<string | null>(resolve => {
        resolveImage = resolve;
      })
    );
    render(<ReportContent service={service} view="reporting" />);
    const open = (linkId: string) => {
      const element = reportBox().querySelector('[data-finding-link="' + linkId + '"]');
      expect(element).not.toBeNull();
      fireEvent.click(element as Element);
    };
    imageUrl.mockClear();
    open('L1');
    expect(imageUrl).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('finding-link-card').textContent).toContain('Loading key image…');
    return {
      imageUrl,
      open,
      resolve: async () => { await act(async () => { resolveImage('data:image/png;base64,AAAA'); }); },
    };
  };

  const expectEmptySecondCard = () => {
    const card = screen.getByTestId('finding-link-card');
    expect(within(card).getByText('Linked: Cyst length 12 mm')).toBeTruthy();
    expect(within(card).getByText('No key image for this measurement.')).toBeTruthy();
    expect(card.querySelector('img')).toBeNull();
  };

  it('ignores a pending key image after switching to a measurement without one', async () => {
    const cards = await mountCards();
    cards.open('L2');
    expectEmptySecondCard();
    await cards.resolve();
    expectEmptySecondCard();
    expect(screen.queryByAltText('Key image of the linked measurement')).toBeNull();
    expect(screen.getByTestId('finding-link-card').innerHTML).not.toContain('data:image/png;base64,AAAA');
    expect(cards.imageUrl).toHaveBeenCalledTimes(1);
  });

  it.each(['close button', 'clicking elsewhere'])('ignores a pending key image after closing with %s', async how => {
    const cards = await mountCards();
    if (how === 'close button') {
      fireEvent.click(screen.getByRole('button', { name: 'Close linked measurement' }));
    } else {
      fireEvent.click(reportBox().querySelector('h4') as Element);
    }
    expect(screen.queryByTestId('finding-link-card')).toBeNull();
    cards.open('L2');
    await cards.resolve();
    expectEmptySecondCard();
  });
});

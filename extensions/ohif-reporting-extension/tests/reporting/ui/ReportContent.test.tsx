import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { ReportApiError } from '../../../src/reporting/api/ReportApiError';
import { ReportApiClient } from '../../../src/reporting/api/ReportApiClient';
import { items as fixtureItems, rawTemplate } from '../../__fixtures__/templates';
import ReportingDataService from '../../../src/reporting/service/ReportingDataService';
import type { GenerateReportResult } from '../../../src/reporting/types';
import { ADD_IMAGE_ANSWERS, createAssistantCommands } from '../../../src/reporting/assistant/commands';
import type { CurrentImageSource } from '../../../src/reporting/currentImage';
import ReportContent from '../../../src/reporting/ui/ReportContent';
import TemplateDropdown from '../../../src/reporting/ui/TemplateDropdown';

jest.mock('../../../src/reporting/template/exportHtml', () => ({
  ...jest.requireActual('../../../src/reporting/template/exportHtml'),
  downloadHtml: jest.fn(),
  printHtml: jest.fn(async () => undefined),
}));

// The jump bar is switched off in src/reporting/ui/features.ts. These tests turn it on, so the bar
// stays covered for when it comes back; one test checks the real default.
const mockFeatures = { SHOW_JUMP_BAR: true };
jest.mock('../../../src/reporting/ui/features', () => ({
  get SHOW_JUMP_BAR() {
    return mockFeatures.SHOW_JUMP_BAR;
  },
}));

const SESSION = { sessionId: 's1', reportId: 'r1' };

function fakeApi(overrides: Record<string, any> = {}) {
  let sequence = 0;
  return {
    getReport: jest.fn(async () => ({ reportID: 'r1', items: fixtureItems.map(item => ({ ...item })) })),
    createReport: jest.fn(async () => ({ reportID: 'created', items: [] })),
    listTemplates: jest.fn(async () => [rawTemplate()]),
    getUserData: jest.fn(async () => ({})),
    createItem: jest.fn(async (_s: string, _r: string, input: any) => ({ itemID: `N${++sequence}`, itemType: input.itemType, itemText: input.itemText, organ: input.organ })),
    updateItem: jest.fn(async (_s: string, _r: string, item: any) => ({ ...item })),
    deleteItem: jest.fn(async () => undefined),
    render: jest.fn(async () => [] as GenerateReportResult[]),
    saveLetter: jest.fn(async (_s: string, _r: string, action: string, letter: any) => ({
      reportID: 'r1',
      items: [],
      templateId: letter.templateId,
      letterHtml: letter.letterHtml,
      letterStatus: { SaveDraft: 'Draft', Prelim: 'Preliminary', Sign: 'Signed' }[action],
      letterUpdatedAt: '2026-10-14T10:00:00Z',
    })),
    fetchImage: jest.fn(async () => new Blob(['PNG'], { type: 'image/png' })),
    extractText: jest.fn(async () => ({ text: 'Prior text', truncated: false })),
    ...overrides,
  } as unknown as ReportApiClient & Record<string, jest.Mock>;
}

async function mount(
  api = fakeApi(),
  props: { view?: 'reporting' | 'data'; expanded?: boolean; currentImage?: CurrentImageSource } = {}
) {
  const service = new ReportingDataService({ api });
  service.setSession(SESSION);
  // The panel puts the template picker above both views; mounted here the same way.
  const utils = render(
    <>
      <TemplateDropdown service={service} />
      <ReportContent
        service={service}
        view={props.view ?? 'reporting'}
        expanded={props.expanded}
        currentImage={props.currentImage}
      />
    </>
  );
  await act(async () => {
    await service.initialize();
  });
  return { service, api, ...utils };
}

const report = () => screen.getByRole('textbox', { name: 'Report' });

beforeEach(() => {
  mockFeatures.SHOW_JUMP_BAR = true;
  // These tests use the pinned toolbar and the native template select, which stay available through configuration.
  (window as any).config = { ...((window as any).config ?? {}), hartren: { reporting: { showFormattingToolbar: true, presentation: { formattingToolbar: 'pinned', templatePicker: 'select' } } } };
});
afterEach(() => {
  delete (window as any).config?.hartren;
});
afterEach(() => cleanup());

describe('Reporting view', () => {
  it('shows a loading state, then the editor with the template', async () => {
    const api = fakeApi({ listTemplates: jest.fn(() => new Promise(() => undefined)) });
    const service = new ReportingDataService({ api });
    service.setSession(SESSION);
    render(<ReportContent service={service} view="reporting" />);
    expect(await screen.findAllByText('Loading the report…')).not.toHaveLength(0);
    expect(screen.queryByRole('textbox', { name: 'Report' })).toBeNull();
  });

  it('A1: renders the sections of the selected template', async () => {
    await mount();
    expect(report()).toBeTruthy();
    expect(within(report()).getByRole('heading', { name: 'Findings' })).toBeTruthy();
    expect(within(report()).getByRole('heading', { name: 'Impression' })).toBeTruthy();
    expect((screen.getByLabelText('Template:') as HTMLSelectElement).value).toBe('user/brain');
  });

  it('the formatting toolbar moves sideways with the mouse wheel when the panel is too narrow for all of it', async () => {
    await mount();
    const toolbar = screen.getByRole('toolbar', { name: 'Formatting' });
    // jsdom does no layout: make the toolbar wider than its box
    Object.defineProperty(toolbar, 'scrollWidth', { configurable: true, value: 540 });
    Object.defineProperty(toolbar, 'clientWidth', { configurable: true, value: 440 });

    expect(fireEvent.wheel(toolbar, { deltaY: 60 })).toBe(false); // taken by the toolbar
    expect(toolbar.scrollLeft).toBe(60);
    fireEvent.wheel(toolbar, { deltaY: -20 });
    expect(toolbar.scrollLeft).toBe(40);
  });

  it('P17: lists the templates and switches the document when one is chosen', async () => {
    const other = { ...rawTemplate(), templateId: 'user/other', name: 'Other template', sections: [{ sectionName: 'Only', displayName: 'Only section', sectionType: 1, fields: [] }] };
    await mount(fakeApi({ listTemplates: jest.fn(async () => [rawTemplate(), other]) }));
    const select = screen.getByLabelText('Template:') as HTMLSelectElement;
    expect(Array.from(select.options).map(option => option.text)).toEqual(['Brain MRI', 'Other template']);

    fireEvent.change(select, { target: { value: 'user/other' } });

    expect(within(report()).getByRole('heading', { name: 'Only section' })).toBeTruthy();
    expect(within(report()).queryByRole('heading', { name: 'Findings' })).toBeNull();
  });

  it('A1/F6/F7: generating fills the AI fields, shows the skeleton meanwhile, and marks the fields', async () => {
    let release!: (results: GenerateReportResult[]) => void;
    const api = fakeApi({ render: jest.fn(() => new Promise<GenerateReportResult[]>(resolve => (release = resolve))) });
    const { service } = await mount(api);

    let done: Promise<boolean>;
    await act(async () => {
      done = service.updateReport();
    });
    expect(report().querySelectorAll('.form-section.skeleton').length).toBeGreaterThan(0);
    expect((screen.getByLabelText('Template:') as HTMLSelectElement).disabled).toBe(true);

    await act(async () => {
      release([{ xpath: "//*[@id='brain']", value: '<p>Right frontal cavity.</p>', itemIds: ['F1'], contentType: null }]);
      await done;
    });

    expect(report().querySelectorAll('.skeleton')).toHaveLength(0);
    expect(report().querySelector('#brain')!.textContent).toBe('Right frontal cavity.');
    expect(report().querySelector('#brain')!.classList.contains('rr-ai-applied')).toBe(true);
    expect((screen.getByLabelText('Template:') as HTMLSelectElement).disabled).toBe(false);
  });

  it.each([
    [
      'not signed in',
      new ReportApiError('x', 401, 'Not signed in', ['Your sign-in has expired. Please sign in again.']),
      'Not signed in',
      'Your sign-in has expired. Please sign in again.',
    ],
    [
      'a connection problem',
      ReportApiError.unreachable(),
      'Connection problem',
      'Could not reach the server. Check your connection and try again.',
    ],
    [
      'a server error',
      new ReportApiError('x', 500, 'Generate failed', ['The server answered 500.']),
      'Generate failed',
      'Generate failed. Your report is still here, try again.',
    ],
  ])('A10 to A15: %s opens a dialog with the title and messages, and the skeleton is gone', async (_label, error, title, message) => {
    const { service } = await mount(fakeApi({ render: jest.fn().mockRejectedValue(error) }));
    await act(async () => {
      await service.updateReport();
    });
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByRole('heading', { name: title })).toBeTruthy();
    expect(within(dialog).getByText(message)).toBeTruthy();
    expect(report().querySelectorAll('.skeleton')).toHaveLength(0);
  });

  it('the error dialog closes with the button and with Escape, and the next click works', async () => {
    const api = fakeApi({ render: jest.fn().mockRejectedValueOnce(ReportApiError.unreachable()).mockResolvedValue([]) });
    const { service } = await mount(api);
    await act(async () => {
      await service.updateReport();
    });
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();

    await act(async () => {
      await service.updateReport();
    });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(api.render).toHaveBeenCalledTimes(2);

    (api.render as jest.Mock).mockRejectedValueOnce(ReportApiError.unreachable());
    await act(async () => {
      await service.updateReport();
    });
    fireEvent.keyDown(await screen.findByRole('alertdialog'), { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it.each(['SaveDraft', 'Sign'] as const)(
    'a %s 5xx failure shows Close and no Regenerate',
    async action => {
      const api = fakeApi({
        render: jest.fn(async () => [
          { xpath: "//*[@id='brain']", value: '<p>Generated finding.</p>', itemIds: ['F1'], contentType: null },
        ]),
        saveLetter: jest
          .fn()
          // autosave after Generate succeeds once, then the explicit Save/Sign fails
          .mockResolvedValueOnce({
            reportID: 'r1',
            items: [],
            templateId: 'user/brain',
            letterHtml: '<p>Generated finding.</p>',
            letterStatus: 'Draft',
            letterUpdatedAt: '2026-10-14T10:00:00Z',
          })
          .mockRejectedValueOnce(
            new ReportApiError('x', 500, 'Something went wrong', [
              'Something went wrong. Your report is still here, try again.',
            ])
          ),
      });
      const { service } = await mount(api);
      await act(async () => {
        await service.updateReport();
      });
      expect(screen.queryByRole('alertdialog')).toBeNull();

      await act(async () => {
        if (action === 'SaveDraft') {
          await service.saveDraft();
        } else {
          await service.sign();
        }
      });

      const dialog = await screen.findByRole('alertdialog');
      expect(within(dialog).queryByRole('button', { name: 'Regenerate' })).toBeNull();
      expect(within(dialog).getByRole('button', { name: 'Close' })).toBeTruthy();
      // Letter path keeps its own title, not Generate failed.
      expect(within(dialog).queryByRole('heading', { name: 'Generate failed' })).toBeNull();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
      expect(screen.queryByRole('alertdialog')).toBeNull();
    }
  );

  it('Generate failure: plain message, Regenerate retries, and report data stays', async () => {
    const api = fakeApi({
      render: jest
        .fn()
        .mockRejectedValueOnce(new ReportApiError('x', 500, 'Generate failed', ['The server answered 500.']))
        .mockResolvedValueOnce([{ xpath: "//*[@id='brain']", value: '<p>Recovered finding.</p>', itemIds: ['F1'], contentType: null }]),
    });
    const { service } = await mount(api);
    expect(service.getItems().some(item => item.itemText === fixtureItems[0].itemText || item.itemID === 'F1' || item.itemType === 'Finding')).toBe(true);
    const itemsBefore = service.getItems().map(item => ({ id: item.itemID, text: item.itemText, type: item.itemType }));

    await act(async () => {
      await service.updateReport();
    });
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByRole('heading', { name: 'Generate failed' })).toBeTruthy();
    expect(within(dialog).getByText('Generate failed. Your report is still here, try again.')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Regenerate' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Close' })).toBeTruthy();
    expect(service.getItems()).toEqual(expect.arrayContaining(itemsBefore.map(row => expect.objectContaining({ itemID: row.id, itemText: row.text }))));

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Regenerate' }));
    });
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await waitFor(() => expect(api.render).toHaveBeenCalledTimes(2));
    expect(service.getItems()).toEqual(expect.arrayContaining(itemsBefore.map(row => expect.objectContaining({ itemID: row.id, itemText: row.text }))));
  });

  it('a failed load shows the reason and "Try again" loads it', async () => {
    const api = fakeApi({
      listTemplates: jest.fn().mockRejectedValueOnce(new ReportApiError('x', 503, 'Service unavailable', ['Try later'])).mockResolvedValue([rawTemplate()]),
    });
    const service = new ReportingDataService({ api });
    service.setSession(SESSION);
    render(<ReportContent service={service} view="reporting" />);

    const alert = await screen.findByText('Service unavailable');
    expect(alert).toBeTruthy();
    expect(screen.getByText('Try later')).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    await waitFor(() => expect(report()).toBeTruthy());
  });

  it('shows a message when there are no templates', async () => {
    await mount(fakeApi({ listTemplates: jest.fn(async () => []) }));
    expect(screen.getByText('No report templates')).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Template Builder' });
    expect(link.getAttribute('href')).toBe('https://www.hartren.com/user/templateBuilder');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(screen.queryByRole('textbox', { name: 'Report' })).toBeNull();
  });

  it('A22/A23: tells the user which findings were added under Other', async () => {
    const api = fakeApi({
      render: jest.fn(async () => [
        { xpath: "//*[@id='brain']", value: '<p>Brain.</p>', itemIds: ['F1'], contentType: null },
        { xpath: null, value: null, itemIds: ['F1', 'F2'], contentType: null },
      ]),
    });
    const { service } = await mount(api);
    await act(async () => {
      await service.updateReport();
    });
    expect(await screen.findByText(/1 finding did not fit a field in this template and was added under Other\./)).toBeTruthy();
    expect(report().querySelector('#Other')!.textContent).toContain('Sinuses');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(/did not fit a field/)).toBeNull();
  });

  it('A23: lists the findings in the notice when the template has no Other field', async () => {
    const noFindings = { templateId: 'user/simple', name: 'Simple', sections: [{ sectionName: 'Impression', displayName: 'Impression', sectionType: 1, fields: [] }] };
    const api = fakeApi({
      listTemplates: jest.fn(async () => [noFindings]),
      render: jest.fn(async () => [{ xpath: null, value: null, itemIds: ['F1', 'F2'], contentType: null }]),
    });
    const { service } = await mount(api);
    await act(async () => {
      await service.updateReport();
    });
    fireEvent.click(await screen.findByText(/the template has no Other field to hold them/));
    expect(screen.getByText(/Brain: Right frontal resection cavity\./)).toBeTruthy();
    expect(screen.getByText(/Sinuses: Mucosal thickening/)).toBeTruthy();
  });

  it('a new Generate clears the previous dialog and notice', async () => {
    const api = fakeApi({ render: jest.fn().mockRejectedValueOnce(ReportApiError.unreachable()).mockResolvedValue([]) });
    const { service } = await mount(api);
    await act(async () => {
      await service.updateReport();
    });
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    await act(async () => {
      await service.updateReport();
    });
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  describe('toolbar (F5)', () => {
    it('has every formatting button, with undo and redo disabled until there is something to undo', async () => {
      await mount();
      for (const name of ['Bold', 'Italic', 'Underline', 'Undo', 'Redo', 'Numbered list', 'Bulleted list', 'Outdent', 'Indent', 'Clear formatting']) {
        expect(screen.getByRole('button', { name })).toBeTruthy();
      }
      expect(screen.getByRole('combobox', { name: 'Font' })).toBeTruthy();
      expect(screen.getByRole('combobox', { name: 'Size' })).toBeTruthy();
      expect(screen.getByLabelText('Text colour')).toBeTruthy();
      expect((screen.getByRole('button', { name: 'Undo' }) as HTMLButtonElement).disabled).toBe(true);
      expect((screen.getByRole('button', { name: 'Redo' }) as HTMLButtonElement).disabled).toBe(true);
    });

    it('Undo becomes available after an edit and takes it back', async () => {
      const { service } = await mount();
      act(() => service.unlockPreview());
      const p = report().querySelector('#brain > [data-generative]') as HTMLElement;
      await act(async () => {
        p.innerHTML = 'typed';
        report().dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect((screen.getByRole('button', { name: 'Undo' }) as HTMLButtonElement).disabled).toBe(false);
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
      });
      expect(report().querySelector('#brain > [data-generative]')!.textContent).toBe('');
    });

    it('toolbar buttons do not steal the selection (mousedown is cancelled)', async () => {
      const { service } = await mount();
      act(() => service.unlockPreview());
      const notPrevented = fireEvent.mouseDown(screen.getByRole('button', { name: 'Bold' }));
      expect(notPrevented).toBe(false);
    });
  });
});

describe('the report preview is editable without an Edit step', () => {
  it('starts editable with the toolbar on, and has no Edit button', async () => {
    await mount();
    expect(report().getAttribute('contenteditable')).toBe('true');
    expect(report().getAttribute('aria-readonly')).not.toBe('true');
    expect((screen.getByRole('button', { name: 'Bold' }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByRole('button', { name: 'Edit the preview' })).toBeNull();
  });

  it('a typed edit marks the preview for Generate; Generate clears the mark and leaves the preview editable', async () => {
    const { service } = await mount();
    const p = report().querySelector('#brain > [data-generative]') as HTMLElement;
    await act(async () => {
      p.innerHTML = 'typed';
      report().dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(service.getLetterState().previewEdited).toBe(true);
    await act(async () => {
      await service.updateReport();
    });
    expect(service.getLetterState()).toMatchObject({ previewEdited: false, previewLocked: false });
    expect(report().getAttribute('contenteditable')).toBe('true');
  });
});

describe('drop and paste of images on the report preview', () => {
  const placeholder = () => report().querySelector('[data-image-drop-placeholder]');
  const png = () => new File([new Uint8Array([1, 2, 3])], 'scan.png', { type: 'image/png' });
  const huge = () => {
    const file = new File([new Uint8Array([1])], 'huge.png', { type: 'image/png' });
    Object.defineProperty(file, 'size', { value: 11 * 1024 * 1024 });
    return file;
  };

  function transfer(file: File) {
    return {
      types: ['Files'],
      files: [file],
      items: [{ kind: 'file', type: file.type, getAsFile: () => file }],
      dropEffect: 'copy',
      getData: () => '',
    };
  }

  function dispatch(type: string, file: File) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    const data = transfer(file);
    Object.defineProperty(event, 'dataTransfer', { value: data });
    Object.defineProperty(event, 'clipboardData', { value: data });
    report().dispatchEvent(event);
  }

  it('clears the drop placeholder and shows why when the file is too large', async () => {
    const { api } = await mount();
    await act(async () => {
      dispatch('dragover', huge());
    });
    expect(placeholder()).not.toBeNull();
    await act(async () => {
      dispatch('drop', huge());
    });
    expect(placeholder()).toBeNull();
    expect(screen.getByTestId('letter-image-error').textContent).toMatch(/larger than 10 MB/);
    expect(api.createItem).not.toHaveBeenCalled();
  });

  it('clears the placeholder and shows the API\'s own message when the upload is refused', async () => {
    const api = fakeApi({
      createItem: jest.fn(async () => {
        throw new ReportApiError('refused', 400, 'Image refused', ['The server refused the image.']);
      }),
    });
    await mount(api);
    await act(async () => {
      dispatch('dragover', png());
    });
    expect(placeholder()).not.toBeNull();
    await act(async () => {
      dispatch('drop', png());
    });
    await waitFor(() => expect(screen.getByTestId('letter-image-error').textContent).toMatch(/The server refused the image/));
    expect(placeholder()).toBeNull();
  });

  it('a failed upload with no message for users shows a plain sentence, not the raw error', async () => {
    const api = fakeApi({
      createItem: jest.fn(async () => {
        throw new TypeError('NetworkError when attempting to fetch resource. at ReportApiClient.request (client.ts:88)');
      }),
    });
    await mount(api);
    await act(async () => {
      dispatch('drop', png());
    });
    await waitFor(() =>
      expect(screen.getByTestId('letter-image-error').textContent).toBe(
        'The image could not be uploaded. Check your connection and try again.'
      )
    );
    expect(screen.getByTestId('letter-image-error').textContent).not.toMatch(/NetworkError|client\.ts/);
  });

  it('clears the drop placeholder when the letter stops being editable during a drag', async () => {
    let release!: (results: GenerateReportResult[]) => void;
    const api = fakeApi({
      render: jest.fn(() => new Promise<GenerateReportResult[]>(resolve => (release = resolve))),
    });
    const { service } = await mount(api);
    await act(async () => {
      dispatch('dragover', png());
    });
    expect(placeholder()).not.toBeNull();
    let pending!: Promise<boolean>;
    await act(async () => {
      pending = service.updateReport();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(report().getAttribute('contenteditable')).toBe('false');
    expect(placeholder()).toBeNull();
    release([]);
    await act(async () => {
      await pending;
    });
  });

  it('pasting one image uploads it once and places it on the letter once', async () => {
    const { api } = await mount();
    await act(async () => {
      dispatch('paste', png());
    });
    await waitFor(() => expect(api.createItem).toHaveBeenCalledTimes(1));
    expect(api.createItem.mock.calls[0][2]).toEqual(expect.objectContaining({ itemType: 'Image' }));
    const id = (await api.createItem.mock.results[0].value).itemID;
    await waitFor(() => expect(report().querySelectorAll(`img[data-report-item="${id}"]`)).toHaveLength(1));
    expect(report().querySelector(`img.rr-placed-image[data-report-item="${id}"]`)).not.toBeNull();
    expect(screen.queryByTestId('letter-image-error')).toBeNull();
  });

  it('a paste of text with an image inserts the text once', async () => {
    const { api } = await mount();
    const paragraph = report().querySelector('p') ?? report();
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    range.collapse(false);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    const before = (report().textContent ?? '').split('Pasted sentence').length - 1;
    const data = {
      types: ['text/html', 'text/plain', 'Files'],
      files: [png()],
      items: [{ kind: 'file', type: 'image/png', getAsFile: () => png() }],
      getData: (type: string) =>
        type === 'text/html' ? '<p>Pasted sentence</p>' : type === 'text/plain' ? 'Pasted sentence' : '',
    };
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: data });
    await act(async () => {
      paragraph.dispatchEvent(event);
    });
    await waitFor(() => expect(api.createItem).toHaveBeenCalledTimes(1));
    await act(async () => {});
    const after = (report().textContent ?? '').split('Pasted sentence').length - 1;
    expect(after - before).toBe(1);
  });

  it('a dropped image shows at once from the file, without fetching the copy just saved', async () => {
    const original = (URL as any).createObjectURL;
    (URL as any).createObjectURL = jest.fn(() => 'blob:local-preview');
    try {
      const api = fakeApi({
        createItem: jest.fn(async () => ({ itemID: 'N9', itemType: 'Image', itemText: '/api/StructuredReport/Image?reportId=r1&itemId=N9' })),
        fetchImage: jest.fn(async () => {
          throw new ReportApiError(404, 'Not found');
        }),
      });
      await mount(api);
      await act(async () => {
        dispatch('dragover', png());
        dispatch('drop', png());
      });
      await waitFor(() => expect(report().querySelector('img[data-report-item="N9"]')).not.toBeNull());
      await waitFor(() => expect(report().querySelector('img[data-report-item="N9"]')!.getAttribute('src')).toBe('blob:local-preview'));
      expect(api.fetchImage).not.toHaveBeenCalled();
      expect(screen.queryByTestId('letter-image-error')).toBeNull();
    } finally {
      (URL as any).createObjectURL = original;
    }
  });

  it('dragging an image on the letter moves that image, keeping its picture', async () => {
    const { service, api } = await mount();
    await act(async () => {
      await service.insertImageIntoLetter('IMG1', report().querySelector('#brain'));
    });
    const picture = report().querySelector('img[data-report-item="IMG1"]')!;
    const src = picture.getAttribute('src');
    const target = Array.from(report().querySelectorAll('section')).find(section => !section.contains(picture))!;
    expect(target).toBeTruthy();
    const store: Record<string, string> = {};
    const data = {
      setData: (type: string, value: string) => (store[type] = value),
      getData: (type: string) => store[type] ?? '',
      get types() {
        return Object.keys(store);
      },
      files: [],
      items: [],
      dropEffect: 'none',
      effectAllowed: 'all',
    };
    const fire = (type: string, node: Element) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'dataTransfer', { value: data });
      node.dispatchEvent(event);
    };
    // As in a browser, the drop placeholder follows the pointer into the section under it (jsdom has no
    // elementFromPoint), and the drop goes where the placeholder is.
    const doc = document as Document & { elementFromPoint?: (x: number, y: number) => Element | null };
    const hadElementFromPoint = 'elementFromPoint' in doc;
    const originalElementFromPoint = doc.elementFromPoint;
    doc.elementFromPoint = () => target;
    try {
      await act(async () => {
        fire('dragstart', picture);
        fire('dragover', target);
        fire('drop', target);
      });
    } finally {
      if (hadElementFromPoint) {
        doc.elementFromPoint = originalElementFromPoint;
      } else {
        delete doc.elementFromPoint;
      }
    }
    const placed = report().querySelectorAll('img[data-report-item="IMG1"]');
    expect(placed).toHaveLength(1);
    expect(placed[0]).toBe(picture);
    // The placeholder sat in the section, not in a field, and the letter had no Key images section: the
    // picture goes in a new one , still the same element.
    expect(target.contains(picture)).toBe(false);
    expect(picture.closest('section[data-key-images="auto"] .key-image__item')).not.toBeNull();
    expect(picture.getAttribute('src')).toBe(src);
    expect(api.createItem).not.toHaveBeenCalled();
  });

  it('resizes an image again and again, from any corner, keeping its aspect ratio', async () => {
    const { service } = await mount();
    await act(async () => {
      await service.insertImageIntoLetter('IMG1', report().querySelector('#brain'));
    });
    const picture = report().querySelector('img[data-report-item="IMG1"]') as HTMLElement;
    picture.setAttribute('height', '120');
    Object.defineProperty(report(), 'clientWidth', { configurable: true, value: 800 });
    let width = 200;
    picture.getBoundingClientRect = () => ({ left: 0, top: 0, right: width, bottom: width / 2, width, height: width / 2, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    fireEvent.click(picture);
    for (const corner of ['nw', 'ne', 'sw', 'se']) {
      const id = corner === 'se' ? 'image-resize-handle' : `image-resize-handle-${corner}`;
      expect(screen.getByTestId(id).getAttribute('aria-label')).toMatch(/^Resize image from the /);
    }
    const drag = (testId: string, dx: number) => {
      const handle = screen.getByTestId(testId);
      // jsdom has no PointerEvent: a MouseEvent of the same type carries clientX.
      act(() => {
        handle.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 100 }));
        document.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 100 + dx }));
        document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 100 + dx }));
      });
      width = parseInt(picture.style.width, 10);
    };
    drag('image-resize-handle', 100);
    expect(picture.style.width).toBe('300px');
    expect(picture.hasAttribute('height')).toBe(false);
    drag('image-resize-handle', -50); // the second drag works too
    expect(picture.style.width).toBe('250px');
    drag('image-resize-handle-nw', -50); // a left corner grows the image when dragged left
    expect(picture.style.width).toBe('300px');
    drag('image-resize-handle-sw', 40);
    expect(picture.style.width).toBe('260px');
    drag('image-resize-handle-ne', 20);
    expect(picture.style.width).toBe('280px');
  });

  it('selects and resizes the clicked picture, not the first one with its id', async () => {
    const { service } = await mount();
    await act(async () => {
      await service.insertImageIntoLetter('IMG1', report().querySelector('#brain'));
    });
    const picture = report().querySelector('img[data-report-item="IMG1"]') as HTMLElement;
    // An older letter can hold the same picture twice: put another copy first in the document.
    const copy = picture.cloneNode(true) as HTMLElement;
    copy.setAttribute('width', '217');
    copy.style.width = '';
    report().prepend(copy);
    Object.defineProperty(report(), 'clientWidth', { configurable: true, value: 800 });
    copy.getBoundingClientRect = () => ({ left: 0, top: 0, right: 217, bottom: 100, width: 217, height: 100, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    let width = 200;
    picture.getBoundingClientRect = () => ({ left: 10, top: 300, right: 10 + width, bottom: 300 + width / 2, width, height: width / 2, x: 10, y: 300, toJSON: () => ({}) }) as DOMRect;
    fireEvent.click(picture);
    const handle = await screen.findByTestId('image-resize-handle');
    expect(parseFloat(handle.style.top)).toBeGreaterThan(200);
    act(() => {
      handle.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 100 }));
      document.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 150 }));
      document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 150 }));
    });
    expect(picture.style.width).toBe('250px');
    expect(copy.getAttribute('width')).toBe('217');
  });

  it('unmounting during an image resize removes the document listeners', async () => {
    const { service, unmount } = await mount();
    await act(async () => {
      await service.insertImageIntoLetter('IMG1', report().querySelector('#brain'));
    });
    const placed = report().querySelector('img.rr-placed-image[data-report-item="IMG1"]')!;
    expect(placed).not.toBeNull();
    fireEvent.click(placed);
    const handle = await screen.findByTestId('image-resize-handle');
    const added: string[] = [];
    const removed: string[] = [];
    const add = jest.spyOn(document, 'addEventListener').mockImplementation(function (this: Document, type: string, ...rest: any[]) {
      added.push(type);
      return (EventTarget.prototype.addEventListener as any).call(this, type, ...rest);
    } as any);
    const remove = jest.spyOn(document, 'removeEventListener').mockImplementation(function (this: Document, type: string, ...rest: any[]) {
      removed.push(type);
      return (EventTarget.prototype.removeEventListener as any).call(this, type, ...rest);
    } as any);
    try {
      fireEvent.pointerDown(handle, { clientX: 10, pointerId: 1 });
      expect(added).toEqual(expect.arrayContaining(['pointermove', 'pointerup', 'pointercancel']));
      unmount();
      expect(removed).toEqual(expect.arrayContaining(['pointermove', 'pointerup', 'pointercancel']));
    } finally {
      add.mockRestore();
      remove.mockRestore();
    }
  });

  it('does not drop or paste while the letter is not editable', async () => {
    let release!: (results: GenerateReportResult[]) => void;
    const api = fakeApi({
      render: jest.fn(() => new Promise<GenerateReportResult[]>(resolve => (release = resolve))),
    });
    const { service } = await mount(api);
    const pending = service.updateReport();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(report().getAttribute('contenteditable')).toBe('false');
    await act(async () => {
      dispatch('dragover', png());
      dispatch('drop', png());
      dispatch('paste', png());
    });
    expect(placeholder()).toBeNull();
    expect(screen.queryByTestId('letter-image-error')).toBeNull();
    expect(api.createItem).not.toHaveBeenCalled();
    release([]);
    await act(async () => {
      await pending;
    });
  });
});

describe('both views (P14, F9, H2)', () => {
  it('keeps both mounted, and only the active one is exposed', async () => {
    const { container } = await mount(fakeApi(), { view: 'reporting' });
    const reporting = container.querySelector('.rr-view--reporting')!;
    const data = container.querySelector('.rr-view--data')!;
    expect(reporting.getAttribute('aria-hidden')).toBe('false');
    expect(data.getAttribute('aria-hidden')).toBe('true');
    expect(data.getAttribute('data-active')).toBe('false');
    expect(data.querySelector('.rr-group')).not.toBeNull(); // still there, only hidden
  });

  it('switching the view keeps the editor and what was typed in it', async () => {
    const { rerender, service, container } = await mount(fakeApi(), { view: 'reporting' });
    const field = report().querySelector('#brain > [data-generative]') as HTMLElement;
    field.innerHTML = 'kept';
    const withPicker = (view: 'reporting' | 'data') => (
      <>
        <TemplateDropdown service={service} />
        <ReportContent service={service} view={view} />
      </>
    );
    rerender(withPicker('data'));
    rerender(withPicker('reporting'));
    expect(container.querySelector('#brain > [data-generative]')).toBe(field);
    expect(field.textContent).toBe('kept');
  });

  it('expanded exposes both views', async () => {
    const { container } = await mount(fakeApi(), { view: 'reporting', expanded: true });
    expect(container.querySelector('.rr-view--reporting')!.getAttribute('aria-hidden')).toBe('false');
    expect(container.querySelector('.rr-view--data')!.getAttribute('aria-hidden')).toBe('false');
    expect(container.querySelector('.rr-root')!.getAttribute('data-expanded')).toBe('true');
  });
});

describe('Report data view', () => {
  const group = (name: string) => screen.getByRole('region', { name });
  const listOf = (name: string) => within(group(name)).getByRole('list', { name });
  const rowsOf = (name: string) => within(listOf(name)).getAllByRole('listitem');
  const savedReport = (items: any[], extra: Record<string, unknown> = {}) =>
    jest.fn(async () => ({ reportID: 'r1', items, ...extra }));
  // Deleting asks first: the delete button opens a dialog, and this answers Delete in it.
  const confirmDelete = async () => {
    await act(async () => {
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    });
  };

  it('has no jump bar by default: not while the report data loads, not once it is there', async () => {
    // the real default of src/reporting/ui/features.ts, not the "on" the other tests use
    const real = jest.requireActual('../../../src/reporting/ui/features');
    expect(real.SHOW_JUMP_BAR).toBe(false);
    mockFeatures.SHOW_JUMP_BAR = real.SHOW_JUMP_BAR;

    let release!: (report: unknown) => void;
    const api = fakeApi({ getReport: jest.fn(() => new Promise(resolve => (release = resolve))) });
    const service = new ReportingDataService({ api });
    service.setSession(SESSION);
    const { container } = render(<ReportContent service={service} view="data" />);
    let initializing!: Promise<void>;
    await act(async () => {
      initializing = service.initialize();
    });
    expect(container.querySelector('.rr-data-skeleton')).toBeTruthy(); // the groups still show their skeleton
    expect(container.querySelector('.rr-nav')).toBeNull();

    await act(async () => {
      release({ reportID: 'r1', items: fixtureItems.map(item => ({ ...item })) });
      await initializing;
    });
    expect(container.querySelector('.rr-nav')).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Report sections' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Findings' })).toBeTruthy();
    // every group is still there, the draft inputs and the images as well
    expect(container.querySelectorAll('.rr-data-scroll > section')).toHaveLength(11);
    expect(container.querySelector('.rr-data-scroll > section[data-group="Image"]')).toBeTruthy();
  });

  it('shows a skeleton while the report data loads, then the groups in its place', async () => {
    let release!: (report: unknown) => void;
    const api = fakeApi({ getReport: jest.fn(() => new Promise(resolve => (release = resolve))) });
    const service = new ReportingDataService({ api });
    service.setSession(SESSION);
    const { container } = render(<ReportContent service={service} view="data" />);

    // before the load starts too: never a blank panel
    expect(container.querySelector('.rr-data-skeleton')).toBeTruthy();
    let initializing!: Promise<void>;
    await act(async () => {
      initializing = service.initialize();
    });
    expect(screen.getByText('Loading the report data…').getAttribute('role')).toBe('status');
    expect(container.querySelector('.rr-data-scroll')!.getAttribute('aria-busy')).toBe('true');
    expect(container.querySelector('.rr-nav--skeleton')).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Report sections' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Findings' })).toBeNull();

    await act(async () => {
      release({ reportID: 'r1', items: fixtureItems.map(item => ({ ...item })) });
      await initializing;
    });

    expect(container.querySelector('.rr-data-skeleton')).toBeNull();
    expect(container.querySelector('.rr-nav--skeleton')).toBeNull();
    expect(container.querySelector('.rr-data-scroll')!.hasAttribute('aria-busy')).toBe(false);
    expect(screen.getByRole('navigation', { name: 'Report sections' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Findings' })).toBeTruthy();
  });

  describe('groups', () => {
    it('B1/B8: lists the captured items in their groups, numbers findings and impressions, and leaves images out of them', async () => {
      await mount(fakeApi(), { view: 'data' });
      const findings = rowsOf('Findings');
      expect(findings.map(row => row.getAttribute('data-item-type'))).toEqual(['Finding', 'Finding']);
      expect(within(findings[0]).getByText('Right frontal resection cavity.')).toBeTruthy();
      expect(findings[0].querySelector('.rr-ord')!.textContent).toBe('1');
      expect(findings[1].querySelector('.rr-ord')!.textContent).toBe('2');
      expect(within(findings[0]).getByText('Brain')).toBeTruthy(); // the organ
      expect(rowsOf('Impression')).toHaveLength(1);
      expect(rowsOf('Impression')[0].querySelector('.rr-ord')!.textContent).toBe('1');
    });

    it('has a group for each kind of item, the letter ones first and the draft inputs after', async () => {
      await mount(fakeApi(), { view: 'data' });
      const names = Array.from(document.querySelectorAll('.rr-data-scroll > section')).map(section => section.getAttribute('data-group'));
      expect(names).toEqual([
        'ClinicalInfo',
        'Technique',
        'Comparison',
        'Finding',
        'Impression',
        'Recommendation',
        'Summary',
        'ReportInstruction',
        'Measurement',
        'PriorReport',
        'Image',
      ]);
    });

    it('shows one Report instructions group with the older Instruction and ContentInstruction items in it', async () => {
      await mount(
        fakeApi({
          getReport: savedReport([
            ...fixtureItems.map(item => ({ ...item })),
            { itemID: 'X1', itemType: 'Instruction', itemText: 'Bold the organ names.' },
            { itemID: 'E1', itemType: 'ContentInstruction', itemText: 'Remove the second sentence of the findings.' },
            { itemID: 'R1', itemType: 'ReportInstruction', itemText: 'Number the impression.' },
          ]),
        }),
        { view: 'data' }
      );
      const names = Array.from(document.querySelectorAll('.rr-data-scroll > section')).map(section => section.getAttribute('data-group'));
      expect(names).not.toContain('Instruction');
      expect(names).not.toContain('ContentInstruction');
      expect(names.filter(name => name === 'ReportInstruction')).toHaveLength(1);
      expect(screen.queryByRole('region', { name: 'Content edits' })).toBeNull();
      expect(screen.queryByRole('region', { name: 'Other' })).toBeNull();
      const chips = within(listOf('Report instructions')).getAllByRole('listitem').map(chip => chip.querySelector('span')!.textContent);
      expect(chips).toEqual(['Bold the organ names.', 'Remove the second sentence of the findings.', 'Number the impression.']);
      expect(within(group('Report instructions')).getByText('Every Generate follows these')).toBeTruthy();
    });

    it('B9: shows an empty state', async () => {
      await mount(fakeApi({ getReport: savedReport([]) }), { view: 'data' });
      expect(screen.getByText(/Nothing has been captured yet/)).toBeTruthy();
    });

    it('gathers every type it has no group for into one "Other" section, last, without an add button', async () => {
      await mount(
        fakeApi({
          getReport: savedReport([
            { itemID: 'P1', itemType: 'PatientInfo', itemText: 'Female, 54' },
            { itemID: 'F1', itemType: 'Finding', itemText: 'A finding.' },
            { itemID: 'R1', itemType: 'ReportItem', itemText: 'CT chest without contrast, from the study header.' },
          ]),
        }),
        { view: 'data' }
      );
      const other = group('Other');
      expect(within(other).getByText('Female, 54')).toBeTruthy();
      expect(within(other).getByText('CT chest without contrast, from the study header.')).toBeTruthy();
      expect(within(other).queryByText('A finding.')).toBeNull();
      expect(within(other).queryByRole('button', { name: /^Add/ })).toBeNull();
      // One named section, never the raw type names as headings.
      expect(screen.queryByRole('region', { name: 'PatientInfo' })).toBeNull();
      expect(screen.queryByRole('region', { name: 'ReportItem' })).toBeNull();
      const names = Array.from(document.querySelectorAll('.rr-data-scroll > section')).map(section => section.getAttribute('data-group'));
      expect(names.at(-1)).toBe('Other');
      // In the jump list, with its count.
      const nav = screen.getByRole('navigation', { name: 'Report sections' });
      expect(within(nav).getByRole('button', { name: /^Other/ }).textContent).toContain('2');
    });

    it('tags the items prefilled from the study with their source, and they can be edited and deleted', async () => {
      await mount(
        fakeApi({
          getReport: savedReport([
            { itemID: 'P1', itemType: 'PatientInfo', itemText: 'Age: 54-year-old.', source: 'Dicom' },
            { itemID: 'C1', itemType: 'ClinicalInfo', itemText: 'Indication: Synthetic reason.', source: 'Order' },
            { itemID: 'C2', itemType: 'ClinicalInfo', itemText: 'Dictated reason.', source: 'Dictation' },
          ]),
        }),
        { view: 'data' }
      );
      const row = (id: string) => document.querySelector(`[data-item-id="${id}"]`) as HTMLElement;
      expect(row('P1').querySelector('.rr-source-tag')!.textContent).toBe('DICOM');
      expect(row('C1').querySelector('.rr-source-tag')!.textContent).toBe('Order');
      expect(row('C2').querySelector('.rr-source-tag')).toBeNull();
      expect(within(row('P1')).getByRole('button', { name: 'Edit item' })).toBeTruthy();
      expect(within(row('C1')).getByRole('button', { name: 'Delete item' })).toBeTruthy();
    });

    it('has no Other section or chip while every item has a section of its own', async () => {
      await mount(fakeApi(), { view: 'data' });
      expect(screen.queryByRole('region', { name: 'Other' })).toBeNull();
      expect(within(screen.getByRole('navigation', { name: 'Report sections' })).queryByRole('button', { name: /^Other/ })).toBeNull();
    });

    it('the jump bar lists every group with its count, and marks the groups that changed since Generate', async () => {
      const { service } = await mount(fakeApi(), { view: 'data' });
      const nav = screen.getByRole('navigation', { name: 'Report sections' });
      const chip = (label: string) => within(nav).getByRole('button', { name: new RegExp(`^${label}`) });
      expect(chip('Findings').textContent).toContain('2');
      expect(chip('Impression').textContent).toContain('1');
      expect(within(within(nav).getByRole('group', { name: 'On the report' })).getByRole('button', { name: /^Findings/ })).toBeTruthy();
      expect(within(nav).getByRole('group', { name: 'Draft inputs' })).toBeTruthy();
      expect(within(nav).queryByText('On the report')).toBeNull();
      expect(nav.querySelector('.rr-nav-divider')).toBeTruthy();
      expect(chip('Findings').getAttribute('data-dirty')).toBeNull();

      await act(async () => {
        await service.createItem({ itemType: 'Technique', itemText: 'Axial T1.' });
      });
      expect(chip('Technique').getAttribute('data-dirty')).toBe('true');
      expect(chip('Technique').textContent).toContain('1');
      expect(chip('Findings').getAttribute('data-dirty')).toBeNull();
    });

    it('a chip scrolls its group into view', async () => {
      await mount(fakeApi(), { view: 'data' });
      const scrolled = jest.fn();
      (group('Impression') as any).scrollIntoView = scrolled;
      fireEvent.click(within(screen.getByRole('navigation', { name: 'Report sections' })).getByRole('button', { name: /^Impression/ }));
      expect(scrolled).toHaveBeenCalledTimes(1);
    });

    it('the mouse wheel moves the jump bar left and right, so the chips that do not fit can be reached', async () => {
      await mount(fakeApi(), { view: 'data' });
      const nav = screen.getByRole('navigation', { name: 'Report sections' });
      // jsdom does no layout: make the bar wider than its box
      Object.defineProperty(nav, 'scrollWidth', { configurable: true, value: 900 });
      Object.defineProperty(nav, 'clientWidth', { configurable: true, value: 300 });

      expect(fireEvent.wheel(nav, { deltaY: 120 })).toBe(false); // taken by the bar
      expect(nav.scrollLeft).toBe(120);
      fireEvent.wheel(nav, { deltaY: -50 });
      expect(nav.scrollLeft).toBe(70);
    });
  });

  describe('asking before a delete', () => {
    const press = async (row: HTMLElement, name = 'Delete item') => {
      await act(async () => {
        fireEvent.click(within(row).getByRole('button', { name }));
      });
    };
    const dialog = () => screen.getByRole('dialog');
    const answer = (name: string) => within(dialog()).getByRole('button', { name }) as HTMLButtonElement;

    it('opens a question first and deletes nothing yet: it names the item and shows its text', async () => {
      const { api } = await mount(fakeApi(), { view: 'data' });
      await press(rowsOf('Findings')[1]);

      expect(within(dialog()).getByRole('heading', { name: 'Delete this finding?' })).toBeTruthy();
      expect(within(dialog()).getByText('Mucosal thickening in the left maxillary sinus.')).toBeTruthy();
      expect(dialog().className).toContain('rr-dialog--danger');
      expect(api.deleteItem).not.toHaveBeenCalled();
      expect(rowsOf('Findings')).toHaveLength(2);
    });

    it('puts focus on Cancel, so a stray Enter does not delete', async () => {
      await mount(fakeApi(), { view: 'data' });
      await press(rowsOf('Findings')[0]);
      expect(document.activeElement).toBe(answer('Cancel'));
    });

    it('Cancel, Escape and a click outside the card all close it without deleting', async () => {
      const { api } = await mount(fakeApi(), { view: 'data' });

      await press(rowsOf('Findings')[0]);
      fireEvent.click(answer('Cancel'));
      expect(screen.queryByRole('dialog')).toBeNull();

      await press(rowsOf('Findings')[0]);
      fireEvent.keyDown(dialog(), { key: 'Escape' });
      expect(screen.queryByRole('dialog')).toBeNull();

      await press(rowsOf('Findings')[0]);
      fireEvent.mouseDown(document.querySelector('.rr-dialog-overlay')!);
      expect(screen.queryByRole('dialog')).toBeNull();

      expect(api.deleteItem).not.toHaveBeenCalled();
      expect(rowsOf('Findings')).toHaveLength(2);
    });

    it('Delete deletes it once, even when pressed twice, and waits while it runs', async () => {
      let release!: () => void;
      const api = fakeApi({ deleteItem: jest.fn(() => new Promise<void>(resolve => (release = resolve))) });
      await mount(api, { view: 'data' });
      await press(rowsOf('Findings')[0]);

      const button = answer('Delete');
      await act(async () => {
        fireEvent.click(button);
        fireEvent.click(button);
      });
      expect(api.deleteItem).toHaveBeenCalledTimes(1);
      expect(button.disabled).toBe(true);
      expect(answer('Cancel').disabled).toBe(true);

      await act(async () => {
        release();
      });
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('shows only the start of a long item', async () => {
      const long = `${'A very long finding. '.repeat(30)}The end.`;
      await mount(fakeApi({ getReport: savedReport([{ itemID: 'L1', itemType: 'Finding', itemText: long }]) }), { view: 'data' });
      await press(rowsOf('Findings')[0]);
      const quote = dialog().querySelector('blockquote')!.textContent as string;
      expect(quote.length).toBeLessThanOrEqual(241);
      expect(quote.endsWith('…')).toBe(true);
      expect(quote).not.toContain('The end.');
    });

    it('asks the same way for an instruction, a measurement, a prior report and an image', async () => {
      const items = [
        { itemID: 'X1', itemType: 'Instruction', itemText: 'Bold the organ names.' },
        { itemID: 'M1', itemType: 'Measurement', itemText: JSON.stringify({ name: 'Spleen', value: '11', unit: 'cm' }) },
        { itemID: 'P1', itemType: 'PriorReport', itemText: 'DOE, JANE. CT chest 2023. Private history.' },
        { itemID: 'IMG1', itemType: 'Image', itemText: 'data:image/png;base64,AAAA' },
      ];
      const { api } = await mount(fakeApi({ getReport: savedReport(items) }), { view: 'data' });
      const ask = async (scope: HTMLElement, name: string) => {
        await press(scope, name);
        return dialog();
      };

      let asked = await ask(group('Report instructions'), 'Remove instruction');
      expect(within(asked).getByRole('heading', { name: 'Delete this instruction?' })).toBeTruthy();
      expect(asked.querySelector('blockquote')!.textContent).toBe('Bold the organ names.');
      fireEvent.click(answer('Cancel'));

      asked = await ask(group('Measurements'), 'Remove measurement');
      expect(within(asked).getByRole('heading', { name: 'Delete this measurement?' })).toBeTruthy();
      expect(asked.querySelector('blockquote')!.textContent).toBe('Spleen: 11 cm');
      fireEvent.click(answer('Cancel'));

      asked = await ask(group('Prior reports'), 'Remove prior report');
      expect(within(asked).getByRole('heading', { name: 'Delete this prior report?' })).toBeTruthy();
      expect(asked.querySelector('blockquote')!.textContent).toBe('Prior report 1');
      expect(asked.textContent).not.toMatch(/DOE|JANE|Private/); // the text of a prior report is never shown
      fireEvent.click(answer('Cancel'));

      asked = await ask(document.body, 'Remove image'); // the images group is not a named region
      expect(within(asked).getByRole('heading', { name: 'Delete this image?' })).toBeTruthy();
      expect(asked.querySelector('blockquote')).toBeNull(); // an image has no text to show
      fireEvent.click(answer('Cancel'));

      expect(api.deleteItem).not.toHaveBeenCalled();
    });

    it('closes by itself when the item goes away while it is open', async () => {
      const { service } = await mount(fakeApi(), { view: 'data' });
      await press(rowsOf('Findings')[1]);
      expect(screen.queryByRole('dialog')).not.toBeNull();
      await act(async () => {
        await service.deleteItem('F2'); // for instance, the assistant removed it
      });
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  describe("the Assistant's delete asks first", () => {
    const dialog = () => screen.getByRole('dialog');
    const answer = (name: string) => within(dialog()).getByRole('button', { name }) as HTMLButtonElement;
    const findingF2 = () => ({ itemID: 'F2', itemType: 'Finding', itemText: 'Mucosal thickening in the left maxillary sinus.' });

    it('shows the same delete question with the item, and Delete answers yes without deleting by itself', async () => {
      const { service, api } = await mount(fakeApi(), { view: 'data' });
      let asked!: Promise<boolean>;
      await act(async () => {
        asked = service.askToRemove(findingF2());
      });
      expect(within(dialog()).getByRole('heading', { name: 'Delete this finding?' })).toBeTruthy();
      expect(within(dialog()).getByText('Mucosal thickening in the left maxillary sinus.')).toBeTruthy();
      expect(dialog().textContent).toMatch(/The Assistant asked to delete it\./);
      expect(dialog().className).toContain('rr-dialog--danger');
      await act(async () => {
        fireEvent.click(answer('Delete'));
      });
      await expect(asked).resolves.toBe(true);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(api.deleteItem).not.toHaveBeenCalled(); // the command deletes, after the answer
    });

    it('Keep answers no, and Escape does too', async () => {
      const { service } = await mount(fakeApi(), { view: 'data' });
      let asked!: Promise<boolean>;
      await act(async () => {
        asked = service.askToRemove(findingF2());
      });
      await act(async () => {
        fireEvent.click(answer('Keep'));
      });
      await expect(asked).resolves.toBe(false);
      expect(screen.queryByRole('dialog')).toBeNull();

      await act(async () => {
        asked = service.askToRemove(findingF2());
      });
      await act(async () => {
        fireEvent.keyDown(dialog(), { key: 'Escape' });
      });
      await expect(asked).resolves.toBe(false);
    });

    it('an image shows no text in the question', async () => {
      const { service } = await mount(fakeApi(), { view: 'data' });
      await act(async () => {
        void service.askToRemove({ itemID: 'IMG1', itemType: 'Image', itemText: 'data:image/png;base64,AAAA' });
      });
      expect(within(dialog()).getByRole('heading', { name: 'Delete this image?' })).toBeTruthy();
      expect(dialog().querySelector('blockquote')).toBeNull();
      expect(dialog().textContent).not.toMatch(/base64/);
    });

    it('a key image shows its thumbnail and "Key image n", so a wrong pick can be caught', async () => {
      const items = [
        { itemID: 'F1', itemType: 'Finding', itemText: 'Right frontal resection cavity.' },
        { itemID: 'IMG1', itemType: 'Image', itemText: 'data:image/png;base64,AAAA' },
        { itemID: 'IMG2', itemType: 'Image', itemText: 'data:image/png;base64,BBBB' },
      ];
      const { service } = await mount(fakeApi({ getReport: savedReport(items) }), { view: 'data' });
      await act(async () => {
        void service.askToRemove(items[2]);
      });
      const shown = await waitFor(() => {
        const figure = dialog().querySelector('[data-testid="delete-image"]') as HTMLElement;
        expect(figure?.querySelector('img')).toBeTruthy();
        return figure;
      });
      expect(shown.querySelector('figcaption')?.textContent).toBe('Key image 2');
      expect(shown.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,BBBB');
      expect(dialog().textContent).not.toMatch(/base64/);
    });

    it('closes by itself, keeping the item, when the item goes away or the report is signed elsewhere', async () => {
      const api = fakeApi();
      const { service } = await mount(api, { view: 'data' });
      let asked!: Promise<boolean>;
      await act(async () => {
        asked = service.askToRemove(findingF2());
      });
      expect(screen.queryByRole('dialog')).not.toBeNull();
      (api.getReport as jest.Mock).mockResolvedValueOnce({ reportID: 'r1', items: fixtureItems.filter(item => item.itemID !== 'F2').map(item => ({ ...item })) });
      await act(async () => {
        await service.reloadItems();
      });
      await expect(asked).resolves.toBe(false);
      expect(screen.queryByRole('dialog')).toBeNull();

      await act(async () => {
        asked = service.askToRemove({ itemID: 'F1', itemType: 'Finding', itemText: 'Right frontal resection cavity.' });
      });
      expect(screen.queryByRole('dialog')).not.toBeNull();
      (api.createItem as jest.Mock).mockRejectedValueOnce(new ReportApiError('Signed', 409, 'Conflict', ['Signed']));
      await act(async () => {
        await service.createItem({ itemType: 'Finding', itemText: 'x' }).catch(() => undefined);
      });
      await expect(asked).resolves.toBe(false);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(api.deleteItem).not.toHaveBeenCalled();
    });

    it("the Assistant's delete command, end to end: asks, then deletes after Delete", async () => {
      const { service, api } = await mount(fakeApi(), { view: 'data' });
      const commands = createAssistantCommands(service);
      let answerText!: Promise<string>;
      await act(async () => {
        answerText = commands.deleteReportItem.commandFn({ itemID: 'F2' });
      });
      expect(within(dialog()).getByRole('heading', { name: 'Delete this finding?' })).toBeTruthy();
      expect(api.deleteItem).not.toHaveBeenCalled();
      await act(async () => {
        fireEvent.click(answer('Delete'));
      });
      await expect(answerText).resolves.toBe('Deleted the finding.');
      expect(api.deleteItem).toHaveBeenCalledWith('s1', 'r1', 'F2');
      expect(rowsOf('Findings')).toHaveLength(1);
    });
  });

  describe('adding (B1 to B3)', () => {
    const open = async (api = fakeApi(), label = 'Add finding') => {
      const mounted = await mount(api, { view: 'data' });
      fireEvent.click(screen.getByRole('button', { name: new RegExp(label) }));
      return mounted;
    };

    it('creates an item of the group’s type on Enter, shows it, and closes the row', async () => {
      const { api } = await open(fakeApi(), 'Add impression');
      const input = screen.getByLabelText('New impression text');
      fireEvent.change(input, { target: { value: 'Cholelithiasis.' } });
      await act(async () => {
        fireEvent.keyDown(input, { key: 'Enter' });
      });
      expect(api.createItem).toHaveBeenCalledWith('s1', 'r1', { itemType: 'Impression', itemText: 'Cholelithiasis.' });
      expect(within(listOf('Impression')).getByText('Cholelithiasis.')).toBeTruthy();
      expect(screen.queryByLabelText('New impression text')).toBeNull();
    });

    it.each([
      ['Add indication', 'ClinicalInfo'],
      ['Add technique', 'Technique'],
      ['Add comparison', 'Comparison'],
      ['Add finding', 'Finding'],
      ['Add recommendation', 'Recommendation'],
      ['Add patient summary', 'Summary'],
    ])('%s creates a %s', async (label, type) => {
      const { api } = await open(fakeApi(), label);
      const input = screen.getByLabelText(`${label.replace('Add', 'New')} text`);
      fireEvent.change(input, { target: { value: 'Some text.' } });
      await act(async () => {
        fireEvent.keyDown(input, { key: 'Enter' });
      });
      // A typed finding is saved with an organ; text that names no field of the template is Other.
      expect((api.createItem as jest.Mock).mock.calls[0][2]).toEqual({
        itemType: type,
        itemText: 'Some text.',
        ...(type === 'Finding' ? { organ: 'Other' } : {}),
      });
    });

    it('B2: Enter twice quickly creates one item', async () => {
      let release!: (item: any) => void;
      const api = fakeApi({ createItem: jest.fn(() => new Promise(resolve => (release = resolve))) });
      await open(api);
      const input = screen.getByLabelText('New finding text');
      fireEvent.change(input, { target: { value: 'Once only.' } });
      await act(async () => {
        fireEvent.keyDown(input, { key: 'Enter' });
        fireEvent.keyDown(input, { key: 'Enter' });
      });
      expect(api.createItem).toHaveBeenCalledTimes(1);
      await act(async () => {
        release({ itemID: 'N1', itemType: 'Finding', itemText: 'Once only.' });
      });
    });

    it('Shift+Enter does not submit, and an empty text is never submitted', async () => {
      const { api } = await open();
      const input = screen.getByLabelText('New finding text');
      fireEvent.change(input, { target: { value: 'line' } });
      fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
      fireEvent.change(input, { target: { value: '   ' } });
      await act(async () => {
        fireEvent.keyDown(input, { key: 'Enter' });
      });
      expect(api.createItem).not.toHaveBeenCalled();
    });

    it('B7: a failed create keeps what was typed and shows why', async () => {
      const api = fakeApi({ createItem: jest.fn().mockRejectedValue(new ReportApiError('x', 400, 'Bad', ['Item text is required.'])) });
      await open(api);
      const input = screen.getByLabelText('New finding text') as HTMLTextAreaElement;
      fireEvent.change(input, { target: { value: 'Do not lose me.' } });
      await act(async () => {
        fireEvent.keyDown(input, { key: 'Enter' });
      });
      expect((screen.getByLabelText('New finding text') as HTMLTextAreaElement).value).toBe('Do not lose me.');
      expect(screen.getByRole('alert').textContent).toContain('Item text is required.');
    });

    it('Escape closes the row without saving; leaving an empty row closes it', async () => {
      const { api } = await open();
      fireEvent.change(screen.getByLabelText('New finding text'), { target: { value: 'thrown away' } });
      fireEvent.keyDown(screen.getByLabelText('New finding text'), { key: 'Escape' });
      expect(screen.queryByLabelText('New finding text')).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: /Add finding/ }));
      await act(async () => {
        screen.getByLabelText('New finding text').blur();
      });
      expect(screen.queryByLabelText('New finding text')).toBeNull();
      expect(api.createItem).not.toHaveBeenCalled();
    });

    it('Enter saves and leaves no new line in the box; Shift+Enter is a new line and saves nothing', async () => {
      const { api } = await open();
      const input = screen.getByLabelText('New finding text') as HTMLTextAreaElement;
      fireEvent.change(input, { target: { value: 'Fracture in the right tibia.' } });
      const shift = fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
      expect(shift).toBe(true); // not prevented: the browser inserts the new line
      expect(api.createItem).not.toHaveBeenCalled();

      let enter = true;
      await act(async () => {
        enter = fireEvent.keyDown(input, { key: 'Enter' });
      });
      expect(enter).toBe(false); // prevented: no new line
      expect(api.createItem).toHaveBeenCalledWith('s1', 'r1', { itemType: 'Finding', itemText: 'Fracture in the right tibia.', organ: 'Other' });
      expect(within(listOf('Findings')).getByText('Fracture in the right tibia.')).toBeTruthy();
      expect(screen.queryByLabelText('New finding text')).toBeNull();
    });

    it('a typed finding gets the organ of the template field it names, as a dictated one does, and shows it', async () => {
      const { api } = await open();
      const input = screen.getByLabelText('New finding text');
      fireEvent.change(input, { target: { value: 'Ventricles are mildly enlarged.' } });
      await act(async () => {
        fireEvent.keyDown(input, { key: 'Enter' });
      });
      // the fixture's Findings fields carry data-organ="Brain" and data-organ="Ventricles"
      expect(api.createItem).toHaveBeenCalledWith('s1', 'r1', { itemType: 'Finding', itemText: 'Ventricles are mildly enlarged.', organ: 'Ventricles' });
      const row = within(listOf('Findings')).getByText('Ventricles are mildly enlarged.').closest('li') as HTMLElement;
      expect(within(row).getByText('Ventricles')).toBeTruthy();
    });

    it('a typed finding that fits no field is saved under Other, never with a blank organ', async () => {
      const { api } = await open();
      const input = screen.getByLabelText('New finding text');
      fireEvent.change(input, { target: { value: 'Small lipoma in the left thigh.' } });
      await act(async () => {
        fireEvent.keyDown(input, { key: 'Enter' });
      });
      expect(api.createItem).toHaveBeenCalledWith('s1', 'r1', { itemType: 'Finding', itemText: 'Small lipoma in the left thigh.', organ: 'Other' });
      const row = within(listOf('Findings')).getByText('Small lipoma in the left thigh.').closest('li') as HTMLElement;
      expect(within(row).getByText('Other')).toBeTruthy();
    });

    it('other item types are saved without an organ', async () => {
      const { api } = await open(fakeApi(), 'Add impression');
      const input = screen.getByLabelText('New impression text');
      fireEvent.change(input, { target: { value: 'Brain normal.' } });
      await act(async () => {
        fireEvent.keyDown(input, { key: 'Enter' });
      });
      expect((api.createItem as jest.Mock).mock.calls[0][2]).toEqual({ itemType: 'Impression', itemText: 'Brain normal.' });
    });

    it('Enter while an IME composition is open is left to the IME', async () => {
      const { api } = await open();
      const input = screen.getByLabelText('New finding text');
      fireEvent.change(input, { target: { value: 'typed' } });
      const kept = fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
      expect(kept).toBe(true);
      expect(api.createItem).not.toHaveBeenCalled();
    });

    it('the green check saves once; the red X discards and saves nothing', async () => {
      const { api } = await open();
      const row = () => screen.getByLabelText('New finding text').closest('.rr-add-row') as HTMLElement;
      expect(within(row()).getByRole('button', { name: 'Add finding' })).toBeTruthy();
      expect(within(row()).getByRole('button', { name: 'Cancel' })).toBeTruthy();

      fireEvent.change(screen.getByLabelText('New finding text'), { target: { value: 'Saved by the check.' } });
      const check = within(row()).getByRole('button', { name: 'Add finding' });
      await act(async () => {
        // a real click: mousedown (kept from taking the focus), then click
        expect(fireEvent.mouseDown(check)).toBe(false);
        fireEvent.click(check);
        fireEvent.click(check);
      });
      expect(api.createItem).toHaveBeenCalledTimes(1);
      expect(within(listOf('Findings')).getByText('Saved by the check.')).toBeTruthy();
      expect(screen.queryByLabelText('New finding text')).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: /Add finding/ }));
      fireEvent.change(screen.getByLabelText('New finding text'), { target: { value: 'Thrown away.' } });
      const cancel = within(row()).getByRole('button', { name: 'Cancel' });
      await act(async () => {
        expect(fireEvent.mouseDown(cancel)).toBe(false); // the box keeps the focus: no blur save first
        fireEvent.click(cancel);
      });
      expect(screen.queryByLabelText('New finding text')).toBeNull();
      expect(api.createItem).toHaveBeenCalledTimes(1);
      expect(screen.queryByText('Thrown away.')).toBeNull();
    });

    it('the check is disabled and the box read-only while the save runs', async () => {
      let release!: (item: any) => void;
      const api = fakeApi({ createItem: jest.fn(() => new Promise(resolve => (release = resolve))) });
      await open(api);
      const input = screen.getByLabelText('New finding text') as HTMLTextAreaElement;
      fireEvent.change(input, { target: { value: 'Slow.' } });
      await act(async () => {
        fireEvent.keyDown(input, { key: 'Enter' });
      });
      expect((screen.getByRole('button', { name: 'Add finding' }) as HTMLButtonElement).disabled).toBe(true);
      expect(input.readOnly).toBe(true);
      expect(input.closest('.rr-add-row')?.getAttribute('aria-busy')).toBe('true');
      await act(async () => {
        release({ itemID: 'N1', itemType: 'Finding', itemText: 'Slow.' });
      });
      expect(screen.queryByLabelText('New finding text')).toBeNull();
    });

    it('leaving the box with text saves it (a click elsewhere, Tab to the next field)', async () => {
      const { api } = await open();
      fireEvent.change(screen.getByLabelText('New finding text'), { target: { value: 'Saved on blur.' } });
      await act(async () => {
        screen.getByLabelText('New finding text').blur();
      });
      expect(api.createItem).toHaveBeenCalledWith('s1', 'r1', { itemType: 'Finding', itemText: 'Saved on blur.', organ: 'Other' });
      expect(within(listOf('Findings')).getByText('Saved on blur.')).toBeTruthy();
      expect(screen.queryByLabelText('New finding text')).toBeNull();

      // focus moving to the row's own buttons is not leaving it
      fireEvent.click(screen.getByRole('button', { name: /Add finding/ }));
      fireEvent.change(screen.getByLabelText('New finding text'), { target: { value: 'Still here.' } });
      await act(async () => {
        screen.getByRole('button', { name: 'Cancel' }).focus();
      });
      expect(api.createItem).toHaveBeenCalledTimes(1);
      expect(screen.getByLabelText('New finding text')).toBeTruthy();
    });

    it('a create by the assistant does not swallow Enter in the box', async () => {
      let release!: (item: any) => void;
      const api = fakeApi({
        createItem: jest
          .fn()
          .mockImplementationOnce(() => new Promise(resolve => (release = resolve)))
          .mockImplementation(async (_s: string, _r: string, input: any) => ({ itemID: 'N9', ...input })),
      });
      const { service } = await open(api);
      let assistant!: Promise<unknown>;
      act(() => {
        assistant = service.createItem({ itemType: 'Finding', itemText: 'Dictated.' }, { fromAssistant: true });
      });
      const input = screen.getByLabelText('New finding text');
      fireEvent.change(input, { target: { value: 'Typed meanwhile.' } });
      await act(async () => {
        fireEvent.keyDown(input, { key: 'Enter' });
      });
      expect(api.createItem).toHaveBeenLastCalledWith('s1', 'r1', { itemType: 'Finding', itemText: 'Typed meanwhile.', organ: 'Other' });
      await act(async () => {
        release({ itemID: 'A1', itemType: 'Finding', itemText: 'Dictated.' });
        await assistant;
      });
    });

    it('a failed save on blur keeps the text and says why', async () => {
      const api = fakeApi({ createItem: jest.fn().mockRejectedValue(new ReportApiError('x', 500, 'Boom', ['Could not save.'])) });
      await open(api);
      fireEvent.change(screen.getByLabelText('New finding text'), { target: { value: 'Do not lose me.' } });
      await act(async () => {
        screen.getByLabelText('New finding text').blur();
      });
      expect((screen.getByLabelText('New finding text') as HTMLTextAreaElement).value).toBe('Do not lose me.');
      expect(screen.getByRole('alert').textContent).toContain('Could not save.');
    });

    it.each([
      ['Add indication', 'ClinicalInfo'],
      ['Add impression', 'Impression'],
      ['Add recommendation', 'Recommendation'],
    ])('%s has the same check and X, and saves on blur', async (label, type) => {
      const { api } = await open(fakeApi(), label);
      const input = screen.getByLabelText(`${label.replace('Add', 'New')} text`);
      const row = input.closest('.rr-add-row') as HTMLElement;
      expect(within(row).getByRole('button', { name: label })).toBeTruthy();
      expect(within(row).getByRole('button', { name: 'Cancel' })).toBeTruthy();
      fireEvent.change(input, { target: { value: 'Blurred.' } });
      await act(async () => {
        input.blur();
      });
      expect((api.createItem as jest.Mock).mock.calls[0][2]).toEqual({ itemType: type, itemText: 'Blurred.' });
    });
  });

  describe('editing and deleting (B4 to B6)', () => {
    it('B4: edits the text and saves on Enter, keeping the item’s type', async () => {
      const { api } = await mount(fakeApi(), { view: 'data' });
      const row = rowsOf('Impression')[0];
      fireEvent.click(within(row).getByRole('button', { name: 'Edit item' }));
      const box = screen.getByLabelText('Edit item text');
      fireEvent.change(box, { target: { value: 'New 9 mm nodule.' } });
      await act(async () => {
        fireEvent.keyDown(box, { key: 'Enter' });
      });
      const body = (api.updateItem as jest.Mock).mock.calls[0][2];
      expect(body).toMatchObject({ itemID: 'I1', itemType: 'Impression', itemText: 'New 9 mm nodule.' });
      expect(within(listOf('Impression')).getByText('New 9 mm nodule.')).toBeTruthy();
      expect(screen.queryByLabelText('Edit item text')).toBeNull();
    });

    it('B4: Escape cancels the edit and saves nothing; an unchanged text saves nothing', async () => {
      const { api } = await mount(fakeApi(), { view: 'data' });
      const row = () => rowsOf('Findings')[0];
      fireEvent.click(within(row()).getByRole('button', { name: 'Edit item' }));
      fireEvent.change(screen.getByLabelText('Edit item text'), { target: { value: 'changed' } });
      fireEvent.keyDown(screen.getByLabelText('Edit item text'), { key: 'Escape' });
      expect(screen.queryByLabelText('Edit item text')).toBeNull();

      fireEvent.click(within(row()).getByRole('button', { name: 'Edit item' }));
      await act(async () => {
        fireEvent.keyDown(screen.getByLabelText('Edit item text'), { key: 'Enter' });
      });
      expect(api.updateItem).not.toHaveBeenCalled();
    });

    it('B7: a failed edit stays open and shows why', async () => {
      const api = fakeApi({ updateItem: jest.fn().mockRejectedValue(new ReportApiError('x', 500, 'Boom', ['Could not save.'])) });
      await mount(api, { view: 'data' });
      fireEvent.click(within(rowsOf('Findings')[0]).getByRole('button', { name: 'Edit item' }));
      fireEvent.change(screen.getByLabelText('Edit item text'), { target: { value: 'edited' } });
      await act(async () => {
        fireEvent.keyDown(screen.getByLabelText('Edit item text'), { key: 'Enter' });
      });
      expect(screen.getByLabelText('Edit item text')).toBeTruthy();
      expect(screen.getByRole('alert').textContent).toContain('Could not save.');
    });

    it('an edit is saved by leaving the box or by the check; the X cancels it', async () => {
      const { api } = await mount(fakeApi(), { view: 'data' });
      const edit = () => fireEvent.click(within(rowsOf('Findings')[0]).getByRole('button', { name: 'Edit item' }));

      edit();
      fireEvent.change(screen.getByLabelText('Edit item text'), { target: { value: 'Saved on blur.' } });
      await act(async () => {
        screen.getByLabelText('Edit item text').blur();
      });
      expect((api.updateItem as jest.Mock).mock.calls[0][2]).toMatchObject({ itemText: 'Saved on blur.' });
      expect(screen.queryByLabelText('Edit item text')).toBeNull();

      edit();
      fireEvent.change(screen.getByLabelText('Edit item text'), { target: { value: 'Saved by the check.' } });
      const save = screen.getByRole('button', { name: 'Save' });
      await act(async () => {
        expect(fireEvent.mouseDown(save)).toBe(false);
        fireEvent.click(save);
      });
      expect(api.updateItem).toHaveBeenCalledTimes(2);
      expect((api.updateItem as jest.Mock).mock.calls[1][2]).toMatchObject({ itemText: 'Saved by the check.' });

      edit();
      fireEvent.change(screen.getByLabelText('Edit item text'), { target: { value: 'Thrown away.' } });
      const cancel = screen.getByRole('button', { name: 'Cancel' });
      await act(async () => {
        fireEvent.mouseDown(cancel);
        fireEvent.click(cancel);
      });
      expect(screen.queryByLabelText('Edit item text')).toBeNull();
      expect(api.updateItem).toHaveBeenCalledTimes(2);
      expect(within(rowsOf('Findings')[0]).getByText('Saved by the check.')).toBeTruthy();
    });

    it('an edit emptied and left is not saved: the item keeps its text', async () => {
      const { api } = await mount(fakeApi(), { view: 'data' });
      const before = within(rowsOf('Findings')[0]).getByText(/./, { selector: '.rr-item-body' }).textContent;
      fireEvent.click(within(rowsOf('Findings')[0]).getByRole('button', { name: 'Edit item' }));
      fireEvent.change(screen.getByLabelText('Edit item text'), { target: { value: '   ' } });
      await act(async () => {
        screen.getByLabelText('Edit item text').blur();
      });
      expect(api.updateItem).not.toHaveBeenCalled();
      expect(within(rowsOf('Findings')[0]).getByText(before as string)).toBeTruthy();
    });

    it('B5: deletes an item', async () => {
      const { api } = await mount(fakeApi(), { view: 'data' });
      await act(async () => {
        fireEvent.click(within(rowsOf('Findings')[1]).getByRole('button', { name: 'Delete item' }));
      });
      await confirmDelete();
      expect(api.deleteItem).toHaveBeenCalledWith('s1', 'r1', 'F2');
      expect(rowsOf('Findings')).toHaveLength(1);
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('B6: a failed delete keeps the item and tells the user', async () => {
      const api = fakeApi({ deleteItem: jest.fn().mockRejectedValue(new ReportApiError('x', 500, 'Boom', ['The server could not delete it.'])) });
      await mount(api, { view: 'data' });
      await act(async () => {
        fireEvent.click(within(rowsOf('Findings')[0]).getByRole('button', { name: 'Delete item' }));
      });
      await confirmDelete();
      expect(rowsOf('Findings')).toHaveLength(2);
      expect(screen.getByRole('alert').textContent).toContain('The server could not delete it.');
      expect(screen.queryByRole('dialog')).toBeNull(); // the question is closed; the error is in the banner
    });

    it('the error banner can be dismissed', async () => {
      const api = fakeApi({ deleteItem: jest.fn().mockRejectedValue(new Error('nope')) });
      await mount(api, { view: 'data' });
      await act(async () => {
        fireEvent.click(within(rowsOf('Findings')[0]).getByRole('button', { name: 'Delete item' }));
      });
      await confirmDelete();
      fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Dismiss' }));
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('an item the assistant changed shows its new text, and an edit never saves the old text over it', async () => {
      const { service, api } = await mount(fakeApi(), { view: 'data' });
      await act(async () => {
        await service.updateItem('F1', { itemText: 'Small right frontal cavity.' });
      });
      expect(within(rowsOf('Findings')[0]).getByText('Small right frontal cavity.')).toBeTruthy();
      (api.updateItem as jest.Mock).mockClear();
      fireEvent.click(within(rowsOf('Findings')[0]).getByRole('button', { name: 'Edit item' }));
      expect((screen.getByLabelText('Edit item text') as HTMLTextAreaElement).value).toBe('Small right frontal cavity.');
      await act(async () => {
        fireEvent.keyDown(screen.getByLabelText('Edit item text'), { key: 'Enter' });
      });
      expect(api.updateItem).not.toHaveBeenCalled();
    });
  });

  describe('what Generate used and what changed since', () => {
    it('B10: marks the items the last Generate used', async () => {
      const api = fakeApi({ render: jest.fn(async () => [{ xpath: "//*[@id='brain']", value: '<p>x</p>', itemIds: ['F1'], contentType: null }]) });
      const { service } = await mount(api, { view: 'data' });
      await act(async () => {
        await service.updateReport();
      });
      const rows = rowsOf('Findings');
      expect(rows[0].classList.contains('rr-item--cited')).toBe(true);
      expect(within(rows[0]).getByText('Used in the last report update')).toBeTruthy();
      expect(rows[1].classList.contains('rr-item--cited')).toBe(false);
    });

    it('marks an item that changed since Generate, and clears the mark after the next Generate', async () => {
      const { service } = await mount(fakeApi(), { view: 'data' });
      await act(async () => {
        await service.updateReport();
      });
      expect(rowsOf('Findings')[0].classList.contains('rr-item--hot')).toBe(false);
      await act(async () => {
        await service.updateItem('F1', { itemText: 'Changed.' });
      });
      expect(rowsOf('Findings')[0].classList.contains('rr-item--hot')).toBe(true);
      expect(within(rowsOf('Findings')[0]).getByText('Changed since the last report update')).toBeTruthy();
      expect(rowsOf('Findings')[1].classList.contains('rr-item--hot')).toBe(false);
      await act(async () => {
        await service.updateReport();
      });
      expect(rowsOf('Findings')[0].classList.contains('rr-item--hot')).toBe(false);
    });
  });

  describe('instructions', () => {
    const withInstruction = fakeApi({
      getReport: savedReport([{ itemID: 'X1', itemType: 'Instruction', itemText: 'Bold the organ names.' }]),
    });

    it('shows them as chips with a remove button', async () => {
      const { api } = await mount(withInstruction, { view: 'data' });
      const chips = within(listOf('Report instructions')).getAllByRole('listitem');
      expect(chips).toHaveLength(1);
      expect(chips[0].textContent).toContain('Bold the organ names.');
      await act(async () => {
        fireEvent.click(within(chips[0]).getByRole('button', { name: 'Remove instruction' }));
      });
      await confirmDelete();
      expect(api.deleteItem).toHaveBeenCalledWith('s1', 'r1', 'X1');
    });

    it('adds one from the form', async () => {
      const { api } = await mount(fakeApi(), { view: 'data' });
      fireEvent.change(screen.getByLabelText('New instruction text'), { target: { value: 'Do not add a diagnosis.' } });
      await act(async () => {
        fireEvent.click(within(group('Report instructions')).getByRole('button', { name: 'Add' }));
      });
      expect(api.createItem).toHaveBeenCalledWith('s1', 'r1', { itemType: 'ReportInstruction', itemText: 'Do not add a diagnosis.' });
      expect((screen.getByLabelText('New instruction text') as HTMLInputElement).value).toBe('');
    });

    it('does not add an empty one', async () => {
      const { api } = await mount(fakeApi(), { view: 'data' });
      await act(async () => {
        fireEvent.click(within(group('Report instructions')).getByRole('button', { name: 'Add' }));
      });
      expect(api.createItem).not.toHaveBeenCalled();
    });

    it('a failure keeps the typed text and says why', async () => {
      const api = fakeApi({ createItem: jest.fn().mockRejectedValue(new ReportApiError('x', 500, 'Boom', ['It broke.'])) });
      await mount(api, { view: 'data' });
      fireEvent.change(screen.getByLabelText('New instruction text'), { target: { value: 'Keep me.' } });
      await act(async () => {
        fireEvent.click(within(group('Report instructions')).getByRole('button', { name: 'Add' }));
      });
      expect((screen.getByLabelText('New instruction text') as HTMLInputElement).value).toBe('Keep me.');
      expect(screen.getByRole('alert').textContent).toContain('It broke.');
    });
  });

  describe('measurements', () => {
    const measured = () =>
      fakeApi({
        getReport: savedReport([
          { itemID: 'M1', itemType: 'Measurement', itemText: JSON.stringify({ name: 'Liver span', value: '16.2', unit: 'cm' }) },
        ]),
      });

    it('shows name, value and unit in boxes', async () => {
      await mount(measured(), { view: 'data' });
      const row = within(listOf('Measurements')).getAllByRole('listitem')[0];
      expect((within(row).getByLabelText('What was measured') as HTMLInputElement).value).toBe('Liver span');
      expect((within(row).getByLabelText('Value') as HTMLInputElement).value).toBe('16.2');
      expect((within(row).getByLabelText('Unit') as HTMLInputElement).value).toBe('cm');
    });

    it('saves a change when the box loses focus, as JSON, and not when nothing changed', async () => {
      const { api } = await mount(measured(), { view: 'data' });
      const row = within(listOf('Measurements')).getAllByRole('listitem')[0];
      const value = within(row).getByLabelText('Value');
      await act(async () => {
        fireEvent.blur(value);
      });
      expect(api.updateItem).not.toHaveBeenCalled();

      fireEvent.change(value, { target: { value: '17.0' } });
      await act(async () => {
        fireEvent.blur(value);
      });
      const body = (api.updateItem as jest.Mock).mock.calls[0][2];
      expect(body.itemID).toBe('M1');
      expect(JSON.parse(body.itemText)).toEqual({ name: 'Liver span', value: '17.0', unit: 'cm' });
    });

    const fromViewer = () =>
      fakeApi({
        getReport: savedReport([
          {
            itemID: 'M2',
            itemType: 'Measurement',
            itemText: JSON.stringify({
              name: 'RLL nodule',
              value: '23.4',
              unit: 'mm',
              location: 'series 3, image 112',
              sourceUid: 'viewer-uid-1',
              type: 'Length',
              modality: 'CT',
              seriesDescription: 'Axial Lung',
              bodyPart: 'CHEST',
              series: '3',
              instance: '112',
            }),
          },
        ]),
      });

    it('shows a read-only context line under a row from the viewer, and none under a typed row', async () => {
      await mount(fromViewer(), { view: 'data' });
      const row = within(listOf('Measurements')).getAllByRole('listitem')[0];
      const line = within(row).getByTestId('measurement-context');
      expect(line.textContent).toBe('CT · Series 3 "Axial Lung" · Image 112 · Chest');
      expect(line.textContent).not.toContain('viewer-uid-1');
      expect(line.tagName).toBe('P'); // text, not a box
    });

    it('editing a row from the viewer keeps its sourceUid and location, and does not unlink it', async () => {
      const { api } = await mount(fromViewer(), { view: 'data' });
      const row = within(listOf('Measurements')).getAllByRole('listitem')[0];
      const value = within(row).getByLabelText('Value');
      fireEvent.change(value, { target: { value: '22' } });
      await act(async () => {
        fireEvent.blur(value);
      });
      const body = (api.updateItem as jest.Mock).mock.calls[0][2];
      const stored = JSON.parse(body.itemText);
      expect(stored).toMatchObject({
        value: '22',
        sourceUid: 'viewer-uid-1',
        modality: 'CT',
        location: 'series 3, image 112',
      });
      expect(stored.unlinked).toBeUndefined();
      expect(stored.location).not.toContain('viewer-uid-1');
    });

    it('a typed row has no context line', async () => {
      await mount(measured(), { view: 'data' });
      const row = within(listOf('Measurements')).getAllByRole('listitem')[0];
      expect(within(row).queryByTestId('measurement-context')).toBeNull();
    });

    it('does not save a measurement that has neither a name nor a value', async () => {
      const { api } = await mount(measured(), { view: 'data' });
      const row = within(listOf('Measurements')).getAllByRole('listitem')[0];
      fireEvent.change(within(row).getByLabelText('What was measured'), { target: { value: '' } });
      fireEvent.change(within(row).getByLabelText('Value'), { target: { value: '' } });
      await act(async () => {
        fireEvent.blur(within(row).getByLabelText('Value'));
      });
      expect(api.updateItem).not.toHaveBeenCalled();
      expect((within(row).getByLabelText('Value') as HTMLInputElement).value).toBe('16.2');
    });

    it('adds one from the form, and removes one', async () => {
      const { api } = await mount(measured(), { view: 'data' });
      fireEvent.change(screen.getByLabelText('New measurement name'), { target: { value: 'Spleen' } });
      fireEvent.change(screen.getByLabelText('New measurement value'), { target: { value: '11' } });
      fireEvent.change(screen.getByLabelText('New measurement unit'), { target: { value: 'cm' } });
      await act(async () => {
        fireEvent.click(within(group('Measurements')).getByRole('button', { name: 'Add' }));
      });
      const created = (api.createItem as jest.Mock).mock.calls[0][2];
      expect(created.itemType).toBe('Measurement');
      expect(JSON.parse(created.itemText)).toEqual({ name: 'Spleen', value: '11', unit: 'cm' });

      await act(async () => {
        fireEvent.click(within(within(listOf('Measurements')).getAllByRole('listitem')[0]).getByRole('button', { name: 'Remove measurement' }));
      });
      await confirmDelete();
      expect(api.deleteItem).toHaveBeenCalledWith('s1', 'r1', 'M1');
    });

    it('does not add an empty measurement', async () => {
      const { api } = await mount(fakeApi(), { view: 'data' });
      await act(async () => {
        fireEvent.click(within(group('Measurements')).getByRole('button', { name: 'Add' }));
      });
      expect(api.createItem).not.toHaveBeenCalled();
    });
  });

  describe('prior reports', () => {
    const txtFile = (text: string, name = 'prior.txt') => {
      const file = new File([text], name, { type: 'text/plain' });
      Object.defineProperty(file, 'text', { value: async () => text });
      return file;
    };

    it('shows a neutral label, never the text, and removes one', async () => {
      const api = fakeApi({
        getReport: savedReport([{ itemID: 'P1', itemType: 'PriorReport', itemText: 'DOE^JANE CT chest 2025. Stable.' }]),
      });
      await mount(api, { view: 'data' });
      const row = within(listOf('Prior reports')).getAllByRole('listitem')[0];
      expect(within(row).getByText('Prior report 1')).toBeTruthy();
      expect(row.textContent).toContain('31 characters');
      expect(row.textContent).not.toMatch(/DOE|JANE|CT chest/);
      await act(async () => {
        fireEvent.click(within(row).getByRole('button', { name: 'Remove prior report' }));
      });
      await confirmDelete();
      expect(api.deleteItem).toHaveBeenCalledWith('s1', 'r1', 'P1');
    });

    it('stores the text of a text file', async () => {
      const { api } = await mount(fakeApi(), { view: 'data' });
      await act(async () => {
        fireEvent.change(screen.getByTestId('prior-report-file'), { target: { files: [txtFile('MR brain 2024.\nNo acute finding.')] } });
      });
      await waitFor(() => expect(api.createItem).toHaveBeenCalled());
      expect((api.createItem as jest.Mock).mock.calls[0][2]).toEqual({
        itemType: 'PriorReport',
        itemText: 'MR brain 2024.\nNo acute finding.',
      });
      expect(await screen.findByText('Prior report 1')).toBeTruthy();
    });

    it('has the server read a PDF', async () => {
      const api = fakeApi({ extractText: jest.fn(async () => ({ text: 'From the PDF.', truncated: false })) });
      await mount(api, { view: 'data' });
      const pdf = new File(['%PDF-1.4'], 'prior.pdf', { type: 'application/pdf' });
      await act(async () => {
        fireEvent.change(screen.getByTestId('prior-report-file'), { target: { files: [pdf] } });
      });
      await waitFor(() => expect(api.createItem).toHaveBeenCalled());
      expect(api.extractText).toHaveBeenCalledTimes(1);
      expect((api.createItem as jest.Mock).mock.calls[0][2].itemText).toBe('From the PDF.');
    });

    it('says when only the first part of a PDF was read', async () => {
      const api = fakeApi({ extractText: jest.fn(async () => ({ text: 'first pages', truncated: true })) });
      await mount(api, { view: 'data' });
      await act(async () => {
        fireEvent.change(screen.getByTestId('prior-report-file'), { target: { files: [new File(['%PDF'], 'p.pdf', { type: 'application/pdf' })] } });
      });
      expect((await screen.findByText('Only the first part of that PDF was read.')).getAttribute('role')).toBe('status');
    });

    it('shows a sentence the radiologist can act on, with no file name in it', async () => {
      const api = fakeApi({
        extractText: jest.fn().mockRejectedValue(Object.assign(new Error('This PDF is a scanned image. Paste the text or upload a text PDF.'), { name: 'PriorReportError' })),
      });
      await mount(api, { view: 'data' });
      await act(async () => {
        fireEvent.change(screen.getByTestId('prior-report-file'), { target: { files: [new File(['%PDF'], 'DOE_JANE.pdf', { type: 'application/pdf' })] } });
      });
      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toContain('scanned image');
      expect(alert.textContent).not.toContain('DOE_JANE');
      expect(api.createItem).not.toHaveBeenCalled();
    });

    it('refuses a type it cannot read', async () => {
      const { api } = await mount(fakeApi(), { view: 'data' });
      await act(async () => {
        fireEvent.change(screen.getByTestId('prior-report-file'), { target: { files: [new File(['x'], 'prior.docx', { type: '' })] } });
      });
      expect((await screen.findByRole('alert')).textContent).toMatch(/Only PDF, HTML \(\.html, \.htm\), \.txt, and DICOM SR \(\.dcm\) priors/);
      expect(api.createItem).not.toHaveBeenCalled();
    });
  });

  describe('images (B12)', () => {
    const imageFile = (name = 'scan.png', type = 'image/png', size = 4) => {
      const file = new File(['abcd'], name, { type });
      Object.defineProperty(file, 'size', { value: size });
      return file;
    };
    const tiles = () => within(screen.getByRole('list', { name: 'Images' })).getAllByRole('listitem');
    // The Report data tile, not the same picture in the letter's Key images block.
    const tileImage = async (alt: string) => (await screen.findAllByAltText(alt)).find(image => !image.closest('.rr-doc'))!;

    it('shows the existing images', async () => {
      await mount(fakeApi(), { view: 'data' });
      expect(await tileImage('Key image IMG1')).toBeTruthy();
    });

    it('an image the server stores is fetched with the token, then shown', async () => {
      const stored = '/api/StructuredReport/Image?session=s1&structuredReportId=r1&itemId=PIC1';
      const api = fakeApi({
        getReport: savedReport([{ itemID: 'PIC1', itemType: 'Image', itemText: stored }]),
        fetchImage: jest.fn(async () => new Blob(['PNG'], { type: 'image/png' })),
      });
      // jsdom has no object URLs
      (URL as any).createObjectURL = jest.fn(() => 'blob:fetched');
      (URL as any).revokeObjectURL = jest.fn();
      try {
        await mount(api, { view: 'data' });
        const picture = await tileImage('Key image PIC1');
        expect(picture.getAttribute('src')).toBe('blob:fetched');
        expect(api.fetchImage).toHaveBeenCalledWith('s1', 'r1', 'PIC1');
      } finally {
        delete (URL as any).createObjectURL;
        delete (URL as any).revokeObjectURL;
      }
    });

    it('can be dragged: the drag carries the id of the image', async () => {
      await mount(fakeApi(), { view: 'data' });
      await tileImage('Key image IMG1');
      const data: Record<string, string> = {};
      fireEvent.dragStart(tiles()[0], { dataTransfer: { setData: (type: string, value: string) => (data[type] = value), effectAllowed: '' } });
      expect(data['text/report-item']).toBe('IMG1');
    });

    it('can be placed on the letter without dragging', async () => {
      const { service } = await mount(fakeApi(), { view: 'data' });
      await tileImage('Key image IMG1');
      const place = jest.spyOn(service, 'insertImageIntoLetter');
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Place image on the report' }));
      });
      expect(place).toHaveBeenCalledWith('IMG1');
      const placed = document.querySelector('.rr-doc img[data-report-item="IMG1"]');
      expect(placed).not.toBeNull();
      expect(placed!.getAttribute('src')).toBe('data:image/png;base64,AAAA');
    });

    it('removes an image, from the list and from the letter', async () => {
      const { api, service } = await mount(fakeApi(), { view: 'data' });
      await tileImage('Key image IMG1');
      await act(async () => {
        await service.insertImageIntoLetter('IMG1');
      });
      expect(document.querySelector('.rr-doc img[data-report-item="IMG1"]')).not.toBeNull();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Remove image' }));
      });
      await confirmDelete();
      expect(api.deleteItem).toHaveBeenCalledWith('s1', 'r1', 'IMG1');
      expect(screen.queryAllByAltText('Key image IMG1')).toHaveLength(0);
      expect(document.querySelector('.rr-doc img[data-report-item="IMG1"]')).toBeNull();
    });

    it('uploads an image in one step: choosing the file adds it, with no Add button', async () => {
      const { api } = await mount(fakeApi(), { view: 'data' });
      expect(
        within(group('Key images')).getByText(
          'Choosing an image adds it here at once. Drag it into any field on the report to place it there and print with the report.'
        )
      ).toBeTruthy();
      expect(within(group('Key images')).queryByText('Drag onto the letter')).toBeNull();
      expect(within(group('Key images')).queryByText(/Stored with the study/)).toBeNull();
      await act(async () => {
        fireEvent.change(screen.getByTestId('key-image-file'), { target: { files: [imageFile()] } });
      });
      await waitFor(() => expect(api.createItem).toHaveBeenCalledTimes(1));
      const call = (api.createItem as jest.Mock).mock.calls[0];
      expect(call[2].itemType).toBe('Image');
      expect(call[2].itemText).toMatch(/^data:image\/png;base64,/);
      expect(within(group('Key images')).queryByRole('button', { name: 'Add' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
      expect(screen.queryByAltText('Preview of scan.png')).toBeNull();
    });

    it('refuses a file that is not an image, and one over 10 MB, with a message', async () => {
      const { api } = await mount(fakeApi(), { view: 'data' });
      const input = screen.getByTestId('key-image-file');
      await act(async () => {
        fireEvent.change(input, { target: { files: [imageFile('notes.txt', 'text/plain')] } });
      });
      expect(screen.getByRole('alert').textContent).toMatch(/Choose an image file/);

      await act(async () => {
        fireEvent.change(input, { target: { files: [imageFile('huge.png', 'image/png', 11 * 1024 * 1024)] } });
      });
      expect(screen.getByRole('alert').textContent).toMatch(/larger than 10 MB/);
      expect(api.createItem).not.toHaveBeenCalled();
    });

    it('a failed upload shows why and lets you choose the file again', async () => {
      const api = fakeApi({ createItem: jest.fn().mockRejectedValue(new ReportApiError('x', 413, 'Too large', ['The server refused the image.'])) });
      await mount(api, { view: 'data' });
      await act(async () => {
        fireEvent.change(screen.getByTestId('key-image-file'), { target: { files: [imageFile()] } });
      });
      await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('The server refused the image.'));
      expect(
        (within(group('Key images')).getByRole('button', { name: 'Add image', exact: true }) as HTMLButtonElement).disabled
      ).toBe(false);
    });

    it('offers Add current image, with a short Assistant hint, and is disabled when no image is in view', async () => {
      await mount(fakeApi(), { view: 'data' });
      const images = group('Key images');
      expect(within(images).getByText('Try telling the Assistant to add the image for you.')).toBeTruthy();
      const button = within(images).getByRole('button', { name: 'Add current image' }) as HTMLButtonElement;
      expect(button.disabled).toBe(false);
      expect(button.getAttribute('aria-disabled')).toBe('true');
      const reason = within(images).getByText('No image is in view.');
      expect(button.getAttribute('aria-describedby')?.split(/\s+/)).toContain(reason.id);
    });

    it('adds the currently viewed image through the same add path the Assistant uses', async () => {
      const add = jest.fn(async () => ADD_IMAGE_ANSWERS.added);
      await mount(fakeApi(), {
        view: 'data',
        currentImage: { add, availability: () => 'image', subscribe: () => () => undefined },
      });
      const button = within(group('Key images')).getByRole('button', { name: 'Add current image' }) as HTMLButtonElement;
      expect(button.disabled).toBe(false);
      expect(button.getAttribute('aria-disabled')).toBeNull();
      await act(async () => {
        fireEvent.click(button);
      });
      expect(add).toHaveBeenCalledTimes(1);
    });

    it('is disabled while a cine is playing, with a reason that says to pause first', async () => {
      await mount(fakeApi(), {
        view: 'data',
        currentImage: { add: jest.fn(), availability: () => 'playing', subscribe: () => () => undefined },
      });
      const images = group('Key images');
      const button = within(images).getByRole('button', { name: 'Add current image' }) as HTMLButtonElement;
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(within(images).getByText('Pause the cine or video first.')).toBeTruthy();
    });

    it('re-enables the button when the cine stops, and when a viewport finishes loading', async () => {
      const listeners: Array<() => void> = [];
      let availability: 'image' | 'playing' | 'none' = 'playing';
      const source = {
        add: jest.fn(),
        availability: () => availability,
        subscribe: (onChange: () => void) => {
          listeners.push(onChange);
          return () => {
            const index = listeners.indexOf(onChange);
            if (index >= 0) {
              listeners.splice(index, 1);
            }
          };
        },
      };
      await mount(fakeApi(), { view: 'data', currentImage: source });
      const images = group('Key images');
      const button = () => within(images).getByRole('button', { name: 'Add current image' }) as HTMLButtonElement;
      expect(button().getAttribute('aria-disabled')).toBe('true');
      expect(within(images).getByText('Pause the cine or video first.')).toBeTruthy();

      availability = 'image';
      await act(async () => {
        listeners.forEach(listener => listener());
      });
      expect(button().getAttribute('aria-disabled')).toBeNull();
      expect(within(images).queryByText('Pause the cine or video first.')).toBeNull();

      availability = 'none';
      await act(async () => {
        listeners.forEach(listener => listener());
      });
      expect(button().getAttribute('aria-disabled')).toBe('true');
      expect(within(images).getByText('No image is in view.')).toBeTruthy();

      availability = 'image';
      await act(async () => {
        listeners.forEach(listener => listener());
      });
      expect(button().getAttribute('aria-disabled')).toBeNull();
      expect(within(images).queryByText('No image is in view.')).toBeNull();
    });

    it('ignores a second click while an add is in flight', async () => {
      let resolveAdd: ((value: string) => void) | undefined;
      const add = jest.fn(() => new Promise<string>(resolve => { resolveAdd = resolve; }));
      await mount(fakeApi(), {
        view: 'data',
        currentImage: { add, availability: () => 'image', subscribe: () => () => undefined },
      });
      const button = within(group('Key images')).getByRole('button', { name: 'Add current image' });
      await act(async () => {
        fireEvent.click(button);
        fireEvent.click(button);
      });
      expect(add).toHaveBeenCalledTimes(1);
      await act(async () => {
        resolveAdd!(ADD_IMAGE_ANSWERS.added);
      });
    });

    it('does not add the current image while a chosen file is still being added', async () => {
      let resolveCreate: ((value: any) => void) | undefined;
      const api = fakeApi({
        createItem: jest.fn(() => new Promise(resolve => { resolveCreate = resolve; })),
      });
      const add = jest.fn(async () => ADD_IMAGE_ANSWERS.added);
      await mount(api, {
        view: 'data',
        currentImage: { add, availability: () => 'image', subscribe: () => () => undefined },
      });
      await act(async () => {
        fireEvent.change(screen.getByTestId('key-image-file'), { target: { files: [imageFile()] } });
      });
      const images = group('Key images');
      const button = await waitFor(() => {
        expect(within(images).getByText('An image is being added.')).toBeTruthy();
        return within(images).getByRole('button', { name: 'Add current image' }) as HTMLButtonElement;
      });
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(button.getAttribute('aria-describedby')?.split(/\s+/)).toContain(
        within(images).getByText('An image is being added.').id
      );
      await act(async () => {
        fireEvent.click(button);
      });
      expect(add).not.toHaveBeenCalled();
      await act(async () => {
        resolveCreate!({ itemID: 'N1', itemType: 'Image', itemText: 'data:image/png;base64,AAAA' });
      });
    });

    it('shows the add-image answer when the current image cannot be added', async () => {
      const add = jest.fn(async () => ADD_IMAGE_ANSWERS.none);
      await mount(fakeApi(), {
        view: 'data',
        currentImage: { add, availability: () => 'image', subscribe: () => () => undefined },
      });
      await act(async () => {
        fireEvent.click(within(group('Key images')).getByRole('button', { name: 'Add current image' }));
      });
      expect(add).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('alert').textContent).toContain(ADD_IMAGE_ANSWERS.none);
    });
  });

  describe('a signed report', () => {
    const signed = () =>
      fakeApi({
        getReport: savedReport(fixtureItems.map(item => ({ ...item })), {
          templateId: 'user/brain',
          letterHtml: '<div><section data-section-name="Findings"><h4>Findings</h4><p>Signed text.</p></section><p>Electronically signed by Dr A on 2026-10-14 10:00 UTC.</p></div>',
          letterStatus: 'Signed',
          letterUpdatedAt: '2026-10-14T10:00:00Z',
        }),
      });

    it('cannot be changed from the data view: every control is disabled', async () => {
      await mount(signed(), { view: 'data' });
      const scope = within(document.querySelector('.rr-data') as HTMLElement);
      for (const name of [
        'Edit item',
        'Delete item',
        'Add finding',
        'Add impression',
        'Add',
        'Add image',
        'Add current image',
        'Remove image',
        'Place image on the report',
      ]) {
        const buttons = scope.queryAllByRole('button', {
          name: name === 'Add' ? /^Add$/ : new RegExp(`^(＋ )?${name}$`),
        });
        buttons.forEach(button => {
          if (name === 'Add current image') {
            expect((button as HTMLButtonElement).disabled).toBe(false);
            expect(button.getAttribute('aria-disabled')).toBe('true');
          } else {
            expect((button as HTMLButtonElement).disabled).toBe(true);
          }
        });
      }
      const signedReason = scope.getByText('This report is signed, so no image can be added.');
      const current = scope.getByRole('button', { name: 'Add current image' });
      expect(current.getAttribute('aria-describedby')?.split(/\s+/)).toContain(signedReason.id);
      expect((scope.getByLabelText('New instruction text') as HTMLInputElement).disabled).toBe(true);
      expect((scope.getByLabelText('New measurement name') as HTMLInputElement).disabled).toBe(true);
      expect((scope.getByRole('button', { name: /Choose a prior report/ }) as HTMLButtonElement).disabled).toBe(true);
    });

    it('does not add the current image on a signed report, even when one is in view', async () => {
      const add = jest.fn(async () => ADD_IMAGE_ANSWERS.added);
      await mount(signed(), {
        view: 'data',
        currentImage: { add, availability: () => 'image', subscribe: () => () => undefined },
      });
      const images = group('Key images');
      const button = within(images).getByRole('button', { name: 'Add current image' }) as HTMLButtonElement;
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(within(images).getByText('This report is signed, so no image can be added.')).toBeTruthy();
      await act(async () => {
        fireEvent.click(button);
      });
      expect(add).not.toHaveBeenCalled();
    });
  });
});

describe('per-section Copy on the report', () => {
  const generated = () =>
    fakeApi({
      render: jest.fn(async () => [
        { xpath: "//*[@id='impression']", value: '<p>No acute finding.</p>', itemIds: ['I1'], contentType: null },
      ]),
    });

  it('any state: before Generate, the template sections with text get a section Copy; empty ones do not', async () => {
    await mount();
    const labels = screen.queryAllByTestId(/^copy-section-/).map(b => b.getAttribute('aria-label'));
    // The template's History section has its "Reader" label; the empty generative sections have no text yet.
    expect(labels).toEqual(['Copy History', 'Copy Findings', 'Copy Technique']);
  });

  it('puts a Copy button beside each section title, over the paper and never in the report', async () => {
    const { service } = await mount(generated());
    await act(async () => {
      await service.updateReport();
    });
    const buttons = await screen.findAllByTestId(/^copy-section-/);
    expect(buttons.map(b => b.getAttribute('aria-label'))).toEqual(
      expect.arrayContaining(['Copy Findings', 'Copy Impression'])
    );
    for (const button of buttons) {
      expect(report().contains(button)).toBe(false);
      expect(button.querySelector('svg')).not.toBeNull();
    }
    expect(report().querySelector('.rr-section-copy, [data-testid^="copy-section-"]')).toBeNull();
  });

  it('copies that section and says so; a failed copy says what to do', async () => {
    const { service } = await mount(generated());
    await act(async () => {
      await service.updateReport();
    });
    const copy = jest.spyOn(service, 'copyReport').mockResolvedValueOnce('rich').mockRejectedValueOnce(new Error('denied'));
    await act(async () => {
      fireEvent.click(await screen.findByTestId('copy-section-Impression'));
    });
    expect(copy).toHaveBeenCalledWith('Impression');
    expect(screen.getByTestId('section-copy-status').textContent).toBe('Impression copied.');
    expect(screen.getByTestId('copy-section-Impression').getAttribute('data-copied')).toBe('true');
    await act(async () => {
      fireEvent.click(screen.getByTestId('copy-section-Findings'));
    });
    expect(screen.getByRole('alert').textContent).toMatch(/Could not copy\. Select the text and copy it instead\./);
  });

  it('gives a section of pictures only (Key images) no Copy: Copy leaves pictures out', async () => {
    const { service } = await mount(generated());
    await act(async () => {
      await service.updateReport();
      await service.insertImageIntoLetter('IMG1', null);
    });
    await waitFor(() => expect(report().querySelector('section[data-key-images="auto"]')).not.toBeNull());
    await waitFor(() => expect(screen.queryByTestId('copy-section-KeyImages')).toBeNull());
    expect(screen.getByTestId('copy-section-Impression')).toBeTruthy();
  });
});

describe('formatting toolbar visibility', () => {
  const setToolbar = (value?: boolean) => {
    (window as any).config = value === undefined ? {} : { hartren: { reporting: { showFormattingToolbar: value } } };
  };

  it('is shown when the host sets nothing', async () => {
    setToolbar(undefined);
    await mount();
    fireEvent.click(report().querySelector('#brain') as HTMLElement);
    const toolbar = screen.getByRole('toolbar', { name: 'Formatting' });
    for (const name of ['Bold', 'Italic', 'Underline', 'Bulleted list', 'Numbered list', 'Outdent', 'Indent']) {
      expect((within(toolbar).getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(false);
    }
  });

  it('is hidden when the host sets showFormattingToolbar: false', async () => {
    setToolbar(false);
    await mount();
    fireEvent.click(report().querySelector('#brain') as HTMLElement);
    expect(screen.queryByRole('toolbar', { name: 'Formatting' })).toBeNull();
    expect(report().getAttribute('contenteditable')).toBe('true');
  });

  it('pinned: is shown but disabled on a signed report', async () => {
    (window as any).config = { hartren: { reporting: { presentation: { formattingToolbar: 'pinned' } } } };
    await mount(
      fakeApi({
        getReport: jest.fn(async () => ({
          reportID: 'r1',
          items: fixtureItems.map(item => ({ ...item })),
          templateId: 'user/brain',
          letterHtml: '<div><section data-section-name="Findings"><h4>Findings</h4><p>Signed text.</p></section></div>',
          letterStatus: 'Signed',
          letterUpdatedAt: '2026-10-14T10:00:00Z',
        })),
      })
    );
    const toolbar = screen.getByRole('toolbar', { name: 'Formatting' });
    for (const name of ['Bold', 'Italic', 'Underline', 'Bulleted list']) {
      expect((within(toolbar).getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true);
    }
  });
});

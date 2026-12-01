/**
 * The service, the editor and the template code working together in a DOM: what a radiologist
 * does, end to end, with only the server replaced by a fake.
 */
import { ReportApiClient } from '../../src/reporting/api/ReportApiClient';
import { ReportApiError } from '../../src/reporting/api/ReportApiError';
import { items as fixtureItems, rawTemplate } from '../__fixtures__/templates';
import { EditorController } from '../../src/reporting/editor/EditorController';
import ReportingDataService from '../../src/reporting/service/ReportingDataService';
import type { GenerateReportResult } from '../../src/reporting/types';

jest.mock('../../src/reporting/template/exportHtml', () => ({
  ...jest.requireActual('../../src/reporting/template/exportHtml'),
  downloadHtml: jest.fn(async () => 'downloaded'),
  printHtml: jest.fn(async () => undefined),
}));
// eslint-disable-next-line import/first
import { downloadHtml } from '../../src/reporting/template/exportHtml';

const field = (id: string, value: string, itemIds: string[] = []): GenerateReportResult => ({
  xpath: `//*[@id='${id}']`,
  value,
  itemIds,
  contentType: null,
});
const nullEntry = (itemIds: string[]): GenerateReportResult => ({ xpath: null, value: null, itemIds, contentType: null });

interface StoredLetter {
  templateId?: string;
  letterHtml?: string;
  letterStatus?: string;
  letterUpdatedAt?: string;
}

/**
 * A fake server that behaves like the Hartren API where it matters here: it keeps the letter that was
 * saved (sanitised, with a status line for Preliminary and Signed) and hands it back with the report.
 */
function fakeApi(
  render: (template: any) => GenerateReportResult[] | Promise<GenerateReportResult[]>,
  templates = [rawTemplate()],
  stored: StoredLetter = {},
  extraItems: any[] = []
) {
  const server: StoredLetter = { ...stored };
  const api: any = {
    server,
    getReport: jest.fn(async () => ({
      reportID: 'r1',
      items: [...fixtureItems, ...extraItems].map(item => ({ ...item })),
      ...server,
    })),
    createReport: jest.fn(async () => ({ reportID: 'r1', items: [] })),
    listTemplates: jest.fn(async () => templates),
    getUserData: jest.fn(async () => ({})),
    createItem: jest.fn(async (_s: string, _r: string, input: any) => ({ itemID: 'NEW1', ...input })),
    updateItem: jest.fn(),
    deleteItem: jest.fn(),
    render: jest.fn(async (_s: string, _r: string, template: any) => render(template)),
    saveLetter: jest.fn(async (_s: string, _r: string, action: string, letter: any) => {
      if (server.letterStatus === 'Signed') {
        // what the real client throws for a 409: always a ReportApiError, never a look-alike
        throw new ReportApiError('A signed report cannot be changed.', 409, 'This report is signed', [
          'A signed report cannot be changed.',
        ]);
      }
      const status = { SaveDraft: 'Draft', Prelim: 'Preliminary', Sign: 'Signed' }[action as 'Sign'];
      const line =
        action === 'Prelim'
          ? '<p>PRELIMINARY</p>'
          : action === 'Sign'
            ? '<p>Electronically signed by Dr A on 2026-10-14 10:00 UTC.</p>'
            : '';
      server.templateId = letter.templateId;
      server.letterHtml = letter.letterHtml + line;
      server.letterStatus = status;
      server.letterUpdatedAt = '2026-10-14T10:00:00Z';
      return { reportID: 'r1', items: [], ...server };
    }),
    fetchImage: jest.fn(async () => new Blob(['PNG'], { type: 'image/png' })),
    extractText: jest.fn(),
    startRecording: jest.fn(),
    stopRecording: jest.fn(),
  };
  return api as ReportApiClient & { render: jest.Mock; saveLetter: jest.Mock; server: StoredLetter };
}

async function open(api: ReturnType<typeof fakeApi>) {
  document.body.innerHTML = '<div id="editor"></div>';
  const root = document.getElementById('editor') as HTMLElement;
  const service = new ReportingDataService({ api, createObjectUrl: () => 'blob:picture', revokeObjectUrl: () => undefined });
  // wired as the panel wires it: a change made by the user is noted on the service
  const editor = new EditorController(root, { onChange: () => service.noteEdited() });
  service.setSession({ sessionId: 's1', reportId: 'r1' });
  service.attachEditor(editor);
  await service.initialize();
  return { service, editor, root, api };
}

/** The `data-generative` text of a field in the template that was sent to the server. */
function sentText(body: any, fieldId: string): string {
  for (const section of body.sections) {
    for (const f of section.fields) {
      const doc = new DOMParser().parseFromString(f.template, 'text/html');
      const el = doc.getElementById(fieldId);
      if (el) {
        return el.querySelector('[data-generative]')?.innerHTML ?? '';
      }
    }
  }
  throw new Error(`field ${fieldId} not found in the request`);
}

describe('reporting flow (service + editor)', () => {
  it('shows the template with its key images in a Key images block, then Generate fills the AI fields', async () => {
    const { service, root } = await open(
      fakeApi(() => [field('brain', '<p>Right frontal cavity.</p>', ['F1']), field('impression', '<p>Nodule.</p>', ['I1'])])
    );
    // The template has no images block: the report's image is shown in a Key images block at the end.
    expect(root.querySelectorAll('section[data-section-name]')).toHaveLength(6);
    expect(root.querySelector('section[data-section-name]:last-of-type h4')!.textContent).toBe('Key images');
    expect(root.querySelectorAll('img')).toHaveLength(1);
    expect(root.querySelector('[data-key-images="auto"] #imageIMG1')).not.toBeNull();
    expect(service.isReportStale()).toBe(true);

    await expect(service.updateReport()).resolves.toBe(true);

    expect(root.querySelector('#brain')!.textContent).toBe('Right frontal cavity.');
    expect(root.querySelector('#impression')!.textContent).toBe('Nodule.');
    expect(root.querySelector('#brain')!.classList.contains('rr-ai-applied')).toBe(true);
    expect(service.isReportStale()).toBe(false);
    expect(root.querySelectorAll('.skeleton')).toHaveLength(0);
    // The preview is editable without an Edit step.
    expect(root.getAttribute('contenteditable')).toBe('true');
  });

  it('A1/F6: the document is a skeleton and read-only while the request runs', async () => {
    let release!: (results: GenerateReportResult[]) => void;
    const api = fakeApi(() => new Promise<GenerateReportResult[]>(resolve => (release = resolve)));
    const { service, root } = await open(api);

    const pending = service.updateReport();
    await Promise.resolve();
    await Promise.resolve();
    expect(root.querySelectorAll('.form-section.skeleton').length).toBeGreaterThan(0);
    expect(root.getAttribute('contenteditable')).toBe('false');

    release([]);
    await pending;
    expect(root.querySelectorAll('.skeleton')).toHaveLength(0);
    // Back to editable once Generate finishes.
    expect(root.getAttribute('contenteditable')).toBe('true');
  });

  describe('the template is the state (C9, P15)', () => {
    it('what was typed into an AI field is sent as that field’s existing text', async () => {
      const { service, root, api } = await open(fakeApi(() => []));
      root.querySelector('#ventricles > [data-generative]')!.innerHTML = 'Ventricles are mildly dilated.';
      root.querySelector('#ventricles')!.dispatchEvent(new Event('input', { bubbles: true }));

      await service.updateReport();

      const body = (api.render as jest.Mock).mock.calls[0][2];
      expect(sentText(body, 'ventricles')).toBe('Ventricles are mildly dilated.');
    });

    it('typed text, a chosen option and ticked boxes reach the server', async () => {
      const { service, root, api } = await open(fakeApi(() => []));
      const reader = root.querySelector('#reader') as HTMLInputElement;
      reader.value = 'Dr Typed';
      reader.dispatchEvent(new Event('input', { bubbles: true }));
      const select = root.querySelector('#sequence') as HTMLSelectElement;
      select.value = 't2';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      const box = root.querySelector('#c1') as HTMLInputElement;
      box.checked = true;
      box.dispatchEvent(new Event('change', { bubbles: true }));

      await service.updateReport();

      const html = (api.render as jest.Mock).mock.calls[0][2].sections.flatMap((s: any) => s.fields.map((f: any) => f.template)).join('');
      expect(html).toContain('value="Dr Typed"');
      expect(html).toMatch(/<option value="t2" selected="selected">/);
      expect(html).toMatch(/id="c1"[^>]*checked="checked"|checked="checked"[^>]*id="c1"/);
    });

    it('Update report keeps and extends: the second request carries the first result as existing text', async () => {
      let call = 0;
      const { service, api } = await open(fakeApi(() => (call++ === 0 ? [field('brain', '<p>First pass.</p>', ['F1'])] : [field('brain', '<p>First pass. Second pass.</p>', ['F1'])])));

      await service.updateReport();
      await service.updateReport();

      const [first, second] = (api.render as jest.Mock).mock.calls.map(c => c[2]);
      expect(sentText(first, 'brain')).toBe('');
      expect(sentText(second, 'brain')).toBe('<p>First pass.</p>');
    });

    it('switching template and back keeps what was typed', async () => {
      const other = { ...rawTemplate(), templateId: 'user/other', name: 'Other template' };
      const { service, root } = await open(fakeApi(() => [], [rawTemplate(), other]));
      const reader = root.querySelector('#reader') as HTMLInputElement;
      reader.value = 'Dr Kept';
      reader.dispatchEvent(new Event('input', { bubbles: true }));

      service.selectTemplate('user/other');
      expect((root.querySelector('#reader') as HTMLInputElement).value).toBe('');
      service.selectTemplate('user/brain');

      expect((root.querySelector('#reader') as HTMLInputElement).value).toBe('Dr Kept');
    });

    it('generated text also survives a template switch', async () => {
      const other = { ...rawTemplate(), templateId: 'user/other', name: 'Other template' };
      const { service, root } = await open(fakeApi(() => [field('brain', '<p>Generated.</p>', ['F1'])], [rawTemplate(), other]));
      await service.updateReport();
      service.selectTemplate('user/other');
      service.selectTemplate('user/brain');
      expect(root.querySelector('#brain')!.textContent).toBe('Generated.');
    });

    it('a cleared AI field is sent empty, not as a stray <br>', async () => {
      let call = 0;
      const { service, root, api } = await open(fakeApi(() => (call++ === 0 ? [field('brain', '<p>Text</p>', ['F1'])] : [])));
      await service.updateReport();
      root.querySelector('#brain > [data-generative]')!.innerHTML = '<br>';
      await service.updateReport();
      expect(sentText((api.render as jest.Mock).mock.calls[1][2], 'brain')).toBe('');
    });
  });

  describe('drafts (C7)', () => {
    it('a draft restored in a new page maps back to the same fields and is sent on the next Generate', async () => {
      const first = await open(fakeApi(() => [field('brain', '<p>Draft text.</p>', ['F1'])]));
      await first.service.updateReport();
      (first.root.querySelector('#reader') as HTMLInputElement).setAttribute('value', 'Dr Draft');
      const draft = first.service.getRawContent();
      expect(draft).not.toMatch(/skeleton|rr-section-focus/);

      const second = await open(fakeApi(() => []));
      second.service.setRawContent(draft);
      await second.service.updateReport();

      const body = (second.api.render as jest.Mock).mock.calls[0][2];
      expect(sentText(body, 'brain')).toBe('<p>Draft text.</p>');
      const readerField = body.sections[0].fields[0].template;
      expect(readerField).toContain('value="Dr Draft"');
    });

    it('restoring a draft sanitises it', async () => {
      const { service, root } = await open(fakeApi(() => []));
      service.setRawContent('<section data-section-name="X"><p onclick="x()">ok</p><script>alert(1)</script></section>');
      expect(root.innerHTML).not.toMatch(/script|onclick/);
      expect(root.textContent).toContain('ok');
    });
  });

  describe('findings that fit no field (A22, A23)', () => {
    it('are listed in Other once, with the organ, and are not duplicated by the next render', async () => {
      const results = [field('brain', '<p>Brain.</p>', ['F1']), nullEntry(['F1', 'F2'])];
      const { service, root } = await open(fakeApi(() => results));

      await service.updateReport();
      expect(root.querySelector('#Other')!.textContent).toContain('Sinuses: Mucosal thickening in the left maxillary sinus.');
      expect(root.querySelector('#Other')!.textContent).not.toContain('Right frontal');

      await service.updateReport();
      expect(root.querySelectorAll('[data-rr-unplaced]')).toHaveLength(1);
      expect(root.querySelectorAll('#Other li')).toHaveLength(1);
    });

    it('are not added when a field already cited every finding', async () => {
      const { service, root } = await open(fakeApi(() => [field('brain', '<p>Both.</p>', ['F1', 'F2']), nullEntry(['F1', 'F2'])]));
      await service.updateReport();
      expect(root.querySelectorAll('[data-rr-unplaced]')).toHaveLength(0);
    });

    it('the Other text is saved with the draft and survives a template switch', async () => {
      const other = { ...rawTemplate(), templateId: 'user/other', name: 'Other template' };
      const { service, root } = await open(fakeApi(() => [nullEntry(['F2'])], [rawTemplate(), other]));
      await service.updateReport();
      expect(service.getRawContent()).toContain('Sinuses');
      service.selectTemplate('user/other');
      service.selectTemplate('user/brain');
      expect(root.querySelector('#Other')!.textContent).toContain('Sinuses');
    });
  });

  describe('safety (A32)', () => {
    it('model output cannot put script, handlers, forms or ids into the document', async () => {
      const { service, root } = await open(
        fakeApi(() => [
          field(
            'brain',
            '<p onclick="steal()">Hi</p><script>window.__pwned = 1</script><img src=x onerror="window.__pwned=1"><input value="x"><div id="Other">spoof</div>',
            ['F1']
          ),
        ])
      );
      await service.updateReport();
      const html = root.querySelector('#brain')!.innerHTML;
      expect(html).not.toMatch(/script|onclick|onerror|<input|id=/i);
      expect(root.querySelectorAll('#Other')).toHaveLength(1); // the real one only
      expect((window as any).__pwned).toBeUndefined();
    });
  });

  describe('undo (F5)', () => {
    it('Ctrl+Z after Generate takes the generated text back out', async () => {
      const { service, root } = await open(fakeApi(() => [field('brain', '<p>Generated.</p>', ['F1'])]));
      await service.updateReport();
      expect(root.querySelector('#brain')!.textContent).toBe('Generated.');

      root.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
      expect(root.querySelector('#brain')!.textContent).toBe('');

      // and the next Generate sends what is on screen, not what was undone
      await service.updateReport();
      const second = (service as any).api.render.mock.calls[1][2];
      expect(sentText(second, 'brain')).toBe('');
    });
  });

  describe('export (G1)', () => {
    it('exports the generated report as plain markup', async () => {
      const { service } = await open(fakeApi(() => [field('brain', '<p>Generated brain text.</p>', ['F1'])]));
      await service.updateReport();
      (downloadHtml as jest.Mock).mockClear();
      await expect(service.exportHtml()).resolves.toBe(true);
      const html = (downloadHtml as jest.Mock).mock.calls[0][0] as string;
      expect(html).toContain('Generated brain text.');
      expect(html).not.toMatch(/data-field-name|contenteditable|rr-ai-applied|<input|<select|<textarea/);
    });
  });

  describe('the letter on the server', () => {
    const typeInto = (root: HTMLElement, selector: string, text: string) => {
      const target = root.querySelector(selector) as HTMLElement;
      target.innerHTML = text;
      root.dispatchEvent(new Event('input', { bubbles: true }));
    };

    it('Generate keeps the result as a draft: the clean document, with the fields it needs to be opened again', async () => {
      const api = fakeApi(() => [field('brain', '<p>Draft text.</p>', ['F1'])]);
      const { service } = await open(api);
      await service.updateReport();

      expect(api.saveLetter).toHaveBeenCalledTimes(1);
      const [, , action, letter] = api.saveLetter.mock.calls[0];
      expect(action).toBe('SaveDraft');
      expect(letter.templateId).toBe('user/brain');
      expect(letter.letterHtml).toContain('Draft text.');
      expect(letter.letterHtml).toContain('data-field-name');
      expect(letter.letterHtml).not.toMatch(/skeleton|contenteditable|disabled|blob:/);
      expect(service.getLetterState()).toMatchObject({ status: 'Draft', saved: true, hasLetter: true });
    });

    it('opening the report again shows that draft, in the same template, and the next Generate sends its text', async () => {
      const first = fakeApi(() => [field('brain', '<p>Draft text.</p>', ['F1'])]);
      const a = await open(first);
      await a.service.updateReport();
      (a.root.querySelector('#reader') as HTMLInputElement).value = 'Dr Draft';
      (a.root.querySelector('#reader') as HTMLInputElement).dispatchEvent(new Event('input', { bubbles: true }));
      await a.service.saveDraft();

      // a new page, the same report on the same server
      const second = fakeApi(() => [], [rawTemplate()], first.server);
      const b = await open(second);
      expect(b.root.querySelector('#brain')!.textContent).toBe('Draft text.');
      expect((b.root.querySelector('#reader') as HTMLInputElement).getAttribute('value')).toBe('Dr Draft');
      expect(b.service.hasRendered()).toBe(true);
      expect(b.service.isReportStale()).toBe(false);

      await b.service.updateReport();
      const body = second.render.mock.calls[0][2];
      expect(sentText(body, 'brain')).toBe('<p>Draft text.</p>');
      expect(body.sections[0].fields[0].template).toContain('value="Dr Draft"');
    });

    it('a hand edit is noted, makes Generate ask first, and is cleared by Save draft', async () => {
      const { service, root } = await open(fakeApi(() => [field('brain', '<p>Draft text.</p>', ['F1'])]));
      await service.updateReport();
      expect(service.getLetterState().edited).toBe(false);

      typeInto(root, '#brain > [data-generative]', 'Typed by hand.');
      expect(service.getLetterState().edited).toBe(true);

      await service.saveDraft();
      expect(service.getLetterState().edited).toBe(false);
    });

    it('Prelim shows the status line the server wrote, stays editable, and a later Sign does not carry it', async () => {
      const api = fakeApi(() => [field('brain', '<p>Draft text.</p>', ['F1'])]);
      const { service, root } = await open(api);
      await service.updateReport();
      service.unlockPreview();

      await expect(service.issuePrelim()).resolves.toBe(true);
      expect(root.textContent).toContain('PRELIMINARY');
      expect(root.getAttribute('contenteditable')).toBe('true');
      expect(service.getLetterState().status).toBe('Preliminary');

      await expect(service.sign()).resolves.toBe(true);
      const signed = api.saveLetter.mock.calls.at(-1)[3].letterHtml as string;
      expect(signed).not.toContain('PRELIMINARY');
      expect(root.textContent).not.toContain('PRELIMINARY');
      expect(root.textContent).toContain('Electronically signed by Dr A');
    });

    it('Sign locks the document: no typing, no picking, no undo, no more Generate', async () => {
      const api = fakeApi(() => [field('brain', '<p>Draft text.</p>', ['F1'])]);
      const { service, root } = await open(api);
      await service.updateReport();
      await service.sign();

      expect(service.isLocked()).toBe(true);
      expect(root.getAttribute('contenteditable')).toBe('false');
      expect(root.classList.contains('rr-locked')).toBe(true);
      root.querySelectorAll('input, select, textarea').forEach(control => expect((control as HTMLInputElement).disabled).toBe(true));

      root.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
      expect(root.textContent).toContain('Draft text.');

      api.render.mockClear();
      await expect(service.updateReport()).resolves.toBe(false);
      expect(api.render).not.toHaveBeenCalled();
      await expect(service.createItem({ itemType: 'Finding', itemText: 'x' })).rejects.toMatchObject({ name: 'ReportLockedError' });
    });

    it('a signed report opens locked, shows the signed text with its signature line, and keeps its template', async () => {
      const first = fakeApi(() => [field('brain', '<p>Final text.</p>', ['F1'])]);
      const a = await open(first);
      await a.service.updateReport();
      await a.service.sign();

      const other = { ...rawTemplate(), templateId: 'user/other', name: 'Other template' };
      const b = await open(fakeApi(() => [], [other, rawTemplate()], first.server));
      expect(b.service.isLocked()).toBe(true);
      expect(b.service.getSelectedTemplate()!.templateId).toBe('user/brain');
      expect(b.root.querySelector('#brain')!.textContent).toBe('Final text.');
      expect(b.root.textContent).toContain('Electronically signed by Dr A');
      expect(b.root.getAttribute('contenteditable')).toBe('false');
      expect(b.service.selectTemplate('user/other')).toBe(false);
    });

    it('the server refusing a write because the report was signed elsewhere locks this panel', async () => {
      const api = fakeApi(() => [field('brain', '<p>Draft text.</p>', ['F1'])]);
      const { service, root } = await open(api);
      await service.updateReport();
      // signed in another window
      api.server.letterStatus = 'Signed';
      api.server.letterHtml = `${api.server.letterHtml}<p>Electronically signed by Dr B on 2026-10-14 11:00 UTC.</p>`;

      await expect(service.saveDraft()).resolves.toBe(false);
      expect(service.isLocked()).toBe(true);
      expect(root.getAttribute('contenteditable')).toBe('false');
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(root.textContent).toContain('Electronically signed by Dr B');
    });
  });

  describe('images on the letter', () => {
    const STORED = '/api/StructuredReport/Image?session=s1&structuredReportId=r1&itemId=PIC1';
    const stored = [{ itemID: 'PIC1', itemType: 'Image', itemText: STORED }];

    it('an image placed on the letter is saved by its address, never as a blob, and comes back with its picture', async () => {
      const api = fakeApi(() => [field('brain', '<p>Text.</p>', ['F1'])], [rawTemplate()], {}, stored);
      const { service, root } = await open(api);
      await service.updateReport();

      await expect(service.insertImageIntoLetter('PIC1', root.querySelector('#brain'))).resolves.toBe(true);
      const placed = root.querySelector('#brain img')!;
      expect(placed.getAttribute('src')).toBe('blob:picture');
      expect(placed.getAttribute('data-report-item')).toBe('PIC1');

      await service.saveDraft();
      const saved = api.saveLetter.mock.calls.at(-1)[3].letterHtml as string;
      expect(saved).toContain(STORED.replace(/&/g, '&amp;'));
      expect(saved).not.toContain('blob:');

      // opened again: the placeholder is replaced by the fetched picture
      const reopened = await open(fakeApi(() => [], [rawTemplate()], api.server, stored));
      await new Promise(resolve => setTimeout(resolve, 0));
      const picture = reopened.root.querySelector('#brain img')!;
      expect(picture.getAttribute('src')).toBe('blob:picture');
      expect((reopened.api as any).fetchImage).toHaveBeenCalledWith('s1', 'r1', 'PIC1');
    });

    it('does not request the stored address without a token while the picture is on its way', async () => {
      const api = fakeApi(() => [], [rawTemplate()], {
        templateId: 'user/brain',
        letterHtml: `<div><section data-section-name="Findings"><div id="brain" data-field-type="GENERATIVE" data-field-name="s1f0"><div data-generative=""><img src="${STORED.replace(/&/g, '&amp;')}"></div></div></section></div>`,
        letterStatus: 'Draft',
      }, stored);
      (api.fetchImage as jest.Mock).mockImplementation(() => new Promise(() => undefined)); // never answers
      const { root } = await open(api);
      const picture = root.querySelector('img')!;
      expect(picture.getAttribute('src')).toMatch(/^data:image\/gif;base64,/);
      expect(picture.getAttribute('data-image-src')).toBe(STORED);
    });

    it('deleting the image item takes the picture off the letter', async () => {
      const api = fakeApi(() => [field('brain', '<p>Text.</p>', ['F1'])], [rawTemplate()], {}, stored);
      const { service, root } = await open(api);
      await service.updateReport();
      await service.insertImageIntoLetter('PIC1', root.querySelector('#brain'));
      expect(root.querySelector('#brain img[data-report-item="PIC1"]')).not.toBeNull();
      expect(root.querySelectorAll('img[data-report-item="PIC1"]')).toHaveLength(1);
      await service.deleteItem('PIC1');
      expect(root.querySelector('img[data-report-item="PIC1"]')).toBeNull();
    });

    it('export and print carry the picture inside the file', async () => {
      const api = fakeApi(() => [field('brain', '<p>Text.</p>', ['F1'])], [rawTemplate()], {}, stored);
      const { service, root } = await open(api);
      await service.updateReport();
      await service.insertImageIntoLetter('PIC1', root.querySelector('#brain'));

      (downloadHtml as jest.Mock).mockClear();
      await service.exportHtml();
      const html = (downloadHtml as jest.Mock).mock.calls[0][0] as string;
      expect(html).toMatch(/<img[^>]*\ssrc="data:image\/png;base64,/); // whatever the order of its attributes
      expect(html).not.toMatch(/blob:|\/api\/StructuredReport|data-report-item/);
    });
  });
});

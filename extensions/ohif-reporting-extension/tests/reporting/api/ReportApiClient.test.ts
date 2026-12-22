/**
 * @jest-environment node
 */
import { ReportApiClient } from '../../../src/reporting/api/ReportApiClient';
import { ReportApiError } from '../../../src/reporting/api/ReportApiError';

type Call = { url: string; init: RequestInit };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function makeClient(
  respond: (call: Call, index: number) => Response | Promise<Response>,
  overrides: Partial<ConstructorParameters<typeof ReportApiClient>[0]> = {}
) {
  const calls: Call[] = [];
  const tokens = ['token-1', 'token-2', 'token-3'];
  let tokenIndex = 0;
  const client = new ReportApiClient({
    baseUrl: () => 'https://api.test/api/',
    getAccessToken: async () => tokens[Math.min(tokenIndex++, tokens.length - 1)],
    fetchImpl: (async (url: any, init: any) => {
      const call = { url: String(url), init };
      calls.push(call);
      return respond(call, calls.length - 1);
    }) as typeof fetch,
    ...overrides,
  });
  return { client, calls };
}

const authOf = (call: Call) => new Headers(call.init.headers).get('Authorization');

describe('ReportApiClient', () => {
  describe('requests', () => {
    it('sends the bearer token and trims the base URL', async () => {
      const { client, calls } = makeClient(() => json({ ReportID: 'r1', Items: [] }));
      await client.getReport('s 1', 'r1');
      expect(calls[0].url).toBe('https://api.test/api/StructuredReport?session=s+1&structuredReportId=r1');
      expect(authOf(calls[0])).toBe('Bearer token-1');
    });

    it('camel-cases the report and its items (C11)', async () => {
      const { client } = makeClient(() =>
        json({ reportID: 'r1', items: [{ ItemID: 'a', ItemType: 'Finding', ItemText: 'x', Organ: 'Liver' }] })
      );
      const report = await client.getReport('s', 'r1');
      expect(report.items).toEqual([{ itemID: 'a', itemType: 'Finding', itemText: 'x', organ: 'Liver' }]);
    });

    it('hands every item to the view, the prefilled study context items with their source, and the order header', async () => {
      const { client } = makeClient(() =>
        json({
          reportID: 'r1',
          header: { patientName: 'SIM, PATIENT', patientId: 'SIM-0001', accessionNumber: 'SIMACC1' },
          items: [
            { ItemID: 'a', ItemType: 'Finding', ItemText: 'x', Source: null },
            { ItemID: 's', ItemType: 'StudyContext', ItemText: 'Older context.' },
            { ItemID: 'p', ItemType: 'PatientInfo', ItemText: 'Age: 54-year-old.', Source: 'Dicom' },
            { ItemID: 't', ItemType: 'Technique', ItemText: 'Modality: CT.', Source: 'Order' },
          ],
        })
      );
      const report = await client.getReport('s', 'r1');
      expect(report.items.map(item => item.itemID)).toEqual(['a', 's', 'p', 't']);
      expect(report.items.map(item => item.source ?? null)).toEqual([null, null, 'Dicom', 'Order']);
      expect(report.header).toEqual({ patientName: 'SIM, PATIENT', patientId: 'SIM-0001', accessionNumber: 'SIMACC1' });
    });

    it('treats a report without items as empty', async () => {
      const { client } = makeClient(() => json({ reportID: 'r1' }));
      expect((await client.getReport('s', 'r1')).items).toEqual([]);
    });
  });

  describe('items', () => {
    it('creates an item with Organ in the body and returns it camel-cased', async () => {
      const { client, calls } = makeClient(() => json({ ItemID: 'n1', ItemType: 'Finding', ItemText: 'x', Organ: 'Brain' }));
      const item = await client.createItem('s', 'r', { itemType: 'Finding', itemText: 'x', organ: 'Brain' });
      expect(calls[0].init.method).toBe('POST');
      expect(JSON.parse(String(calls[0].init.body))).toEqual({ itemType: 'Finding', itemText: 'x', Organ: 'Brain' });
      expect(item.itemID).toBe('n1');
      expect(item.organ).toBe('Brain');
    });

    it('does not send Organ when there is none', async () => {
      const { client, calls } = makeClient(() => json({ ItemID: 'n1', ItemType: 'Impression', ItemText: 'x' }));
      await client.createItem('s', 'r', { itemType: 'Impression', itemText: 'x' });
      expect(JSON.parse(String(calls[0].init.body))).toEqual({ itemType: 'Impression', itemText: 'x' });
    });

    it('B7: a failed create is thrown, not parsed as an item', async () => {
      const { client } = makeClient(() => json({ title: 'Bad', errors: { itemText: ['required'] } }, 400));
      await expect(client.createItem('s', 'r', { itemType: 'Finding', itemText: '' })).rejects.toMatchObject({
        status: 400,
        title: 'Bad',
        messages: ['required'],
      });
    });

    it('rejects an answer that is not an item', async () => {
      const { client } = makeClient(() => json({ nothing: true }));
      await expect(client.createItem('s', 'r', { itemType: 'Finding', itemText: 'x' })).rejects.toBeInstanceOf(ReportApiError);
    });

    it('updates with PATCH and deletes with DELETE and the item id', async () => {
      const { client, calls } = makeClient((call) =>
        call.init.method === 'DELETE' ? new Response(null, { status: 200 }) : json({ ItemID: 'a', ItemType: 'Finding', ItemText: 'y' })
      );
      const updated = await client.updateItem('s', 'r', { itemID: 'a', itemText: 'y' });
      await client.deleteItem('s', 'r', 'a');
      expect(calls[0].init.method).toBe('PATCH');
      expect(updated.itemText).toBe('y');
      expect(calls[1].init.method).toBe('DELETE');
      expect(calls[1].url).toContain('reportItemId=a');
    });

    it('B6: a failed delete is thrown', async () => {
      const { client } = makeClient(() => new Response('nope', { status: 500 }));
      await expect(client.deleteItem('s', 'r', 'a')).rejects.toMatchObject({ status: 500 });
    });
  });

  describe('generate', () => {
    const template: any = { templateId: 't', name: 'T', sections: [] };

    it('posts the whole template and returns the suggestions', async () => {
      const results = [{ xpath: "//*[@id='brain']", value: '<p>x</p>', itemIds: ['a'], contentType: null }];
      const { client, calls } = makeClient(() => json(results));
      await expect(client.render('s', 'r', template)).resolves.toEqual(results);
      expect(calls[0].url).toContain('/StructuredReport/Generate?session=s&structuredReportId=r');
      expect(JSON.parse(String(calls[0].init.body))).toEqual({ reportItemsIds: [], template, analysisMode: 'Full' });
    });

    it('sends allowZeroFindings: true only when generating with no findings was confirmed', async () => {
      const { client, calls } = makeClient(() => json([]));
      await client.render('s', 'r', template, undefined, { allowZeroFindings: true });
      await client.render('s', 'r', template, undefined, { allowZeroFindings: false });
      expect(JSON.parse(String(calls[0].init.body))).toEqual({
        reportItemsIds: [],
        template,
        analysisMode: 'Full',
        allowZeroFindings: true,
      });
      expect(JSON.parse(String(calls[1].init.body))).toEqual({ reportItemsIds: [], template, analysisMode: 'Full' });
    });

    it('A9: a 401 is retried once with a fresh token, then succeeds', async () => {
      const { client, calls } = makeClient((_call, index) => (index === 0 ? json({}, 401) : json([])));
      await expect(client.render('s', 'r', template)).resolves.toEqual([]);
      expect(calls).toHaveLength(2);
      expect(authOf(calls[0])).toBe('Bearer token-1');
      expect(authOf(calls[1])).toBe('Bearer token-2');
    });

    it('A10: two 401s end as "Not signed in" with no third attempt', async () => {
      const { client, calls } = makeClient(() => json({}, 401));
      await expect(client.render('s', 'r', template)).rejects.toMatchObject({
        status: 401,
        title: 'Not signed in',
        messages: ['Your sign-in has expired. Please sign in again.'],
      });
      expect(calls).toHaveLength(2);
    });

    it.each([
      [403, 'Not allowed', 'The server answered 403.'],
      [404, 'Report not found', 'The server answered 404.'],
      [500, 'Something went wrong', 'Something went wrong. Your report is still here, try again.'],
    ])('A11/A12/A13: %i has the title "%s"', async (status, title, message) => {
      const { client } = makeClient(() => new Response('', { status }));
      await expect(client.render('s', 'r', template)).rejects.toMatchObject({
        status,
        title,
        messages: [message],
      });
    });

    it('parses RFC 9457 application/problem+json (code, title, detail)', async () => {
      const { client } = makeClient(
        () =>
          new Response(
            JSON.stringify({
              type: 'about:blank',
              title: 'Report limit reached for your plan',
              status: 403,
              detail: 'Your current plan allows 15 reports this billing period.',
              code: 'report_limit_reached',
            }),
            { status: 403, headers: { 'Content-Type': 'application/problem+json' } }
          )
      );
      await expect(client.render('s', 'r', template)).rejects.toMatchObject({
        status: 403,
        code: 'report_limit_reached',
        title: 'Report limit reached for your plan',
        messages: ['Your current plan allows 15 reports this billing period.'],
        problemJson: true,
      });
    });

    it('a 409 problem+json with missingFields is required-fields-empty, not a signed report', async () => {
      const { client } = makeClient(
        () =>
          new Response(
            JSON.stringify({ type: 'about:blank', title: 'Conflict', status: 409, detail: 'Fill the required fields.', code: 'conflict', missingFields: ['Impression'] }),
            { status: 409, headers: { 'Content-Type': 'application/problem+json' } }
          )
      );
      const error = await client.render('s', 'r', template).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ReportApiError);
      expect((error as ReportApiError).isRequiredFieldsEmpty).toBe(true);
      expect((error as ReportApiError).isConflict).toBe(false);
      expect((error as ReportApiError).missingFields).toEqual(['Impression']);
    });

    it('uses the server title and error messages when it sends them', async () => {
      const { client } = makeClient(() => json({ title: 'The AI service is unavailable', errors: { ai: ['Try later'] } }, 503));
      await expect(client.render('s', 'r', template)).rejects.toMatchObject({
        title: 'The AI service is unavailable',
        messages: ['Try later'],
      });
    });

    it('A14: an answer that is not JSON is an error', async () => {
      const { client } = makeClient(() => new Response('<html>oops</html>', { status: 200 }));
      await expect(client.render('s', 'r', template)).rejects.toBeInstanceOf(ReportApiError);
    });

    it('rejects a JSON answer that is not a list', async () => {
      const { client } = makeClient(() => json({ not: 'a list' }));
      await expect(client.render('s', 'r', template)).rejects.toMatchObject({
        messages: ['The server answered with an unexpected format.'],
      });
    });

    it('A15: a network failure is "Connection problem"', async () => {
      const { client } = makeClient(() => {
        throw new TypeError('Failed to fetch');
      });
      await expect(client.render('s', 'r', template)).rejects.toMatchObject({
        status: undefined,
        title: 'Connection problem',
      });
    });

    it('A16: a server that never answers is aborted after the timeout', async () => {
      const { client } = makeClient(
        (call) =>
          new Promise<Response>((_resolve, reject) => {
            (call.init.signal as AbortSignal).addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
          }),
        { renderTimeoutMs: 30 }
      );
      await expect(client.render('s', 'r', template)).rejects.toMatchObject({
        title: 'Connection problem',
        messages: ['The server did not answer in time. Please try again.'],
      });
    });

    it('lets the caller cancel and rethrows the abort untouched', async () => {
      const controller = new AbortController();
      const { client } = makeClient(
        (call) =>
          new Promise<Response>((_resolve, reject) => {
            (call.init.signal as AbortSignal).addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
          })
      );
      const pending = client.render('s', 'r', template, controller.signal);
      controller.abort();
      await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    });
  });

  describe('templates and user data', () => {
    it('lists templates and rejects anything that is not a list', async () => {
      const ok = makeClient(() => json([{ templateId: 'a', name: 'A', sections: [] }]));
      await expect(ok.client.listTemplates()).resolves.toHaveLength(1);
      const bad = makeClient(() => json({ nope: 1 }));
      await expect(bad.client.listTemplates()).rejects.toBeInstanceOf(ReportApiError);
    });

    it('a failing template list is an error, not an empty list', async () => {
      const { client } = makeClient(() => new Response('', { status: 500 }));
      await expect(client.listTemplates()).rejects.toMatchObject({ status: 500 });
    });

    it('gets one template by id: the last path segment, with the owner of the saved id', async () => {
      const { client, calls } = makeClient(() => json({ templateId: 'user/mine-retired', name: 'Retired', status: 'RETIRED', sections: [] }));
      await expect(client.getTemplate('user/mine-retired')).resolves.toMatchObject({
        templateId: 'user/mine-retired',
        status: 'RETIRED',
      });
      expect(calls[0].url).toBe('https://api.test/api/StructuredReportTemplate/mine-retired?owner=user');
      expect(calls[0].init.method).toBe('GET');

      const org = makeClient(() => json({ templateId: 'ct-chest', name: 'CT Chest', owner: 'tenant', sections: [] }));
      await expect(org.client.getTemplate('ct-chest')).resolves.toMatchObject({ templateId: 'ct-chest' });
      expect(org.calls[0].url).toBe('https://api.test/api/StructuredReportTemplate/ct-chest?owner=tenant');
    });

    it('returns null when another template comes back (the personal copy for an org id)', async () => {
      const { client } = makeClient(() => json({ templateId: 'u1/ct-chest', name: 'CT Chest', owner: 'user', sections: [] }));
      await expect(client.getTemplate('ct-chest')).resolves.toBeNull();
    });

    it('returns null when the template is missing, and throws other failures', async () => {
      const missing = makeClient(() => new Response('', { status: 404 }));
      await expect(missing.client.getTemplate('gone')).resolves.toBeNull();
      const failed = makeClient(() => new Response('', { status: 500 }));
      await expect(failed.client.getTemplate('x')).rejects.toMatchObject({ status: 500 });
    });

    it('reads user data, and returns {} for a non-object answer', async () => {
      const ok = makeClient(() => json({ Radiologist: { Name: 'Dr' } }));
      await expect(ok.client.getUserData()).resolves.toEqual({ Radiologist: { Name: 'Dr' } });
      const empty = makeClient(() => json(null));
      await expect(empty.client.getUserData()).resolves.toEqual({});
    });
  });

  describe('template defaults', () => {
    const view = { OrganizationDefault: { TemplateId: 'org-1', Owner: 'tenant', Name: 'CT Chest', Available: true }, UserDefault: null };

    it('reads and acknowledges on /TemplateDefaults; the tenant comes from the token; it never writes a default', async () => {
      const { client, calls } = makeClient(() => json(view));
      await expect(client.getTemplateDefaults()).resolves.toMatchObject({ organizationDefault: { templateId: 'org-1', available: true } });
      await client.acknowledgeTemplateNotice('user:org-1');
      expect(calls.map(c => `${c.init.method} ${c.url}`)).toEqual([
        'GET https://api.test/api/TemplateDefaults',
        'POST https://api.test/api/TemplateDefaults/notice/acknowledge',
      ]);
      expect(JSON.parse(String(calls[1].init.body))).toEqual({ key: 'user:org-1' });
      expect((client as any).setMyDefaultTemplate).toBeUndefined();
      expect((client as any).useOrganizationDefault).toBeUndefined();
      calls.forEach(c => expect(String(c.init.body ?? '')).not.toMatch(/tenant(Id)?"\s*:/i));
    });

    it('a refusal carries the server message', async () => {
      const { client } = makeClient(() =>
        json({ error: 'draft', message: 'A draft cannot be set as a default. Publish it first.' }, 400)
      );
      await expect(client.acknowledgeTemplateNotice('d')).rejects.toMatchObject({
        status: 400,
        messages: ['A draft cannot be set as a default. Publish it first.'],
      });
    });
  });

  describe('the letter', () => {
    const saved = {
      ReportID: 'r1',
      TemplateId: 't1',
      LetterHtml: '<p>Text</p><p>PRELIMINARY</p>',
      LetterStatus: 'Preliminary',
      LetterUpdatedAt: '2026-10-14T10:00:00Z',
      Items: [],
    };

    it.each([
      ['SaveDraft', 'Draft'],
      ['Prelim', 'Preliminary'],
      ['Sign', 'Signed'],
    ] as const)('%s posts the letter with the session, report and template', async (action, expectedStatus) => {
      const { client, calls } = makeClient(() => json({ ...saved, LetterStatus: expectedStatus }));
      const report = await client.saveLetter('s 1', 'r1', action, { letterHtml: '<p>Text</p>', templateId: 't1' });
      expect(calls[0].url).toBe(`https://api.test/api/StructuredReport/${action}?session=s+1`);
      expect(calls[0].init.method).toBe('POST');
      expect(new Headers(calls[0].init.headers).get('Content-Type')).toBe('application/json');
      expect(JSON.parse(String(calls[0].init.body))).toEqual({
        structuredReportId: 'r1',
        letterHtml: '<p>Text</p>',
        templateId: 't1',
      });
      expect(report.letterStatus).toBe(expectedStatus);
      expect(report.letterHtml).toBe('<p>Text</p><p>PRELIMINARY</p>');
      expect(report.letterUpdatedAt).toBe('2026-10-14T10:00:00Z');
      expect(report.templateId).toBe('t1');
    });

    it('leaves the template out when there is none', async () => {
      const { client, calls } = makeClient(() => json(saved));
      await client.saveLetter('s', 'r1', 'SaveDraft', { letterHtml: '<p>x</p>' });
      expect(JSON.parse(String(calls[0].init.body))).toEqual({ structuredReportId: 'r1', letterHtml: '<p>x</p>' });
    });

    it('a signed report: the 409 carries the server sentence', async () => {
      const { client } = makeClient(
        () =>
          new Response('A signed report cannot be changed in this slice.', {
            status: 409,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          })
      );
      const failure = await client.saveLetter('s', 'r1', 'SaveDraft', { letterHtml: 'x' }).catch(error => error);
      expect(failure).toBeInstanceOf(ReportApiError);
      expect(failure).toMatchObject({
        status: 409,
        isConflict: true,
        title: 'The report cannot be changed',
        messages: ['A signed report cannot be changed in this slice.'],
      });
    });

    it('a letter over the size limit: the 413 sentence is kept', async () => {
      const { client } = makeClient(
        () => new Response('The letter is too large to save.', { status: 413, headers: { 'Content-Type': 'text/plain' } })
      );
      await expect(client.saveLetter('s', 'r1', 'Sign', { letterHtml: 'x' })).rejects.toMatchObject({
        status: 413,
        title: 'Too large',
        messages: ['The letter is too large to save.'],
      });
    });

    it('does not show an HTML error page as a message', async () => {
      const { client } = makeClient(
        () => new Response('<html><body>Bad gateway</body></html>', { status: 502, headers: { 'Content-Type': 'text/html' } })
      );
      await expect(client.saveLetter('s', 'r1', 'SaveDraft', { letterHtml: 'x' })).rejects.toMatchObject({
        messages: ['Something went wrong. Your report is still here, try again.'],
      });
    });

    it('does not show a long plain-text body as a message', async () => {
      const { client } = makeClient(
        () => new Response('x'.repeat(400), { status: 500, headers: { 'Content-Type': 'text/plain' } })
      );
      await expect(client.saveLetter('s', 'r1', 'SaveDraft', { letterHtml: 'x' })).rejects.toMatchObject({
        messages: ['Something went wrong. Your report is still here, try again.'],
      });
    });

    it('reads the letter fields of the report', async () => {
      const { client } = makeClient(() => json(saved));
      const report = await client.getReport('s', 'r1');
      expect(report).toMatchObject({ letterStatus: 'Preliminary', templateId: 't1' });
    });
  });

  describe('images', () => {
    it('fetches the bytes of a stored image with the token', async () => {
      const { client, calls } = makeClient(
        () => new Response('PNGDATA', { status: 200, headers: { 'Content-Type': 'image/png' } })
      );
      const blob = await client.fetchImage('s', 'r', 'item 1');
      expect(calls[0].url).toBe('https://api.test/api/StructuredReport/Image?session=s&structuredReportId=r&itemId=item+1');
      expect(authOf(calls[0])).toBe('Bearer token-1');
      expect(await blob.text()).toBe('PNGDATA');
    });

    it('a missing image is an error', async () => {
      const { client } = makeClient(() => new Response('', { status: 404 }));
      await expect(client.fetchImage('s', 'r', 'x')).rejects.toMatchObject({ status: 404 });
    });
  });

  describe('prior report text', () => {
    const pdf = () => new File(['%PDF-1.4'], 'prior.pdf', { type: 'application/pdf' });

    it('uploads the file as multipart without forcing a JSON content type', async () => {
      const { client, calls } = makeClient(() => json({ text: 'CT chest', pageCount: 2, truncated: false }));
      const result = await client.extractText(pdf());
      expect(calls[0].url).toBe('https://api.test/api/Document/ExtractText');
      expect(calls[0].init.method).toBe('POST');
      expect(calls[0].init.body).toBeInstanceOf(FormData);
      expect((calls[0].init.body as FormData).get('file')).toBeInstanceOf(Blob);
      expect(new Headers(calls[0].init.headers).has('Content-Type')).toBe(false);
      expect(result).toEqual({ text: 'CT chest', pageCount: 2, truncated: false });
    });

    it('reports a truncated read', async () => {
      const { client } = makeClient(() => json({ text: 'a', pageCount: 60, truncated: true }));
      await expect(client.extractText(pdf())).resolves.toMatchObject({ truncated: true });
    });

    it.each([
      [422, 'no_text_layer', /scanned image/],
      [422, 'encrypted', /password/],
      [422, 'not_pdf', /not a PDF/],
      [413, 'too_large', /too large/],
      [413, 'too_many_pages', /too many pages/],
      [504, 'timeout', /too long/],
      [429, 'busy', /busy/],
    ])('%i %s becomes a message the radiologist can read', async (status, error, message) => {
      const { client } = makeClient(() => json({ error, message: 'server words' }, status));
      const failure = await client.extractText(pdf()).catch(e => e);
      expect(failure.name).toBe('PriorReportError');
      expect(failure.code).toBe(error);
      expect(failure.message).toMatch(message);
    });

    it('a status without a code still gets a message', async () => {
      const { client } = makeClient(() => new Response('', { status: 422 }));
      const failure = await client.extractText(pdf()).catch(e => e);
      expect(failure.name).toBe('PriorReportError');
      expect(failure.message).toMatch(/could not be read/);
    });

    it('a network failure keeps its own message', async () => {
      const { client } = makeClient(() => {
        throw new TypeError('Failed to fetch');
      });
      await expect(client.extractText(pdf())).rejects.toMatchObject({ title: 'Connection problem' });
    });

    it('a sign-in problem is not turned into a PDF message', async () => {
      const { client } = makeClient(() => json({}, 401));
      await expect(client.extractText(pdf())).rejects.toMatchObject({ status: 401, title: 'Not signed in' });
    });
  });
});

describe('askReportExpert', () => {
  it('posts the question for the report and returns the answer', async () => {
    const { client, calls } = makeClient(() => json({ Answer: 'Yes, in the impression.' }));
    await expect(client.askReportExpert('s1', 'r1', 'Is it there?')).resolves.toBe('Yes, in the impression.');
    expect(calls[0].url).toBe('https://api.test/api/StructuredReport/AskReportExpert?session=s1&structuredReportId=r1');
    expect(calls[0].init.method).toBe('POST');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ question: 'Is it there?' });
  });

  it('throws on a refusal or an answer with no text', async () => {
    await expect(makeClient(() => json({ title: 'Bad' }, 400)).client.askReportExpert('s', 'r', 'q')).rejects.toBeInstanceOf(ReportApiError);
    await expect(makeClient(() => json({})).client.askReportExpert('s', 'r', 'q')).rejects.toBeInstanceOf(ReportApiError);
  });
});

import {
  PRIOR_MAX_BYTES,
  PRIOR_MAX_TEXT_CHARS,
  PriorReportError,
  priorReportErrorFor,
  priorReportKind,
  priorReportLabel,
  readPriorReportText,
} from '../../src/reporting/priorReport';
import type { PriorFileLike } from '../../src/reporting/priorReport';

const fakeFile = (name: string, type: string, content: string, size?: number): PriorFileLike => ({
  name,
  type,
  size: size ?? content.length,
  text: async () => content,
});

describe('prior reports', () => {
  it('tells a PDF from a text file by name or type', () => {
    expect(priorReportKind(fakeFile('prior.PDF', '', ''))).toBe('pdf');
    expect(priorReportKind(fakeFile('prior', 'application/pdf', ''))).toBe('pdf');
    expect(priorReportKind(fakeFile('prior.txt', '', ''))).toBe('txt');
    expect(priorReportKind(fakeFile('prior', 'text/plain', ''))).toBe('txt');
    expect(priorReportKind(fakeFile('prior.html', '', ''))).toBe('html');
    expect(priorReportKind(fakeFile('prior.HTM', '', ''))).toBe('html');
    expect(priorReportKind(fakeFile('prior', 'text/html', ''))).toBe('html');
    expect(
      priorReportKind(fakeFile('prior.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ''))
    ).toBe('');
  });

  describe('reading', () => {
    it('sends a PDF to the extractor and never reads it locally', async () => {
      const pdf: PriorFileLike = {
        ...fakeFile('synthetic.pdf', 'application/pdf', '%PDF-'),
        text: async () => {
          throw new Error('must not read a PDF locally');
        },
      };
      let sent: PriorFileLike | null = null;
      const result = await readPriorReportText(pdf, async file => {
        sent = file;
        return { text: '  CT chest 2025\nStable 6 mm nodule.  ', pageCount: 1, truncated: false };
      });
      expect(sent).toBe(pdf);
      expect(result).toEqual({ text: 'CT chest 2025\nStable 6 mm nodule.', truncated: false });
    });

    it('sends an HTML file to the server extractor and never reads it locally', async () => {
      const html: PriorFileLike = {
        ...fakeFile('synthetic.html', 'text/html', '<html><body><p>Prior</p></body></html>'),
        text: async () => {
          throw new Error('must not read HTML locally');
        },
      };
      let sent: PriorFileLike | null = null;
      const result = await readPriorReportText(html, async file => {
        sent = file;
        return { text: '  CT chest 2025\nStable nodule.  ', pageCount: 1, truncated: false };
      });
      expect(sent).toBe(html);
      expect(result).toEqual({ text: 'CT chest 2025\nStable nodule.', truncated: false });
      expect(priorReportErrorFor(422, 'invalid_html').code).toBe('invalid_html');
      expect(priorReportErrorFor(422, 'no_text_layer', 'html')).toMatchObject({ code: 'empty_html' });
      expect(priorReportErrorFor(422, undefined, 'html')).toMatchObject({ code: 'invalid_html' });
      await expect(
        readPriorReportText(html, async () => {
          throw priorReportErrorFor(422, 'no_text_layer');
        })
      ).rejects.toMatchObject({ code: 'empty_html', message: expect.not.stringMatching(/PDF|scanned image/) });
      await expect(
        readPriorReportText(html, async () => {
          throw priorReportErrorFor(422);
        })
      ).rejects.toMatchObject({ code: 'invalid_html', message: expect.not.stringMatching(/PDF/) });
    });

    it('reports when only the first part of a PDF was read', async () => {
      const result = await readPriorReportText(fakeFile('a.pdf', 'application/pdf', ''), async () => ({
        text: 'first pages',
        truncated: true,
      }));
      expect(result.truncated).toBe(true);
    });

    it('reads a .txt file directly, never calls the extractor, and normalises line endings', async () => {
      const result = await readPriorReportText(
        fakeFile('synthetic.txt', 'text/plain', 'MR brain 2024\r\nNo acute finding.\r\n'),
        async () => {
          throw new Error('must not call the endpoint for .txt');
        }
      );
      expect(result.text).toBe('MR brain 2024\nNo acute finding.');
      expect(result.truncated).toBe(false);
    });

    it('refuses a type it cannot read', async () => {
      await expect(readPriorReportText(fakeFile('a.docx', '', 'x'), async () => ({}))).rejects.toMatchObject({
        name: 'PriorReportError',
        code: 'unsupported',
      });
    });

    it('refuses a file over 10 MB before reading it', async () => {
      await expect(
        readPriorReportText(fakeFile('a.txt', 'text/plain', 'x', PRIOR_MAX_BYTES + 1), async () => ({}))
      ).rejects.toMatchObject({ code: 'too_large', message: expect.stringMatching(/10 MB/) });
    });

    it('refuses an empty text file, and a PDF with no text', async () => {
      await expect(readPriorReportText(fakeFile('a.txt', 'text/plain', '   '), async () => ({}))).rejects.toMatchObject({
        code: 'empty',
      });
      await expect(
        readPriorReportText(fakeFile('a.pdf', 'application/pdf', ''), async () => ({ text: '  ' }))
      ).rejects.toMatchObject({ code: 'no_text_layer' });
    });

    it('caps a text file at 200,000 characters', async () => {
      expect(PRIOR_MAX_TEXT_CHARS).toBe(200000);
      const ok = await readPriorReportText(
        fakeFile('ok.txt', 'text/plain', 'a'.repeat(PRIOR_MAX_TEXT_CHARS)),
        async () => ({})
      );
      expect(ok.text).toHaveLength(PRIOR_MAX_TEXT_CHARS);
      await expect(
        readPriorReportText(fakeFile('long.txt', 'text/plain', 'a'.repeat(PRIOR_MAX_TEXT_CHARS + 1)), async () => ({}))
      ).rejects.toMatchObject({ code: 'too_long_text', message: expect.stringMatching(/200,000 characters/) });
    });
  });

  describe('server errors become messages', () => {
    const pdf = fakeFile('a.pdf', 'application/pdf', '%PDF-');
    const failWith = (status?: number, code?: string) =>
      readPriorReportText(pdf, async () => {
        throw priorReportErrorFor(status, code);
      });

    it.each([
      [413, 'too_large', /too large/],
      [413, 'too_many_pages', /too many pages/],
      [422, 'no_text_layer', /scanned image/],
      [422, 'encrypted', /password/],
      [422, 'not_pdf', /not a PDF/],
      [422, 'invalid_pdf', /could not be read/],
      [504, 'timeout', /too long/],
      [429, 'busy', /busy/],
    ])('%i %s', async (status, code, message) => {
      await expect(failWith(status, code)).rejects.toMatchObject({ status, message: expect.stringMatching(message) });
    });

    it('decides by status when the server sent no (or an unknown) code', async () => {
      await expect(failWith(422)).rejects.toMatchObject({ message: expect.stringMatching(/could not be read/) });
      await expect(failWith(413)).rejects.toMatchObject({ code: 'too_large' });
      await expect(failWith(504)).rejects.toMatchObject({ code: 'timeout' });
      await expect(failWith(429)).rejects.toMatchObject({ code: 'busy' });
      await expect(failWith(422, 'something_new')).rejects.toMatchObject({ code: 'invalid_pdf' });
    });

    it('has a message for anything else', () => {
      const error = priorReportErrorFor(500);
      expect(error).toBeInstanceOf(PriorReportError);
      expect(error.message).toBe('The prior report could not be read.');
    });
  });

  describe('label', () => {
    it('is neutral: a number and a character count, never the text or a file name', () => {
      const label = priorReportLabel(0, 'DOE^JANE CT chest 2025\nStable.');
      expect(label).toEqual({ title: 'Prior report 1', detail: '30 characters' });
      expect(JSON.stringify(label)).not.toMatch(/DOE|JANE|CT chest/);
    });

    it('formats large counts and empty text', () => {
      expect(priorReportLabel(2, 'x'.repeat(12345))).toEqual({ title: 'Prior report 3', detail: '12,345 characters' });
      expect(priorReportLabel(0, '')).toEqual({ title: 'Prior report 1', detail: '0 characters' });
    });
  });
});

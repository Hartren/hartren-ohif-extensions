import { STATUS_AFTER, hasLetterContent, isStatusLine, normaliseLetterStatus, stripHiddenLetterNodes, stripStatusLines } from '../../src/reporting/letter';

describe('letter status', () => {
  it.each([
    ['Draft', 'Draft'],
    ['draft', 'Draft'],
    ['Preliminary', 'Preliminary'],
    ['PRELIM', 'Preliminary'],
    ['Signed', 'Signed'],
    [' signed ', 'Signed'],
  ])('reads "%s" as %s', (raw, expected) => {
    expect(normaliseLetterStatus(raw)).toBe(expected);
  });

  it.each([[''], [null], [undefined], ['Final'], [42]])('reads %p as no letter', raw => {
    expect(normaliseLetterStatus(raw)).toBeNull();
  });

  it('maps each save action to the status it leaves', () => {
    expect(STATUS_AFTER).toEqual({ SaveDraft: 'Draft', Prelim: 'Preliminary', Sign: 'Signed' });
  });
});

describe('status lines', () => {
  it('recognises the two lines the server adds', () => {
    expect(isStatusLine('PRELIMINARY')).toBe(true);
    expect(isStatusLine('  PRELIMINARY \n')).toBe(true);
    expect(isStatusLine('Electronically signed by Dr A. Reader on 2026-10-14 10:00 UTC.')).toBe(true);
    expect(isStatusLine('Electronically signed by Dr A on 2026-10-14 10:00 UTC')).toBe(true);
  });

  it('does not take report text for a status line', () => {
    expect(isStatusLine('PRELIMINARY read of the chest')).toBe(false);
    expect(isStatusLine('Signed by the technologist')).toBe(false);
    expect(isStatusLine('')).toBe(false);
  });

  describe('stripStatusLines', () => {
    it('removes the line at the end of a preliminary letter', () => {
      expect(stripStatusLines('<div><p>Text</p></div><p>PRELIMINARY</p>')).toBe('<div><p>Text</p></div>');
    });

    it('removes a signature line', () => {
      const html = '<div>Text</div><p>Electronically signed by Dr A on 2026-10-14 10:00 UTC.</p>';
      expect(stripStatusLines(html)).toBe('<div>Text</div>');
    });

    it('removes every stacked line, whatever sits between them', () => {
      const html = '<div>Text</div><p>PRELIMINARY</p>\n<p>PRELIMINARY</p><p>Electronically signed by X on d UTC.</p>\n';
      expect(stripStatusLines(html)).toBe('<div>Text</div>');
    });

    it('leaves the same words inside the report text alone', () => {
      const html = '<div><p>PRELIMINARY</p><p>More text</p></div>';
      expect(stripStatusLines(html)).toBe(html);
    });

    it('only removes lines at the very end', () => {
      expect(stripStatusLines('<p>PRELIMINARY</p><div>Text</div>')).toBe('<p>PRELIMINARY</p><div>Text</div>');
    });

    it('keeps a letter without a status line as it is, and handles nothing', () => {
      expect(stripStatusLines('<div>Text</div>')).toBe('<div>Text</div>');
      expect(stripStatusLines('')).toBe('');
    });
  });
});

describe('hasLetterContent', () => {
  it('is false for nothing and for empty markup', () => {
    expect(hasLetterContent('')).toBe(false);
    expect(hasLetterContent('<div><section></section></div>')).toBe(false);
    expect(hasLetterContent('<p>  </p>')).toBe(false);
  });

  it('is true for text, or for a control or image', () => {
    expect(hasLetterContent('<p>Text</p>')).toBe(true);
    expect(hasLetterContent('<div><input type="text"></div>')).toBe(true);
    expect(hasLetterContent('<img src="data:image/png;base64,AAAA">')).toBe(true);
  });
});

describe('stripHiddenLetterNodes', () => {
  const INSTRUCTION = 'SYNTHETIC_INSTRUCTION_DO_NOT_PRINT';

  it('removes instruction, template and measurement guides and keeps the findings text', () => {
    const html =
      `<div data-field-name="Findings">` +
      `<div data-generative><p>Liver is normal.</p></div>` +
      `<div data-personalize>${INSTRUCTION}</div>` +
      `<div data-template>Original field template</div>` +
      `<div data-measurments>old typo helper</div>` +
      `<div data-measurements>measurement helper</div>` +
      `</div>`;
    const out = stripHiddenLetterNodes(html);
    expect(out).toContain('Liver is normal.');
    expect(out).not.toContain(INSTRUCTION);
    expect(out).not.toContain('Original field template');
    expect(out).not.toContain('old typo helper');
    expect(out).not.toContain('measurement helper');
    expect(out).not.toMatch(/data-personalize|data-template|data-measurments|data-measurements/);
  });

  it('returns an empty string for nothing, and leaves a letter without guides alone', () => {
    expect(stripHiddenLetterNodes('')).toBe('');
    expect(stripHiddenLetterNodes('<div><p>Liver is normal.</p></div>')).toBe('<div><p>Liver is normal.</p></div>');
  });
});

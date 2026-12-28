import { resolveHartrenConfig, resolveSuggestions } from '../../src/sdk/hartrenConfig';

describe('configurable Assistant suggestions and formatting toolbar', () => {
  const win = (hartren: Record<string, unknown>) => ({ location: { search: '' }, config: { hartren } });

  it('defaults to no suggestions and a shown formatting toolbar', () => {
    const resolved = resolveHartrenConfig(win({}));
    expect(resolved.reporting.suggestions).toEqual([]);
    expect(resolved.reporting.showFormattingToolbar).toBe(true);
  });

  it('reads suggestions and showFormattingToolbar from window.config.hartren.reporting', () => {
    const resolved = resolveHartrenConfig(
      win({ reporting: { suggestions: ['No acute finding', ' Generate report '], showFormattingToolbar: true } })
    );
    expect(resolved.reporting.suggestions).toEqual(['No acute finding', 'Generate report']);
    expect(resolved.reporting.showFormattingToolbar).toBe(true);
  });

  it('also reads the top-level window.config.hartren aliases; nested reporting wins', () => {
    expect(resolveHartrenConfig(win({ suggestions: ['Top'], showFormattingToolbar: true })).reporting).toMatchObject({
      suggestions: ['Top'],
      showFormattingToolbar: true,
    });
    expect(
      resolveHartrenConfig(win({ suggestions: ['Top'], reporting: { suggestions: ['Nested'] } })).reporting.suggestions
    ).toEqual(['Nested']);
  });

  it('drops non-strings, blanks and repeats, and ignores a non-array', () => {
    expect(resolveSuggestions(['a', '', '  ', 'a', 3, null, 'b'])).toEqual(['a', 'b']);
    expect(resolveSuggestions('a')).toEqual([]);
    expect(resolveSuggestions(undefined)).toEqual([]);
  });

  it('hides the toolbar only for an explicit false, nested or top-level', () => {
    expect(resolveHartrenConfig(win({ showFormattingToolbar: 'yes' })).reporting.showFormattingToolbar).toBe(true);
    expect(resolveHartrenConfig(win({ showFormattingToolbar: false })).reporting.showFormattingToolbar).toBe(false);
    expect(resolveHartrenConfig(win({ reporting: { showFormattingToolbar: false } })).reporting.showFormattingToolbar).toBe(false);
    expect(
      resolveHartrenConfig(win({ showFormattingToolbar: false, reporting: { showFormattingToolbar: true } })).reporting.showFormattingToolbar
    ).toBe(true);
  });
});

describe('report preview formatting toolbar', () => {
  const fs = require('fs');
  const path = require('path');
  const source = fs.readFileSync(path.join(__dirname, '../../src/reporting/ui/RichEditor.tsx'), 'utf8');

  it('is rendered unless the host sets showFormattingToolbar to false', () => {
    expect(source).toMatch(/resolveHartrenConfig\(\)\.reporting\.showFormattingToolbar && \(/);
    expect(source.indexOf('showFormattingToolbar && (')).toBeLessThan(source.indexOf('role="toolbar"'));
  });
});

describe('suggestions=<JSON array> in the address fragment', () => {
  const frag = (value: string) =>
    '#StudyInstanceUIDs=1.2.3&template=ct-chest&suggestions=' + encodeURIComponent(value);
  const win = (hash: string, hartren: Record<string, unknown> = {}) => ({
    location: { search: '', hash },
    config: { hartren },
  });

  it('a valid JSON array in the fragment is used', () => {
    const resolved = resolveHartrenConfig(win(frag(JSON.stringify(['Phrase one', ' Phrase two ']))));
    expect(resolved.reporting.suggestions).toEqual(['Phrase one', 'Phrase two']);
  });

  it('the fragment wins over window.config.hartren suggestions', () => {
    const resolved = resolveHartrenConfig(
      win(frag(JSON.stringify(['From address'])), { suggestions: ['From config'], reporting: { suggestions: ['Nested'] } })
    );
    expect(resolved.reporting.suggestions).toEqual(['From address']);
  });

  it('malformed JSON, or JSON that is not an array, falls back to window.config.hartren.suggestions', () => {
    expect(resolveHartrenConfig(win(frag('[not json'), { suggestions: ['From config'] })).reporting.suggestions).toEqual([
      'From config',
    ]);
    expect(
      resolveHartrenConfig(win(frag(JSON.stringify({ a: 1 })), { reporting: { suggestions: ['Nested'] } })).reporting
        .suggestions
    ).toEqual(['Nested']);
  });

  it('an explicit empty array hides the chips even when config has some', () => {
    expect(resolveHartrenConfig(win(frag('[]'), { suggestions: ['From config'] })).reporting.suggestions).toEqual([]);
  });

  it('without a fragment value, window.config.hartren.suggestions is used; with neither, none', () => {
    expect(
      resolveHartrenConfig(win('#StudyInstanceUIDs=1.2.3', { suggestions: ['From config'] })).reporting.suggestions
    ).toEqual(['From config']);
    expect(resolveHartrenConfig(win('#StudyInstanceUIDs=1.2.3')).reporting.suggestions).toEqual([]);
  });

  it('drops non-strings, blanks, repeats and over-long entries, and caps the count', () => {
    const long = 'x'.repeat(201);
    const many = Array.from({ length: 20 }, (_, i) => 'Chip ' + i);
    expect(
      resolveHartrenConfig(win(frag(JSON.stringify(['A', 2, '', 'A', null, long, 'B'])))).reporting.suggestions
    ).toEqual(['A', 'B']);
    expect(resolveHartrenConfig(win(frag(JSON.stringify(many)))).reporting.suggestions).toHaveLength(12);
  });

  it('decodes spaces encoded as + by URLSearchParams', () => {
    const params = new URLSearchParams();
    params.set('suggestions', JSON.stringify(['No acute finding', 'Add image to report']));
    const hash = '#StudyInstanceUIDs=1.2.3&' + params.toString();
    expect(hash).toContain('+');
    expect(resolveHartrenConfig(win(hash)).reporting.suggestions).toEqual(['No acute finding', 'Add image to report']);
    // A literal plus sign is sent as %2B and stays a plus sign.
    expect(resolveHartrenConfig(win(frag(JSON.stringify(['A + B'])))).reporting.suggestions).toEqual(['A + B']);
  });
});

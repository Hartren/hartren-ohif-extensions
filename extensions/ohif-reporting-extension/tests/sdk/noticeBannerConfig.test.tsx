import { resolveHartrenConfig } from '../../src/sdk/hartrenConfig';

describe('optional noticeBanner config', () => {
  it('defaults to undefined in normal and playground modes', () => {
    const normal = resolveHartrenConfig({ location: { search: '' }, config: {} });
    expect(normal.noticeBanner).toBeUndefined();

    const playground = resolveHartrenConfig({
      location: { search: '?playground=1' },
      config: { hartren: { preset: 'playground' } },
    });
    expect(playground.noticeBanner).toBeUndefined();
  });

  it('returns the configured noticeBanner string from the top level or reporting config', () => {
    const top = resolveHartrenConfig({
      location: { search: '' },
      config: { hartren: { noticeBanner: 'Scheduled maintenance tonight.' } },
    });
    expect(top.noticeBanner).toBe('Scheduled maintenance tonight.');

    const nested = resolveHartrenConfig({
      location: { search: '' },
      config: { hartren: { reporting: { noticeBanner: '  Please review before signing.  ' } } },
    });
    expect(nested.noticeBanner).toBe('Please review before signing.');

    const legacy = resolveHartrenConfig({
      location: { search: '' },
      config: { reporting: { noticeBanner: 'Host notice.' } },
    });
    expect(legacy.noticeBanner).toBe('Host notice.');
  });

  it('renders nothing for an omitted, empty, or whitespace-only noticeBanner', () => {
    expect(resolveHartrenConfig({ location: { search: '' }, config: { hartren: {} } }).noticeBanner).toBeUndefined();
    expect(
      resolveHartrenConfig({ location: { search: '' }, config: { hartren: { noticeBanner: '' } } }).noticeBanner
    ).toBeUndefined();
    expect(
      resolveHartrenConfig({ location: { search: '' }, config: { hartren: { noticeBanner: '   ' } } }).noticeBanner
    ).toBeUndefined();
    expect(
      resolveHartrenConfig({
        location: { search: '' },
        config: { hartren: { noticeBanner: '  ', reporting: { noticeBanner: 'Nested notice.' } } },
      }).noticeBanner
    ).toBeUndefined();
  });

  it('does not activate a banner from ?demo=1 alone', () => {
    const flagged = resolveHartrenConfig({
      location: { search: '?demo=1' },
      config: {},
    });
    expect(flagged.noticeBanner).toBeUndefined();

    const playgroundFlagged = resolveHartrenConfig({
      location: { search: '?demo=1&playground=1' },
      config: { hartren: { preset: 'playground' } },
    });
    expect(playgroundFlagged.noticeBanner).toBeUndefined();
  });
});

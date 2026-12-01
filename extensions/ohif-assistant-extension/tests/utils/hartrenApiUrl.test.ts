import { resolveHartrenApiUrl, resolveHartrenReportApiUrl } from '../../src/utils/hartrenApiUrl';

describe('resolveHartrenApiUrl', () => {
  it('trims trailing slashes on hartrenApiUrl', () => {
    expect(resolveHartrenApiUrl({ hartrenApiUrl: 'https://api.hartren.com/api/' })).toBe(
      'https://api.hartren.com/api'
    );
  });

  it('falls back to hartren.apiUrl when hartrenApiUrl is unset', () => {
    expect(resolveHartrenApiUrl({ hartren: { apiUrl: 'https://sign-in.example/api/' } })).toBe(
      'https://sign-in.example/api'
    );
  });

  it('prefers hartrenApiUrl over hartren.apiUrl', () => {
    expect(
      resolveHartrenApiUrl({
        hartrenApiUrl: 'https://api.hartren.com/api/',
        hartren: { apiUrl: 'https://sign-in.example/api' },
      })
    ).toBe('https://api.hartren.com/api');
  });
});

describe('defaults', () => {
  it('never returns an empty base: with no keys it is the Hartren API', () => {
    expect(resolveHartrenApiUrl({})).toBe('https://api.hartren.com/api');
    expect(resolveHartrenApiUrl(undefined)).toBe('https://api.hartren.com/api');
    expect(resolveHartrenApiUrl({ hartrenApiUrl: '  ', hartren: { apiUrl: '' } })).toBe('https://api.hartren.com/api');
    expect(resolveHartrenReportApiUrl({})).toBe('https://api.hartren.com/api');
  });

  it('lets each explicit key win', () => {
    expect(resolveHartrenReportApiUrl({ ohifBaseUrl: 'https://r.example/api', hartrenApiUrl: 'https://a.example/api' })).toBe('https://r.example/api');
    expect(resolveHartrenApiUrl({ hartrenApiUrl: 'https://a.example/api', hartren: { apiUrl: 'https://b.example/api' } })).toBe('https://a.example/api');
    expect(resolveHartrenApiUrl({ hartren: { apiUrl: 'https://b.example/api' } })).toBe('https://b.example/api');
  });
});

describe('resolveHartrenReportApiUrl', () => {
  it('prefers ohifBaseUrl, then hartrenApiUrl, then hartren.apiUrl', () => {
    expect(
      resolveHartrenReportApiUrl({
        ohifBaseUrl: 'https://reports.example/api/',
        hartrenApiUrl: 'https://api.hartren.com/api',
      })
    ).toBe('https://reports.example/api');
    expect(
      resolveHartrenReportApiUrl({
        hartrenApiUrl: 'https://api.hartren.com/api',
      })
    ).toBe('https://api.hartren.com/api');
    expect(resolveHartrenReportApiUrl({ hartren: { apiUrl: 'https://sign-in.example/api' } })).toBe(
      'https://sign-in.example/api'
    );
  });
});

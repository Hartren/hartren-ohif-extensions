import { hostOrigins, isTrustedHostMessage } from '../../src/utils/hostOrigins';

describe('hostOrigins', () => {
  it('reads an array or one string, trimmed; nothing by default', () => {
    expect(hostOrigins({})).toEqual([]);
    expect(hostOrigins(undefined)).toEqual([]);
    expect(hostOrigins({ hartrenAuthHostOrigins: ' https://portal.example.org ' })).toEqual(['https://portal.example.org']);
    expect(hostOrigins({ hartrenAuthHostOrigins: ['https://a.example.org', ''] })).toEqual(['https://a.example.org']);
  });
});

describe('isTrustedHostMessage', () => {
  const parent = {};
  const framed = (origins: unknown) => ({ parent, config: { hartrenAuthHostOrigins: origins } });

  it('accepts only the parent window at a listed origin', () => {
    const win = framed(['https://portal.example.org']);
    expect(isTrustedHostMessage({ source: parent, origin: 'https://portal.example.org' } as any, win)).toBe(true);
    expect(isTrustedHostMessage({ source: parent, origin: 'https://other.example.org' } as any, win)).toBe(false);
    expect(isTrustedHostMessage({ source: {}, origin: 'https://portal.example.org' } as any, win)).toBe(false);
  });

  it('ignores every message when no origin is listed, and when the viewer is not framed', () => {
    expect(isTrustedHostMessage({ source: parent, origin: 'https://portal.example.org' } as any, framed(undefined))).toBe(false);
    const top: any = { config: { hartrenAuthHostOrigins: ['https://portal.example.org'] } };
    top.parent = top;
    expect(isTrustedHostMessage({ source: top, origin: 'https://portal.example.org' } as any, top)).toBe(false);
  });
});

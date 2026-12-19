import { downloadBlob, revokeLater, DOWNLOAD_REVOKE_MS } from '../../src/reporting/downloadFile';

const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

type Clicked = { href: string; download: string; target: string; connected: boolean };

function captureClicks(): Clicked[] {
  const clicks: Clicked[] = [];
  jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    clicks.push({
      href: this.getAttribute('href') ?? '',
      download: this.getAttribute('download') ?? '',
      target: this.getAttribute('target') ?? '',
      connected: this.isConnected,
    });
  });
  return clicks;
}

beforeEach(() => {
  jest.useFakeTimers();
  if (typeof URL.createObjectURL !== 'function') {
    URL.createObjectURL = () => 'blob:test';
  }
  if (typeof URL.revokeObjectURL !== 'function') {
    URL.revokeObjectURL = () => undefined;
  }
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('downloadBlob', () => {
  it.each([
    ['csv', 'text/csv;charset=utf-8'],
    ['json', 'application/json;charset=utf-8'],
  ])('downloads the %s blob through an <a download> in this page, with no target and no new tab', (_fmt, type) => {
    const clicks = captureClicks();
    const create = jest.spyOn(URL, 'createObjectURL').mockReturnValue('blob:file');
    const open = jest.spyOn(window, 'open').mockImplementation(() => null);
    const blob = new Blob(['x'], { type });

    expect(downloadBlob(blob, `Report-2026-12-07-1530.${_fmt}`)).toBe('downloaded');

    expect(create).toHaveBeenCalledWith(blob);
    expect(clicks).toEqual([
      { href: 'blob:file', download: `Report-2026-12-07-1530.${_fmt}`, target: '', connected: true },
    ]);
    expect(open).not.toHaveBeenCalled();
    expect(document.querySelector('a')).toBeNull();
  });

  it('clicks synchronously, so the click still runs inside the tap that picked CSV or JSON', () => {
    const clicks = captureClicks();
    downloadBlob(new Blob(['x'], { type: 'text/csv;charset=utf-8' }), 'Report.csv');
    // No timers and no microtasks have run yet.
    expect(clicks).toHaveLength(1);
  });

  it('does not use the share sheet, so nothing is awaited before the download', () => {
    captureClicks();
    const share = jest.fn();
    Object.defineProperty(navigator, 'userAgent', { value: IPHONE_UA, configurable: true });
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
    downloadBlob(new Blob(['x'], { type: 'text/csv;charset=utf-8' }), 'Report.csv');
    expect(share).not.toHaveBeenCalled();
  });

  it('keeps the blob URL for 60 s after the click, then revokes it', () => {
    captureClicks();
    jest.spyOn(URL, 'createObjectURL').mockReturnValue('blob:late');
    const revoke = jest.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    downloadBlob(new Blob(['x'], { type: 'text/csv;charset=utf-8' }), 'Report.csv');
    jest.advanceTimersByTime(DOWNLOAD_REVOKE_MS - 1);
    expect(revoke).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(revoke).toHaveBeenCalledTimes(1);
    expect(revoke).toHaveBeenCalledWith('blob:late');
  });

  it('removes the temporary link even when the click throws', () => {
    jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => downloadBlob(new Blob(['x']), 'Report.csv')).toThrow('blocked');
    expect(document.querySelector('a')).toBeNull();
  });
});

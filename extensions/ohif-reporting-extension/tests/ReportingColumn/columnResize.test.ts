import fs from 'fs';
import path from 'path';
import {
  DOCKED_DEFAULT_WIDTH,
  DOCKED_MIN_WIDTH,
  clampDockedWidth,
  maxDockedWidth,
  readDockedWidth,
  widthAfterKey,
  writeDockedWidth,
} from '../../src/ReportingColumn/columnResize';

describe('docked Reporting column width', () => {
  it('keeps a width between the minimum and the maximum', () => {
    expect(clampDockedWidth(500, 1600)).toBe(500);
    expect(clampDockedWidth(100, 1600)).toBe(DOCKED_MIN_WIDTH);
    expect(clampDockedWidth(1500, 1600)).toBe(maxDockedWidth(1600));
    expect(clampDockedWidth(Number.NaN, 1600)).toBe(DOCKED_DEFAULT_WIDTH);
  });

  it('never takes more than 60% of the stage, and leaves the image a usable width', () => {
    expect(maxDockedWidth(1600)).toBe(960);
    // 60% of 1000 is 600, and 1000 - 320 leaves 680: the share wins.
    expect(maxDockedWidth(1000)).toBe(600);
    // On a small stage the image width wins, but never below the minimum.
    expect(maxDockedWidth(700)).toBe(380);
    expect(maxDockedWidth(500)).toBe(DOCKED_MIN_WIDTH);
  });

  it('ArrowLeft widens, ArrowRight narrows, Home and End go to the limits; other keys do nothing', () => {
    expect(widthAfterKey('ArrowLeft', 440, 1600)).toBe(456);
    expect(widthAfterKey('ArrowRight', 440, 1600)).toBe(424);
    expect(widthAfterKey('ArrowRight', DOCKED_MIN_WIDTH, 1600)).toBe(DOCKED_MIN_WIDTH);
    expect(widthAfterKey('Home', 700, 1600)).toBe(DOCKED_MIN_WIDTH);
    expect(widthAfterKey('End', 440, 1600)).toBe(960);
    expect(widthAfterKey('Enter', 440, 1600)).toBeNull();
  });

  it('remembers the chosen width in this browser and ignores bad values', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    };
    expect(readDockedWidth(storage)).toBeNull();
    writeDockedWidth(512.4, storage);
    expect(readDockedWidth(storage)).toBe(512);
    writeDockedWidth(null, storage);
    expect(readDockedWidth(storage)).toBeNull();
    store.set('hartren.reporting.dockedWidth', 'wide');
    expect(readDockedWidth(storage)).toBeNull();
  });
});

describe('resize handle styles', () => {
  const css = fs.readFileSync(path.join(__dirname, '../../src/ReportingColumn/ReportingColumn.css'), 'utf8');

  it('applies the chosen width only through the docked flex-basis, keeping the 440px default', () => {
    expect(css).toMatch(/\.rpt-column\[data-mode='docked'\] \{[^}]*flex: 0 0 440px;[^}]*flex-basis: var\(--rpt-docked-width, 440px\);/);
  });

  it('hides the handle on a narrow stage and on phones, where the docked column covers the stage', () => {
    const narrow = css.indexOf("@container rpt-stage (max-width: 733px) {\n  .rpt-resize");
    expect(narrow).toBeGreaterThan(-1);
    expect(css).toMatch(/html\.rpt-compact \.rpt-resize \{\s*display: none;/);
  });
});

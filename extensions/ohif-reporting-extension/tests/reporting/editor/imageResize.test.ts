import { CORNERS, MIN_IMAGE_WIDTH, cornerPositions, resizedWidth } from '../../../src/reporting/editor/imageResize';

describe('image resize geometry', () => {
  it('puts a handle on each corner, centred, inside the scrolled wrapper', () => {
    const at = cornerPositions({ left: 110, top: 220, right: 310, bottom: 320 }, { left: 10, top: 20, right: 900, bottom: 900 }, { left: 5, top: 50 });
    expect(at).toEqual({
      nw: { left: 99, top: 244 },
      ne: { left: 299, top: 244 },
      sw: { left: 99, top: 344 },
      se: { left: 299, top: 344 },
    });
    expect(CORNERS).toEqual(['nw', 'ne', 'sw', 'se']);
  });

  it('grows from a right corner dragged right and a left corner dragged left', () => {
    expect(resizedWidth('se', 200, 50, 800)).toBe(250);
    expect(resizedWidth('ne', 200, 50, 800)).toBe(250);
    expect(resizedWidth('nw', 200, -50, 800)).toBe(250);
    expect(resizedWidth('sw', 200, 50, 800)).toBe(150);
  });

  it('stays between the smallest width and the page', () => {
    expect(resizedWidth('se', 200, -1000, 800)).toBe(MIN_IMAGE_WIDTH);
    expect(resizedWidth('se', 200, 5000, 800)).toBe(800);
  });
});

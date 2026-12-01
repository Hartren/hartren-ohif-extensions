/**
 * Viewport selection and post-await re-checks for auto Key image capture.
 */
import { captureMeasurementImage } from '../../../src/reporting/assistant/captureMeasurementImage';

const PICTURE_A = 'data:image/jpeg;base64,/9j/AAAA';
const PICTURE_B = 'data:image/jpeg;base64,/9j/BBBB';
const SOP = 'sop-112';
const IMAGE_A = `wadors:example/${SOP}`;
const IMAGE_B = 'wadors:example/sop-other';

function canvasWith(dataUrl: string) {
  const canvas = document.createElement('canvas');
  canvas.width = 8;
  canvas.height = 8;
  (canvas as any).toDataURL = jest.fn(() => dataUrl);
  return canvas;
}

function viewport(imageId: string | (() => string), dataUrl: string) {
  return {
    canvas: canvasWith(dataUrl),
    element: document.createElement('div'),
    getActors: () => [{ uid: 'a' }],
    getCurrentImageId: typeof imageId === 'function' ? imageId : () => imageId,
  };
}

function services(viewports: Record<string, any>, extra: Record<string, any> = {}) {
  return {
    services: {
      viewportGridService: {
        getState: () => ({
          activeViewportId: Object.keys(viewports)[0],
          viewports: Object.fromEntries(Object.keys(viewports).map(id => [id, { viewportId: id }])),
        }),
      },
      cornerstoneViewportService: {
        getCornerstoneViewport: (id: string) => viewports[id],
      },
      displaySetService: {
        getDisplaySetsForSeries: () => [
          { instances: [{ SOPInstanceUID: SOP, imageId: IMAGE_A }] },
        ],
      },
      cineService: { getState: () => ({ cines: {} }) },
      ...extra,
    },
  };
}

const measurement = { SOPInstanceUID: SOP, referencedImageId: IMAGE_A, referenceSeriesUID: 'series-1' };

afterEach(() => {
  delete (globalThis as any).cornerstone;
  delete (globalThis as any).cornerstone3D;
});

describe('captureMeasurementImage viewport selection', () => {
  it('captures the viewport that shows the measurement, not a different slice', async () => {
    const result = await captureMeasurementImage(
      services({
        vp1: viewport(IMAGE_B, PICTURE_A),
        vp2: viewport(IMAGE_A, PICTURE_B),
      }),
      measurement
    );
    expect(result).toEqual({ dataUrl: PICTURE_B });
  });

  it('drops a capture if that viewport no longer shows the measurement after the await, and falls back', async () => {
    let current = IMAGE_A;
    const shifting = viewport(() => current, PICTURE_A);
    const stable = viewport(IMAGE_A, PICTURE_B);
    const original = shifting.canvas.toDataURL as jest.Mock;
    original.mockImplementation(() => {
      current = IMAGE_B; // scroll or a prior, after the canvas was read
      return PICTURE_A;
    });

    const result = await captureMeasurementImage(
      services({ vp1: shifting, vp2: stable }),
      measurement
    );
    expect(result).toEqual({ dataUrl: PICTURE_B });
  });

  it('returns null if the session study no longer matches the study on screen after the capture', async () => {
    let onScreen = 'study-A';
    const vp = viewport(IMAGE_A, PICTURE_A);
    (vp.canvas.toDataURL as jest.Mock).mockImplementation(() => {
      onScreen = 'study-B';
      return PICTURE_A;
    });
    const result = await captureMeasurementImage(
      services(
        { vp1: vp },
        {
          ohifAssistantService: {
            getSessionStudy: () => 'study-A',
            getClientId: () => onScreen,
          },
        }
      ),
      measurement
    );
    expect(result).toBeNull();
  });

  it('falls back to loadImageToCanvas when no viewport shows the measurement', async () => {
    const load = jest.fn(async ({ canvas, imageId }) => {
      expect(imageId).toBe(IMAGE_A);
      canvas.width = 8;
      canvas.height = 8;
      canvas.toDataURL = () => PICTURE_B;
    });
    (globalThis as any).cornerstone = { utilities: { loadImageToCanvas: load } };

    const result = await captureMeasurementImage(services({ vp1: viewport(IMAGE_B, PICTURE_A) }), measurement);
    expect(load).toHaveBeenCalled();
    expect(result).toEqual({ dataUrl: PICTURE_B });
  });
});

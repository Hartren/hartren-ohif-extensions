/**
 * The Assistant's "add image" command (includeImageInReport): the active viewport's canvas becomes
 * one Image item, shown under Key images. The overlay with patient details is never read.
 */
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { readFileSync } from 'fs';
import { join } from 'path';
import React from 'react';
import { ReportApiError } from '../../../src/reporting/api/ReportApiError';
import { activeViewportImageAvailability, captureActiveViewport } from '../../../src/reporting/assistant/captureViewport';
import { ADD_IMAGE_ANSWERS, createAssistantCommands } from '../../../src/reporting/assistant/commands';
import { autoKeyImageId, keyImageIdentity } from '../../../src/reporting/keyImageIdentity';
import { MAX_IMAGE_BYTES, dataUrlBytes } from '../../../src/reporting/imageLimits';
import ReportingDataService from '../../../src/reporting/service/ReportingDataService';
import ReportContent from '../../../src/reporting/ui/ReportContent';
import { items as fixtureItems, rawTemplate } from '../../__fixtures__/templates';
import { resetCineState, utilities as toolsUtilities } from '../../__mocks__/cornerstoneTools';

const PICTURE = 'data:image/jpeg;base64,/9j/AAAA';

function fakeService(overrides: Record<string, any> = {}) {
  return {
    createItem: jest.fn(async (input: any) => ({ itemID: 'N1', ...input })),
    getSession: jest.fn(() => ({ sessionId: 's1', reportId: 'r1' })),
    isLocked: jest.fn(() => false),
    ...overrides,
  } as any;
}

const run = (service: any, capture?: () => any) =>
  createAssistantCommands(service, { captureActiveViewport: capture }).includeImageInReport.commandFn();

function spyConsole() {
  return (['log', 'info', 'debug', 'warn', 'error', 'trace'] as const).map(method =>
    jest.spyOn(console, method).mockImplementation(() => undefined)
  );
}

afterEach(() => {
  resetCineState();
  jest.restoreAllMocks();
  cleanup();
  document.body.innerHTML = '';
});

describe('includeImageInReport command', () => {
  it('creates one Image item from the capture, flagged as from the assistant, and answers in a short sentence', async () => {
    const service = fakeService();
    const answer = await run(service, () => ({ kind: 'image', dataUrl: PICTURE }));
    expect(service.createItem).toHaveBeenCalledTimes(1);
    expect(service.createItem).toHaveBeenCalledWith({ itemType: 'Image', itemText: PICTURE }, { fromAssistant: true });
    expect(answer).toBe(ADD_IMAGE_ANSWERS.added);
    expect(answer).not.toContain('data:');
    expect(answer).not.toContain('N1');
  });

  it.each([
    ['nothing captured', () => ({ kind: 'none' })],
    ['a null capture', () => null],
    ['an undefined capture', () => undefined],
    ['an empty data URL', () => ({ kind: 'image', dataUrl: '' })],
  ])('%s writes nothing', async (_label, capture) => {
    const service = fakeService();
    expect(await run(service, capture as any)).toBe(ADD_IMAGE_ANSWERS.none);
    expect(service.createItem).not.toHaveBeenCalled();
  });

  it('without a capture function it writes nothing', async () => {
    const service = fakeService();
    expect(await run(service, undefined)).toBe(ADD_IMAGE_ANSWERS.none);
    expect(service.createItem).not.toHaveBeenCalled();
  });

  it('a playing cine or video is refused', async () => {
    const service = fakeService();
    expect(await run(service, () => ({ kind: 'playing' }))).toBe(ADD_IMAGE_ANSWERS.playing);
    expect(service.createItem).not.toHaveBeenCalled();
  });

  it('a capture that throws answers in words and does not throw', async () => {
    const service = fakeService();
    const consoleSpies = spyConsole();
    await expect(
      run(service, () => {
        throw new Error(`boom ${PICTURE}`);
      })
    ).resolves.toBe(ADD_IMAGE_ANSWERS.captureFailed);
    expect(service.createItem).not.toHaveBeenCalled();
    consoleSpies.forEach(spy => expect(spy).not.toHaveBeenCalled());
  });

  it('a failed save answers in words, does not throw, and repeats nothing that was sent', async () => {
    const service = fakeService({
      createItem: jest.fn(async () => {
        throw new Error(`Server said no to ${PICTURE}`);
      }),
    });
    const consoleSpies = spyConsole();
    const answer = await run(service, () => ({ kind: 'image', dataUrl: PICTURE }));
    expect(answer).toBe(ADD_IMAGE_ANSWERS.saveFailed);
    expect(answer).not.toContain('data:');
    consoleSpies.forEach(spy => expect(spy).not.toHaveBeenCalled());
  });

  it('a save refused because the report was signed elsewhere says so', async () => {
    let locked = false;
    const service = fakeService({
      isLocked: jest.fn(() => locked),
      createItem: jest.fn(async () => {
        locked = true;
        throw new ReportApiError('A signed report cannot be changed.', 409, 'This report is signed', []);
      }),
    });
    expect(await run(service, () => ({ kind: 'image', dataUrl: PICTURE }))).toBe(ADD_IMAGE_ANSWERS.signed);
  });

  it('without a session it writes nothing and does not capture', async () => {
    const service = fakeService({ getSession: jest.fn(() => null) });
    const capture = jest.fn(() => ({ kind: 'image', dataUrl: PICTURE }));
    expect(await run(service, capture)).toBe(ADD_IMAGE_ANSWERS.noSession);
    expect(capture).not.toHaveBeenCalled();
    expect(service.createItem).not.toHaveBeenCalled();
  });

  it('on a signed report it writes nothing and does not capture', async () => {
    const service = fakeService({ isLocked: jest.fn(() => true) });
    const capture = jest.fn(() => ({ kind: 'image', dataUrl: PICTURE }));
    expect(await run(service, capture)).toBe(ADD_IMAGE_ANSWERS.signed);
    expect(capture).not.toHaveBeenCalled();
    expect(service.createItem).not.toHaveBeenCalled();
  });

  it('a capture over the shared 10 MB cap is refused; one at the cap is taken', async () => {
    const encoded = (bytes: number) => 'data:image/jpeg;base64,' + 'A'.repeat(Math.ceil(bytes / 3) * 4);
    const over = encoded(MAX_IMAGE_BYTES + 3);
    expect(dataUrlBytes(over)).toBeGreaterThan(MAX_IMAGE_BYTES);
    const service = fakeService();
    expect(await run(service, () => ({ kind: 'image', dataUrl: over }))).toBe(ADD_IMAGE_ANSWERS.tooLarge);
    expect(service.createItem).not.toHaveBeenCalled();

    const atCap = encoded(MAX_IMAGE_BYTES - 1);
    expect(dataUrlBytes(atCap)).toBeLessThanOrEqual(MAX_IMAGE_BYTES);
    expect(await run(service, () => ({ kind: 'image', dataUrl: atCap }))).toBe(ADD_IMAGE_ANSWERS.added);
  });

  it('the too-large answer states the cap from MAX_IMAGE_BYTES', () => {
    expect(ADD_IMAGE_ANSWERS.tooLarge).toContain(`${MAX_IMAGE_BYTES / (1024 * 1024)} MB`);
  });

  it('dataUrlBytes counts the decoded bytes, padding included', () => {
    expect(dataUrlBytes('data:image/png;base64,AAAA')).toBe(3);
    expect(dataUrlBytes('data:image/png;base64,AAA=')).toBe(2);
    expect(dataUrlBytes('data:image/png;base64,AA==')).toBe(1);
  });
});

describe('captureActiveViewport (canvas, no overlays)', () => {
  /** A viewport as OHIF draws it: the cornerstone canvas, with the patient overlay as DOM on top. */
  function viewportDom() {
    const element = document.createElement('div');
    element.className = 'cornerstone-viewport-element';
    element.setAttribute('data-viewport-uid', 'vp1');
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 48;
    const toDataURL = jest.fn(() => PICTURE);
    (canvas as any).toDataURL = toDataURL;
    const overlay = document.createElement('div');
    overlay.className = 'viewport-overlay';
    overlay.textContent = 'DOE^JANE MRN 0000 DOB 19000101';
    element.append(canvas, overlay);
    document.body.append(element);

    const overlayReads: string[] = [];
    for (const prop of ['textContent', 'innerText', 'innerHTML', 'outerHTML']) {
      Object.defineProperty(overlay, prop, {
        get() {
          overlayReads.push(prop);
          return '';
        },
      });
    }
    return { element, canvas, toDataURL, overlayReads };
  }

  function services(viewport: any, extra: Record<string, any> = {}) {
    return {
      services: {
        viewportGridService: { getState: () => ({ activeViewportId: 'vp1' }) },
        cornerstoneViewportService: { getCornerstoneViewport: jest.fn(() => viewport) },
        cineService: { getState: () => ({ cines: {} }) },
        ...extra,
      },
    };
  }

  it("reads the viewport's canvas, never the overlay DOM, and logs nothing", async () => {
    const { element, canvas, toDataURL, overlayReads } = viewportDom();
    const consoleSpies = spyConsole();
    const documentQueries = [
      jest.spyOn(Document.prototype, 'querySelector'),
      jest.spyOn(Document.prototype, 'querySelectorAll'),
      jest.spyOn(Document.prototype, 'getElementById'),
    ];
    const elementQuery = jest.spyOn(Element.prototype, 'querySelector');
    const elementQueryAll = jest.spyOn(Element.prototype, 'querySelectorAll');

    const result = await captureActiveViewport(services({ element, canvas }));

    expect(result).toEqual({ kind: 'image', dataUrl: PICTURE });
    expect(toDataURL).toHaveBeenCalledWith('image/jpeg', expect.any(Number));
    expect(overlayReads).toEqual([]);
    documentQueries.forEach(spy => expect(spy).not.toHaveBeenCalled());
    expect(elementQueryAll).not.toHaveBeenCalled();
    // The one lookup: the annotation layer, inside the viewport's own element.
    expect(elementQuery.mock.instances).toEqual([element]);
    expect(elementQuery.mock.calls).toEqual([['.viewport-element > svg.svg-layer']]);
    consoleSpies.forEach(spy => expect(spy).not.toHaveBeenCalled());
  });

  it('the capture code uses no html2canvas, no fetch and no logging', () => {
    for (const file of ['captureViewport.ts', 'annotationLayer.ts']) {
      const source = readFileSync(join(__dirname, '../../../src/reporting/assistant', file), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
      expect(source).not.toMatch(/html2canvas|fetch\(|XMLHttpRequest|innerHTML|innerText|textContent|console\.|document\./);
    }
  });

  it('a playing cine is refused without reading the canvas', async () => {
    const { canvas, toDataURL } = viewportDom();
    const result = await captureActiveViewport(
      services({ canvas }, { cineService: { getState: () => ({ cines: { vp1: { isPlaying: true } } }) } })
    );
    expect(result).toEqual({ kind: 'playing' });
    expect(toDataURL).not.toHaveBeenCalled();
  });

  it('a cine started by cineService.playClip only (no setCine) is refused', async () => {
    const { element, canvas, toDataURL } = viewportDom();
    // cornerstone plays the clip, OHIF's cine state still says stopped.
    toolsUtilities.cine.playClip(element);
    const result = await captureActiveViewport(
      services({ element, canvas }, { cineService: { getState: () => ({ cines: { vp1: { isPlaying: false } } }) } })
    );
    expect(result).toEqual({ kind: 'playing' });
    expect(toDataURL).not.toHaveBeenCalled();

    // Stopped again: captured.
    toolsUtilities.cine.stopClip(element);
    expect(await captureActiveViewport(services({ element, canvas }))).toEqual({ kind: 'image', dataUrl: PICTURE });
  });

  it('a still-loading viewport (no actors yet) is refused', async () => {
    const { element, canvas, toDataURL } = viewportDom();
    expect(await captureActiveViewport(services({ element, canvas, getActors: () => [] }))).toEqual({ kind: 'none' });
    expect(toDataURL).not.toHaveBeenCalled();
  });

  it('a loaded viewport with actors is captured, 3D included (no image id needed)', async () => {
    const { element, canvas } = viewportDom();
    const volume3d = { element, canvas, getActors: () => [{ uid: 'volume' }], getCurrentImageId: () => undefined };
    expect(await captureActiveViewport(services(volume3d))).toEqual({ kind: 'image', dataUrl: PICTURE });
  });

  it('a paused video is captured', async () => {
    const { element, canvas, toDataURL } = viewportDom();
    expect(await captureActiveViewport(services({ element, canvas, videoElement: { paused: true } }))).toEqual({
      kind: 'image',
      dataUrl: PICTURE,
    });
    expect(toDataURL).toHaveBeenCalledTimes(1);
  });

  it('a playing video is refused', async () => {
    const { canvas, toDataURL } = viewportDom();
    expect(await captureActiveViewport(services({ canvas, videoElement: { paused: false } }))).toEqual({ kind: 'playing' });
    expect(toDataURL).not.toHaveBeenCalled();
  });

  it.each([
    ['no active viewport', { viewportGridService: { getState: () => ({ activeViewportId: null }) } }, {}],
    ['no cornerstone viewport', {}, null],
    ['no canvas', {}, { canvas: null }],
  ])('%s captures nothing', async (_label, extra, viewport) => {
    expect(await captureActiveViewport(services(viewport, extra as any))).toEqual({ kind: 'none' });
  });

  it('an empty canvas captures nothing', async () => {
    const { canvas, toDataURL } = viewportDom();
    toDataURL.mockReturnValue('data:,');
    expect(await captureActiveViewport(services({ canvas }))).toEqual({ kind: 'none' });
    canvas.width = 0;
    expect(await captureActiveViewport(services({ canvas }))).toEqual({ kind: 'none' });
  });

  it('availability matches capture without reading the canvas', async () => {
    const { element, canvas, toDataURL } = viewportDom();
    expect(activeViewportImageAvailability(services({ element, canvas }))).toBe('image');
    expect(toDataURL).not.toHaveBeenCalled();
    expect(
      activeViewportImageAvailability(
        services({ canvas }, { cineService: { getState: () => ({ cines: { vp1: { isPlaying: true } } }) } })
      )
    ).toBe('playing');
    expect(activeViewportImageAvailability(services({ element, canvas, getActors: () => [] }))).toBe('none');
    expect(
      activeViewportImageAvailability(services({}, { viewportGridService: { getState: () => ({ activeViewportId: null }) } }))
    ).toBe('none');
    expect(toDataURL).not.toHaveBeenCalled();
  });
});

describe('includeImageInReport end to end (service + Report data)', () => {
  it('the captured image shows under Key images in Report data', async () => {
    const api: any = {
      getReport: jest.fn(async () => ({
        reportID: 'r1',
        items: fixtureItems.filter(item => item.itemType !== 'Image').map(item => ({ ...item })),
      })),
      createReport: jest.fn(async () => ({ reportID: 'r1', items: [] })),
      listTemplates: jest.fn(async () => [rawTemplate()]),
      getUserData: jest.fn(async () => ({})),
      createItem: jest.fn(async (_s: string, _r: string, input: any) => ({ itemID: 'CAP1', ...input })),
      updateItem: jest.fn(),
      deleteItem: jest.fn(),
      render: jest.fn(async () => []),
      saveLetter: jest.fn(),
      fetchImage: jest.fn(),
    };
    const service = new ReportingDataService({ api });
    service.setSession({ sessionId: 's1', reportId: 'r1' });
    render(<ReportContent service={service} view="data" />);
    await act(async () => {
      await service.initialize();
    });
    expect(screen.queryByAltText('Key image CAP1')).toBeNull();

    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 48;
    (canvas as any).toDataURL = () => PICTURE;
    const servicesManager = {
      services: {
        viewportGridService: { getState: () => ({ activeViewportId: 'vp1' }) },
        cornerstoneViewportService: { getCornerstoneViewport: () => ({ canvas }) },
      },
    };
    const commands = createAssistantCommands(service, {
      captureActiveViewport: () => captureActiveViewport(servicesManager),
    });

    let answer = '';
    await act(async () => {
      answer = await commands.includeImageInReport.commandFn();
    });

    expect(answer).toBe(ADD_IMAGE_ANSWERS.added);
    expect(api.createItem).toHaveBeenCalledTimes(1);
    expect(api.createItem).toHaveBeenCalledWith('s1', 'r1', { itemType: 'Image', itemText: PICTURE });
    const keyImages = screen.getByRole('region', { name: 'Key images' });
    const picture = await within(keyImages).findByAltText('Key image CAP1');
    expect(picture.getAttribute('src')).toBe(PICTURE);
  });
});

describe('Add image and the reporting.measurementSync flag', () => {
  const IDENTITY = keyImageIdentity({ series: '3', instance: '112' })!;
  const OTHER = 'data:image/jpeg;base64,/9j/BBBB';

  // Mirrors the Hartren API's report item patch: ItemID, ItemType, ItemText, Organ, Severity. No ImageId.
  const PATCH_FIELDS = ['itemText', 'itemType', 'organ', 'severity'] as const;

  function serviceWithImage(imageId = IDENTITY) {
    const items: any[] = [
      { itemID: 'IMG1', itemType: 'Image', itemText: PICTURE, imageId },
    ];
    return fakeService({
      getItems: jest.fn(() => items),
      updateItem: jest.fn(async (itemID: string, changes: any) => {
        const item = items.find(i => i.itemID === itemID);
        for (const key of PATCH_FIELDS) {
          if (changes?.[key] !== undefined) {
            item[key] = changes[key];
          }
        }
        return { ...item };
      }),
      createItem: jest.fn(async (input: any) => {
        const item = { itemID: 'IMG2', ...input };
        items.push(item);
        return item;
      }),
      deleteItem: jest.fn(async (itemID: string) => {
        const index = items.findIndex(i => i.itemID === itemID);
        if (index >= 0) {
          items.splice(index, 1);
        }
      }),
    });
  }

  it('with the flag off, adding the same slice again creates a second Key image', async () => {
    const service = serviceWithImage();
    const answer = await createAssistantCommands(service, {
      captureActiveViewport: () => ({ kind: 'image', dataUrl: OTHER }),
      imageIdentity: () => IDENTITY,
      measurementSyncEnabled: false,
    }).includeImageInReport.commandFn();
    expect(answer).toBe(ADD_IMAGE_ANSWERS.added);
    expect(service.createItem).toHaveBeenCalledTimes(1);
    expect(service.createItem).toHaveBeenCalledWith(
      { itemType: 'Image', itemText: OTHER, imageId: IDENTITY },
      { fromAssistant: true }
    );
    expect(service.updateItem).not.toHaveBeenCalled();
    expect(service.getItems()).toHaveLength(2);
  });

  it('with the flag off, a missing measurementSyncEnabled option also adds another item', async () => {
    const service = serviceWithImage();
    const answer = await createAssistantCommands(service, {
      captureActiveViewport: () => ({ kind: 'image', dataUrl: OTHER }),
      imageIdentity: () => IDENTITY,
    }).includeImageInReport.commandFn();
    expect(answer).toBe(ADD_IMAGE_ANSWERS.added);
    expect(service.createItem).toHaveBeenCalledTimes(1);
    expect(service.updateItem).not.toHaveBeenCalled();
  });

  it('with the flag on, a hand-added item of that slice has only its picture updated', async () => {
    const service = serviceWithImage(IDENTITY);
    const answer = await createAssistantCommands(service, {
      captureActiveViewport: () => ({ kind: 'image', dataUrl: OTHER }),
      imageIdentity: () => IDENTITY,
      measurementSyncEnabled: true,
    }).includeImageInReport.commandFn();
    expect(answer).toBe(ADD_IMAGE_ANSWERS.added);
    expect(service.createItem).not.toHaveBeenCalled();
    expect(service.deleteItem).not.toHaveBeenCalled();
    expect(service.updateItem).toHaveBeenCalledWith('IMG1', { itemText: OTHER });
    expect(service.getItems()).toMatchObject([{ itemID: 'IMG1', itemText: OTHER, imageId: IDENTITY }]);
  });

  it('with the flag on, an auto-added item is replaced by a new hand-added item', async () => {
    const service = serviceWithImage(autoKeyImageId(IDENTITY));
    const answer = await createAssistantCommands(service, {
      captureActiveViewport: () => ({ kind: 'image', dataUrl: OTHER }),
      imageIdentity: () => IDENTITY,
      measurementSyncEnabled: true,
    }).includeImageInReport.commandFn();
    expect(answer).toBe(ADD_IMAGE_ANSWERS.added);
    expect(service.updateItem).not.toHaveBeenCalled();
    expect(service.createItem).toHaveBeenCalledTimes(1);
    expect(service.createItem).toHaveBeenCalledWith(
      { itemType: 'Image', itemText: OTHER, imageId: IDENTITY },
      { fromAssistant: true }
    );
    expect(service.deleteItem).toHaveBeenCalledWith('IMG1');
    expect(service.getItems()).toMatchObject([{ itemID: 'IMG2', itemText: OTHER, imageId: IDENTITY }]);
    expect(service.getItems()[0].imageId).not.toMatch(/^auto:/);
  });

  it('does not save when the slice identity changes during capture', async () => {
    const otherIdentity = keyImageIdentity({ series: '3', instance: '113' })!;
    let current: string | null = IDENTITY;
    const service = serviceWithImage(autoKeyImageId(IDENTITY));
    const answer = await createAssistantCommands(service, {
      captureActiveViewport: async () => {
        current = otherIdentity;
        return { kind: 'image', dataUrl: OTHER };
      },
      imageIdentity: () => current,
      measurementSyncEnabled: true,
    }).includeImageInReport.commandFn();
    expect(answer).toBe(ADD_IMAGE_ANSWERS.captureFailed);
    expect(service.createItem).not.toHaveBeenCalled();
    expect(service.updateItem).not.toHaveBeenCalled();
    expect(service.deleteItem).not.toHaveBeenCalled();
    expect(service.getItems()).toMatchObject([{ itemID: 'IMG1', itemText: PICTURE, imageId: autoKeyImageId(IDENTITY) }]);
  });

  it('does not save when the slice identity becomes unknown during capture', async () => {
    let current: string | null = IDENTITY;
    const service = serviceWithImage(IDENTITY);
    const answer = await createAssistantCommands(service, {
      captureActiveViewport: async () => {
        current = null;
        return { kind: 'image', dataUrl: OTHER };
      },
      imageIdentity: () => current,
      measurementSyncEnabled: true,
    }).includeImageInReport.commandFn();
    expect(answer).toBe(ADD_IMAGE_ANSWERS.captureFailed);
    expect(service.createItem).not.toHaveBeenCalled();
    expect(service.updateItem).not.toHaveBeenCalled();
    expect(service.deleteItem).not.toHaveBeenCalled();
    expect(service.getItems()).toMatchObject([{ itemID: 'IMG1', itemText: PICTURE, imageId: IDENTITY }]);
  });

  it('keeps the auto item when creating the hand-added replacement fails', async () => {
    const service = serviceWithImage(autoKeyImageId(IDENTITY));
    service.createItem.mockRejectedValue(new Error('The request failed.'));
    const answer = await createAssistantCommands(service, {
      captureActiveViewport: () => ({ kind: 'image', dataUrl: OTHER }),
      imageIdentity: () => IDENTITY,
      measurementSyncEnabled: true,
    }).includeImageInReport.commandFn();
    expect(answer).toBe(ADD_IMAGE_ANSWERS.saveFailed);
    expect(service.createItem).toHaveBeenCalledTimes(1);
    expect(service.deleteItem).not.toHaveBeenCalled();
    expect(service.getItems()).toMatchObject([
      { itemID: 'IMG1', itemText: PICTURE, imageId: autoKeyImageId(IDENTITY) },
    ]);
  });

  it('retries a failed auto-item delete once and still keeps the hand-added item if it fails again', async () => {
    const service = serviceWithImage(autoKeyImageId(IDENTITY));
    service.deleteItem.mockRejectedValue(new Error('The request failed.'));
    const answer = await createAssistantCommands(service, {
      captureActiveViewport: () => ({ kind: 'image', dataUrl: OTHER }),
      imageIdentity: () => IDENTITY,
      measurementSyncEnabled: true,
    }).includeImageInReport.commandFn();
    expect(answer).toBe(ADD_IMAGE_ANSWERS.added);
    expect(service.createItem).toHaveBeenCalledTimes(1);
    expect(service.deleteItem).toHaveBeenCalledTimes(2);
    expect(service.deleteItem).toHaveBeenCalledWith('IMG1');
    expect(service.getItems()).toMatchObject([
      { itemID: 'IMG1', itemText: PICTURE, imageId: autoKeyImageId(IDENTITY) },
      { itemID: 'IMG2', itemText: OTHER, imageId: IDENTITY },
    ]);
  });

  it('removes the auto item when the first delete fails and the retry succeeds', async () => {
    const service = serviceWithImage(autoKeyImageId(IDENTITY));
    const remove = service.deleteItem.getMockImplementation();
    let first = true;
    service.deleteItem.mockImplementation(async (itemID: string) => {
      if (first) {
        first = false;
        throw new Error('The request failed.');
      }
      return remove!(itemID);
    });
    const answer = await createAssistantCommands(service, {
      captureActiveViewport: () => ({ kind: 'image', dataUrl: OTHER }),
      imageIdentity: () => IDENTITY,
      measurementSyncEnabled: true,
    }).includeImageInReport.commandFn();
    expect(answer).toBe(ADD_IMAGE_ANSWERS.added);
    expect(service.deleteItem).toHaveBeenCalledTimes(2);
    expect(service.getItems()).toMatchObject([{ itemID: 'IMG2', itemText: OTHER, imageId: IDENTITY }]);
  });
});

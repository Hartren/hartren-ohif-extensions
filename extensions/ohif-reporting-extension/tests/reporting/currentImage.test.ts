import { ADD_IMAGE_ANSWERS, createAssistantCommands } from '../../src/reporting/assistant/commands';
import { currentImageSourceFromServices, subscribeToActiveViewportImage } from '../../src/reporting/currentImage';
import { imageIdentityFromActiveViewport } from '../../src/reporting/assistant/captureMeasurementImage';
import { isMeasurementSyncEnabled } from '../../src/reporting/measurementSync';

const PICTURE = 'data:image/jpeg;base64,/9j/AAAA';

function fakeService(overrides: Record<string, any> = {}) {
  return {
    createItem: jest.fn(async (input: any) => ({ itemID: 'N1', ...input })),
    getSession: jest.fn(() => ({ sessionId: 's1', reportId: 'r1' })),
    isLocked: jest.fn(() => false),
    ...overrides,
  } as any;
}

function servicesManager(viewport: any, extra: Record<string, any> = {}) {
  return {
    services: {
      viewportGridService: { getState: () => ({ activeViewportId: 'vp1' }) },
      cornerstoneViewportService: { getCornerstoneViewport: jest.fn(() => viewport) },
      cineService: { getState: () => ({ cines: {} }) },
      reportingDataService: fakeService(),
      ...extra,
    },
  };
}

describe('currentImageSourceFromServices', () => {
  it('adds the active viewport through the same addCurrentImage path as the Assistant', async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 8;
    canvas.height = 8;
    (canvas as any).toDataURL = jest.fn(() => PICTURE);
    const buttonService = fakeService();
    const source = currentImageSourceFromServices(servicesManager({ canvas }), buttonService);
    expect(source.availability()).toBe('image');
    expect(await source.add()).toBe(ADD_IMAGE_ANSWERS.added);
    expect(buttonService.createItem).toHaveBeenCalledTimes(1);
    expect(buttonService.createItem).toHaveBeenCalledWith({ itemType: 'Image', itemText: PICTURE }, {});

    const assistantService = fakeService();
    const answer = await createAssistantCommands(assistantService, {
      captureActiveViewport: () => ({ kind: 'image', dataUrl: PICTURE }),
    }).includeImageInReport.commandFn();
    expect(answer).toBe(ADD_IMAGE_ANSWERS.added);
    expect(assistantService.createItem).toHaveBeenCalledTimes(1);
    expect(assistantService.createItem).toHaveBeenCalledWith(
      { itemType: 'Image', itemText: PICTURE },
      { fromAssistant: true }
    );
  });

  it('writes nothing when no image is in view', async () => {
    const service = fakeService();
    const source = currentImageSourceFromServices(
      servicesManager(null, { viewportGridService: { getState: () => ({ activeViewportId: null }) } }),
      service
    );
    expect(source.availability()).toBe('none');
    expect(await source.add()).toBe(ADD_IMAGE_ANSWERS.none);
    expect(service.createItem).not.toHaveBeenCalled();
  });
});

describe('Add current image button and the Assistant', () => {
  // Series 3, instance 45 in the active viewport: identity `s:3|i:45`. Synthetic data only.
  function identifiedViewport() {
    const canvas = document.createElement('canvas');
    canvas.width = 8;
    canvas.height = 8;
    (canvas as any).toDataURL = jest.fn(() => PICTURE);
    return { canvas, getCurrentImageId: () => 'wadors:img45' };
  }
  function identifiedServices(viewport: any) {
    return servicesManager(viewport, {
      viewportGridService: {
        getState: () => ({ activeViewportId: 'vp1', viewports: new Map([['vp1', { displaySetInstanceUIDs: ['ds1'] }]]) }),
      },
      displaySetService: {
        getDisplaySetByUID: () => ({ SeriesNumber: 3, instances: [{ imageId: 'wadors:img45', InstanceNumber: 45 }] }),
      },
    });
  }
  function syncService(items: any[]) {
    return fakeService({
      getItems: jest.fn(() => items),
      updateItem: jest.fn(async () => ({})),
      deleteItem: jest.fn(async () => ({})),
    });
  }
  const assistantFor = (manager: any, service: any) =>
    createAssistantCommands(service, {
      captureActiveViewport: () => ({ kind: 'image', dataUrl: PICTURE }),
      imageIdentity: () => imageIdentityFromActiveViewport(manager),
      measurementSyncEnabled: () => isMeasurementSyncEnabled(),
    }).includeImageInReport;
  const originalConfig = (window as any).config;
  afterEach(() => {
    (window as any).config = originalConfig;
  });

  it.each([
    ['sync off: a new item for the slice', false, []],
    ['sync on: an auto-added picture of the slice is replaced', true, [{ itemID: 'A1', itemType: 'Image', imageId: 'auto:s:3|i:45' }]],
    ['sync on: a hand-added picture of the slice is updated', true, [{ itemID: 'H1', itemType: 'Image', imageId: 's:3|i:45' }]],
  ])('%s: the button and the Assistant write the same items', async (_label, sync, items) => {
    const manager = identifiedServices(identifiedViewport());
    expect(imageIdentityFromActiveViewport(manager)).toBe('s:3|i:45');
    (window as any).config = { reporting: { measurementSync: sync } };

    const buttonService = syncService(items);
    expect(await currentImageSourceFromServices(manager, buttonService).add()).toBe(ADD_IMAGE_ANSWERS.added);
    const assistantService = syncService(items);
    expect(await assistantFor(manager, assistantService).commandFn()).toBe(ADD_IMAGE_ANSWERS.added);

    // Same payloads, updates and deletes; only the Assistant flags what it creates.
    expect(buttonService.createItem.mock.calls.map(([payload]: any[]) => payload)).toEqual(
      assistantService.createItem.mock.calls.map(([payload]: any[]) => payload)
    );
    expect(buttonService.createItem.mock.calls.every(([, opts]: any[]) => Object.keys(opts).length === 0)).toBe(true);
    expect(assistantService.createItem.mock.calls.every(([, opts]: any[]) => opts.fromAssistant === true)).toBe(true);
    expect(buttonService.updateItem.mock.calls).toEqual(assistantService.updateItem.mock.calls);
    expect(buttonService.deleteItem.mock.calls).toEqual(assistantService.deleteItem.mock.calls);
    if (!sync) {
      expect(buttonService.createItem).toHaveBeenCalledWith({ itemType: 'Image', itemText: PICTURE, imageId: 's:3|i:45' }, {});
    } else if (items[0].itemID === 'A1') {
      // The replacement is a new hand-added item with the plain identity (no `auto:`), then the auto one goes.
      expect(buttonService.createItem).toHaveBeenCalledTimes(1);
      expect(buttonService.createItem).toHaveBeenCalledWith({ itemType: 'Image', itemText: PICTURE, imageId: 's:3|i:45' }, {});
      expect(assistantService.createItem).toHaveBeenCalledWith(
        { itemType: 'Image', itemText: PICTURE, imageId: 's:3|i:45' },
        { fromAssistant: true }
      );
      expect(buttonService.deleteItem).toHaveBeenCalledWith('A1');
    } else {
      expect(buttonService.createItem).not.toHaveBeenCalled();
      expect(buttonService.updateItem).toHaveBeenCalledWith('H1', { itemText: PICTURE });
    }
  });

  it('the button reads reporting.measurementSync on every click', async () => {
    const manager = identifiedServices(identifiedViewport());
    const items = [{ itemID: 'A1', itemType: 'Image', imageId: 'auto:s:3|i:45' }];
    const service = syncService(items);
    const source = currentImageSourceFromServices(manager, service);
    (window as any).config = { reporting: { measurementSync: false } };
    await source.add();
    expect(service.deleteItem).not.toHaveBeenCalled();
    (window as any).config = { reporting: { measurementSync: true } };
    await source.add();
    expect(service.deleteItem).toHaveBeenCalledWith('A1');
  });
});

describe('subscribeToActiveViewportImage', () => {
  it('listens to the named viewport grid events and unsubscribes', () => {
    const unsub = jest.fn();
    const subscribe = jest.fn(() => ({ unsubscribe: unsub }));
    const onChange = jest.fn();
    const stop = subscribeToActiveViewportImage(
      {
        services: {
          viewportGridService: {
            EVENTS: { ACTIVE_VIEWPORT_ID_CHANGED: 'active', LAYOUT_CHANGED: 'layout' },
            subscribe,
          },
        },
      },
      onChange
    );
    expect(subscribe).toHaveBeenCalledTimes(2);
    expect(subscribe).toHaveBeenCalledWith('active', expect.any(Function));
    expect(subscribe).toHaveBeenCalledWith('layout', expect.any(Function));
    stop();
    expect(unsub).toHaveBeenCalledTimes(2);
  });

  it('recomputes when the cine stops or a viewport finishes loading', () => {
    const cineUnsub = jest.fn();
    const cineSubscribe = jest.fn(() => ({ unsubscribe: cineUnsub }));
    const element = { addEventListener: jest.fn(), removeEventListener: jest.fn() };
    const video = { addEventListener: jest.fn(), removeEventListener: jest.fn() };
    const onChange = jest.fn();
    const stop = subscribeToActiveViewportImage(
      {
        services: {
          cineService: {
            EVENTS: { CINE_STATE_CHANGED: 'event::cineStateChanged' },
            subscribe: cineSubscribe,
          },
          viewportGridService: { getState: () => ({ activeViewportId: 'vp1' }) },
          cornerstoneViewportService: {
            getCornerstoneViewport: () => ({ element, videoElement: video }),
          },
        },
      },
      onChange
    );
    expect(cineSubscribe).toHaveBeenCalledWith('event::cineStateChanged', onChange);
    expect(element.addEventListener).toHaveBeenCalledWith('CORNERSTONE_IMAGE_RENDERED', onChange);
    expect(element.addEventListener).toHaveBeenCalledWith('IMAGE_RENDERED', onChange);
    expect(video.addEventListener).toHaveBeenCalledWith('pause', onChange);
    stop();
    expect(cineUnsub).toHaveBeenCalled();
    expect(element.removeEventListener).toHaveBeenCalledWith('IMAGE_RENDERED', onChange);
    expect(video.removeEventListener).toHaveBeenCalledWith('pause', onChange);
  });
});

// The Assistant mode has no test setup of its own; its phone toolbar and phone breakpoint are tested
// here, beside the extension it ships with.
import {
  COMPACT_QUERY,
  PHONE_LEFT_OUT,
  PHONE_PRIMARY,
  applyPhoneToolbar,
  watchPhoneToolbar,
  getPhoneMoreTools,
  getLayoutPanelsConfig,
  isMobileOrWideLandscape,
  watchCompactScreen,
} from '../../../../modes/ohif-reporting-mode/src/utils';

type Listener = () => void;
let listeners: Listener[] = [];
let matches = false;

function onScreen(phone: boolean) {
  matches = phone;
  listeners.forEach(listener => listener());
}

beforeEach(() => {
  listeners = [];
  matches = false;
  window.matchMedia = jest.fn().mockImplementation((query: string) => ({
    get matches() {
      return matches;
    },
    media: query,
    addEventListener: (_type: string, listener: Listener) => listeners.push(listener),
    removeEventListener: (_type: string, listener: Listener) => {
      listeners = listeners.filter(l => l !== listener);
    },
  }));
});

// The desktop toolbar as the mode registers it, and a More list as the basic mode gives it.
const DESKTOP_PRIMARY = [
  'MeasurementTools', 'Zoom', 'Pan', 'TrackballRotate', 'WindowLevel',
  'Capture', 'Layout', 'Crosshairs', 'Assistant', 'GenerateReport', 'MoreTools',
];
const DESKTOP_MORE = ['Reset', 'rotate-right', 'flipHorizontal', 'Zoom', 'invert', 'Cine', 'TagBrowser'];

function fakeToolbar(primary = DESKTOP_PRIMARY, more = DESKTOP_MORE) {
  const state = { buttonSections: { primary: [...primary], MoreTools: [...more] } as Record<string, string[]> };
  return {
    state,
    clearButtonSection: jest.fn((key: string) => {
      state.buttonSections[key] = [];
    }),
    // Appends, like OHIF's ToolbarService.updateSection.
    updateSection: jest.fn((key: string, buttons: string[]) => {
      state.buttonSections[key] = [...(state.buttonSections[key] ?? []), ...buttons];
    }),
  };
}

describe('applyPhoneToolbar', () => {
  it('keeps four tools and More on a phone, and moves everything else into More', () => {
    onScreen(true);
    const toolbarService = fakeToolbar();
    expect(applyPhoneToolbar(toolbarService)).toBe(true);
    // Replaced, not appended to: updateSection alone would keep the desktop buttons.
    expect(toolbarService.clearButtonSection.mock.calls).toEqual([['primary'], ['MoreTools']]);
    expect(toolbarService.state.buttonSections.primary).toEqual(PHONE_PRIMARY);
    expect(toolbarService.state.buttonSections.MoreTools).toEqual([
      'Zoom', 'Pan', 'Capture',
      'Reset', 'rotate-right', 'flipHorizontal', 'invert', 'Cine', 'TagBrowser',
    ]);
  });

  it('puts a tool newly added to the desktop row into More, with no list to update', () => {
    onScreen(true);
    const toolbarService = fakeToolbar([...DESKTOP_PRIMARY.slice(0, -1), 'NewTool', 'MoreTools']);
    applyPhoneToolbar(toolbarService);
    expect(toolbarService.state.buttonSections.primary).toEqual(PHONE_PRIMARY);
    expect(toolbarService.state.buttonSections.MoreTools).toContain('NewTool');
  });

  it('keeps only phone tools the desktop row has, and More last', () => {
    onScreen(true);
    const toolbarService = fakeToolbar(['WindowLevel', 'Zoom', 'MoreTools'], []);
    applyPhoneToolbar(toolbarService);
    expect(toolbarService.state.buttonSections.primary).toEqual(['WindowLevel', 'MoreTools']);
    expect(toolbarService.state.buttonSections.MoreTools).toEqual(['Zoom']);
  });

  it('leaves the desktop toolbar alone', () => {
    onScreen(false);
    const toolbarService = fakeToolbar();
    expect(applyPhoneToolbar(toolbarService)).toBe(false);
    expect(toolbarService.updateSection).not.toHaveBeenCalled();
    expect(toolbarService.clearButtonSection).not.toHaveBeenCalled();
  });
});

describe('watchPhoneToolbar', () => {
  it('follows rotation: phone toolbar in, desktop toolbar back, and stops on cleanup', () => {
    onScreen(true);
    const toolbarService = fakeToolbar();
    const stop = watchPhoneToolbar(toolbarService);
    expect(toolbarService.state.buttonSections.primary).toEqual(PHONE_PRIMARY);

    onScreen(false); // e.g. a tablet turned to portrait past the breakpoint, or a wider window
    expect(toolbarService.state.buttonSections.primary).toEqual(DESKTOP_PRIMARY);
    expect(toolbarService.state.buttonSections.MoreTools).toEqual(DESKTOP_MORE);

    onScreen(true); // and back: built from the desktop toolbar again, not from the phone one
    expect(toolbarService.state.buttonSections.primary).toEqual(PHONE_PRIMARY);
    expect(toolbarService.state.buttonSections.MoreTools).toContain('Zoom');

    stop();
    expect(listeners).toHaveLength(0);
  });

  it('leaves a desktop toolbar alone until the screen turns compact', () => {
    onScreen(false);
    const toolbarService = fakeToolbar();
    watchPhoneToolbar(toolbarService);
    onScreen(false);
    expect(toolbarService.updateSection).not.toHaveBeenCalled();
    onScreen(true);
    expect(toolbarService.state.buttonSections.primary).toEqual(PHONE_PRIMARY);
  });
});

describe('getPhoneMoreTools', () => {
  it('leaves single-viewport-useless and fine-pointer tools off a phone', () => {
    const more = getPhoneMoreTools(DESKTOP_PRIMARY, [
      ...DESKTOP_MORE, 'ImageOverlayViewer', 'CalibrationLine', 'AdvancedMagnify',
      'UltrasoundDirectionalTool', 'WindowLevelRegion', 'SegmentLabelTool', 'ImageSliceSync', 'Angle',
    ]);
    for (const id of ['Crosshairs', 'ImageOverlayViewer', 'CalibrationLine', 'AdvancedMagnify',
      'UltrasoundDirectionalTool', 'WindowLevelRegion', 'SegmentLabelTool', 'ImageSliceSync']) {
      expect(more).not.toContain(id);
    }
    expect(more).toContain('Angle');
  });

  it('overflows every desktop tool not on the phone row, once, and never the left-out ones', () => {
    const more = getPhoneMoreTools(DESKTOP_PRIMARY, DESKTOP_MORE);
    expect(new Set(more).size).toBe(more.length);
    for (const id of [...PHONE_PRIMARY, ...PHONE_LEFT_OUT]) expect(more).not.toContain(id);
    for (const id of [...DESKTOP_PRIMARY, ...DESKTOP_MORE]) {
      if (![...PHONE_PRIMARY, ...PHONE_LEFT_OUT].includes(id)) expect(more).toContain(id);
    }
  });
});

describe('the phone breakpoint', () => {
  it('is the one query the panel layout and the toolbar use', () => {
    onScreen(true);
    expect(isMobileOrWideLandscape()).toBe(true);
    expect(window.matchMedia).toHaveBeenCalledWith(COMPACT_QUERY);
    expect(COMPACT_QUERY).toContain('(max-width: 767px)');
    expect(COMPACT_QUERY).toContain('(max-width: 991px) and (orientation: landscape)');
    expect(COMPACT_QUERY).toContain('(max-height: 520px) and (orientation: landscape)');
  });

  it('keeps html.rpt-compact in step with the screen, and removes it on cleanup', () => {
    const root = document.documentElement;
    const stop = watchCompactScreen();
    expect(root.classList.contains('rpt-compact')).toBe(false);
    onScreen(true);
    expect(root.classList.contains('rpt-compact')).toBe(true);
    onScreen(false);
    expect(root.classList.contains('rpt-compact')).toBe(false);
    onScreen(true);
    stop();
    expect(root.classList.contains('rpt-compact')).toBe(false);
    expect(listeners).toHaveLength(0);
  });
});

describe('getLayoutPanelsConfig', () => {
  const tracked = { thumbnailList: 'studies', measurements: 'measurements' };
  const seg = { panel: 'seg' };
  const assistant = { panel: 'assistant' };

  it('opens a larger screen with the Assistant chat showing and Studies closed (every entry path uses this one config)', () => {
    onScreen(false);
    const config = getLayoutPanelsConfig(tracked, seg, assistant);
    expect(config.leftPanels).toEqual(['studies']);
    expect(config.rightPanels).toEqual(['seg', 'measurements', 'assistant']);
    expect(config.leftPanelClosed).toBe(true);
    expect(config.rightPanelClosed).toBe(false);
    expect(config.rightPanelDefaultPanelId).toBe('assistant');
  });

  it('decides on every call, so each load follows the screen it opens on (nothing remembered)', () => {
    onScreen(true);
    expect(getLayoutPanelsConfig(tracked, seg, assistant).rightPanelClosed).toBe(true);
    onScreen(false);
    expect(getLayoutPanelsConfig(tracked, seg, assistant).rightPanelClosed).toBe(false);
  });

  it('starts a phone with every panel closed, all of them in the one left drawer', () => {
    onScreen(true);
    const config = getLayoutPanelsConfig(tracked, seg, assistant);
    expect(config.leftPanels).toEqual(['studies', 'seg', 'measurements', 'assistant']);
    expect(config.rightPanels).toEqual([]);
    expect(config.leftPanelClosed).toBe(true);
    expect(config.rightPanelClosed).toBe(true);
    expect(config.rightPanelDefaultPanelId).toBeUndefined();
  });
});

import initToolGroups, { PINCH_ZOOM_TOOL_NAME } from '../src/initToolGroups';

const MouseBindings = {
  Primary: 1,
  Secondary: 2,
  Primary_And_Secondary: 3,
  Auxiliary: 4,
  Primary_And_Auxiliary: 5,
  Secondary_And_Auxiliary: 6,
  Primary_And_Secondary_And_Auxiliary: 7,
  Wheel: 16,
};

const toolNames = {
  WindowLevel: 'WindowLevel',
  Pan: 'Pan',
  Zoom: 'Zoom',
  StackScroll: 'StackScroll',
  StackScrollMouseWheel: 'StackScrollMouseWheel',
  TrackballRotateTool: 'TrackballRotateTool',
  Length: 'Length',
  ArrowAnnotate: 'ArrowAnnotate',
  Bidirectional: 'Bidirectional',
  DragProbe: 'DragProbe',
  Probe: 'Probe',
  EllipticalROI: 'EllipticalROI',
  CircleROI: 'CircleROI',
  RectangleROI: 'RectangleROI',
  Angle: 'Angle',
  CobbAngle: 'CobbAngle',
  Magnify: 'Magnify',
  SegmentationDisplay: 'SegmentationDisplay',
  CalibrationLine: 'CalibrationLine',
  PlanarFreehandContourSegmentation: 'PlanarFreehandContourSegmentation',
  UltrasoundDirectional: 'UltrasoundDirectional',
  PlanarFreehandROI: 'PlanarFreehandROI',
  SplineROI: 'SplineROI',
  LivewireContour: 'LivewireContour',
  WindowLevelRegion: 'WindowLevelRegion',
  ImageOverlayViewer: 'ImageOverlayViewer',
  ReferenceLines: 'ReferenceLines',
  AdvancedMagnify: 'AdvancedMagnify',
  Crosshairs: 'Crosshairs',
};

const srToolNames = {
  SRLength: 'SRLength',
  SRArrowAnnotate: 'SRArrowAnnotate',
  SRBidirectional: 'SRBidirectional',
  SREllipticalROI: 'SREllipticalROI',
  SRCircleROI: 'SRCircleROI',
  SRPlanarFreehandROI: 'SRPlanarFreehandROI',
  SRRectangleROI: 'SRRectangleROI',
  SRPlanarFreehandContourSegmentation: 'SRPlanarFreehandContourSegmentation',
  DICOMSRDisplay: 'DICOMSRDisplay',
};

function bindingOf(tools, toolName) {
  const found = (tools.active || []).find(t => t.toolName === toolName);
  return found?.bindings?.map(b => b.mouseButton);
}

function initAndCollect() {
  const created = {};
  const extensionManager = {
    getModuleEntry: (id) => {
      if (id === '@ohif/extension-cornerstone.utilityModule.tools') {
        return { exports: { toolNames, Enums: { MouseBindings } } };
      }
      if (id === '@ohif/extension-cornerstone-dicom-sr.utilityModule.tools') {
        return { exports: { toolNames: srToolNames } };
      }
      return undefined;
    },
    _servicesManager: {
      services: {
        cornerstoneViewportService: { getViewportInfo: () => null },
      },
    },
  };
  const toolGroupService = {
    createToolGroupAndAddTools: jest.fn((id, tools) => {
      created[id] = tools;
    }),
  };
  initToolGroups(extensionManager, toolGroupService, { runCommand: jest.fn() }, undefined);
  return created;
}

describe('initToolGroups mouse bindings', () => {
  it('assigns wheel to stack scroll, right to pan, and middle to zoom, and leaves left as it is', () => {
    const created = initAndCollect();

    expect(Object.keys(created).sort()).toEqual(['SRToolGroup', 'default', 'mpr', 'volume3d']);

    for (const id of ['default', 'SRToolGroup', 'mpr']) {
      const tools = created[id];
      expect(bindingOf(tools, 'WindowLevel')).toEqual([MouseBindings.Primary]);
      expect(bindingOf(tools, 'Pan')).toEqual([MouseBindings.Secondary]);
      expect(bindingOf(tools, 'Zoom')).toEqual([MouseBindings.Auxiliary]);
      expect(bindingOf(tools, 'StackScroll')).toEqual([MouseBindings.Wheel]);
      expect(bindingOf(tools, 'StackScrollMouseWheel')).toBeUndefined();
      expect((tools.active || []).some(t => t.toolName === 'StackScrollMouseWheel')).toBe(false);
    }

    // default and mpr also list StackScroll as passive, as OHIF basic does. That is not a
    // conflict with Wheel: setToolPassive only strips the left-click binding, so Wheel
    // stays and the tool remains active. SR has it in active only.
    for (const id of ['default', 'mpr']) {
      expect((created[id].passive || []).some(t => t.toolName === 'StackScroll')).toBe(true);
    }
    expect((created.SRToolGroup.passive || []).some(t => t.toolName === 'StackScroll')).toBe(false);

    const volume = created.volume3d;
    expect(bindingOf(volume, 'TrackballRotateTool')).toEqual([MouseBindings.Primary]);
    expect(bindingOf(volume, 'Pan')).toEqual([MouseBindings.Secondary]);
    expect(bindingOf(volume, 'Zoom')).toEqual([MouseBindings.Auxiliary]);
  });
});

describe('initToolGroups Zoom on a touch screen (pinch zooms; with Zoom selected a one-finger drag zooms)', () => {
  const GROUPS = ['default', 'SRToolGroup', 'mpr', 'volume3d'];
  const PRIMARY_BY_GROUP = { default: 'WindowLevel', SRToolGroup: 'WindowLevel', mpr: 'WindowLevel', volume3d: 'TrackballRotateTool' };

  // Cornerstone's rule for which active tool gets a touch drag (getActiveToolForTouchEvent): the
  // first active tool with a binding for that many touch points, or for one touch, the one bound to
  // the primary mouse button.
  function toolForTouch(active, numTouchPoints) {
    const tool = active.find(t =>
      (t.bindings || []).some(
        b => b.numTouchPoints === numTouchPoints || (numTouchPoints === 1 && b.mouseButton === MouseBindings.Primary)
      )
    );
    return tool && tool.toolName;
  }
  // What the toolbar's Zoom button does: Zoom takes the primary button from the tool that had it.
  function selectZoom(active) {
    return active.map(t => {
      const bindings = (t.bindings || []).filter(b => b.mouseButton !== MouseBindings.Primary);
      return t.toolName === 'Zoom' ? { ...t, bindings: [...bindings, { mouseButton: MouseBindings.Primary }] } : { ...t, bindings };
    });
  }

  it('turns pinchToZoom off on every Zoom, so with Zoom selected a one-finger drag zooms as a mouse drag does', () => {
    const created = initAndCollect();
    for (const id of GROUPS) {
      const zoom = (created[id].active || []).find(t => t.toolName === 'Zoom');
      expect(zoom).toBeDefined();
      expect(zoom.configuration).toEqual(expect.objectContaining({ pinchToZoom: false }));
    }
  });

  it('binds a second Zoom (cornerstone pinch handling) to two touch points in every group', () => {
    const created = initAndCollect();
    for (const id of GROUPS) {
      const pinch = (created[id].active || []).filter(t => (t.bindings || []).some(b => b.numTouchPoints === 2));
      expect(pinch).toEqual([
        {
          toolName: PINCH_ZOOM_TOOL_NAME,
          parentTool: 'Zoom',
          bindings: [{ numTouchPoints: 2 }],
          configuration: { pinchToZoom: true, pan: true },
        },
      ]);
    }
  });

  it('routes touch: two fingers pinch-zoom always; one finger runs the selected tool, and Zoom when Zoom is selected', () => {
    const created = initAndCollect();
    for (const id of GROUPS) {
      const active = created[id].active || [];
      expect(toolForTouch(active, 2)).toBe(PINCH_ZOOM_TOOL_NAME);
      expect(toolForTouch(active, 1)).toBe(PRIMARY_BY_GROUP[id]);
      const zoomSelected = selectZoom(active);
      expect(toolForTouch(zoomSelected, 1)).toBe('Zoom');
      expect(toolForTouch(zoomSelected, 2)).toBe(PINCH_ZOOM_TOOL_NAME);
    }
  });

  it('keeps the mouse bindings: the pinch Zoom has no mouse button', () => {
    const created = initAndCollect();
    for (const id of GROUPS) {
      const pinch = (created[id].active || []).find(t => t.toolName === PINCH_ZOOM_TOOL_NAME);
      expect(pinch.bindings.some(b => 'mouseButton' in b)).toBe(false);
    }
  });
});


describe('initToolGroups OHIF 3.14 compatibility', () => {
  it('omits SegmentationDisplay from passive tools when undefined on toolNames', () => {
    const created = {};
    const { SegmentationDisplay: _omit, ...toolsWithoutSeg } = toolNames;
    const extensionManager = {
      getModuleEntry: (id) => {
        if (id === '@ohif/extension-cornerstone.utilityModule.tools') {
          return { exports: { toolNames: toolsWithoutSeg, Enums: { MouseBindings } } };
        }
        if (id === '@ohif/extension-cornerstone-dicom-sr.utilityModule.tools') {
          return { exports: { toolNames: srToolNames } };
        }
        return undefined;
      },
      _servicesManager: {
        services: {
          cornerstoneViewportService: { getViewportInfo: () => null },
        },
      },
    };
    const toolGroupService = {
      createToolGroupAndAddTools: jest.fn((id, tools) => {
        created[id] = tools;
      }),
    };
    initToolGroups(extensionManager, toolGroupService, { runCommand: jest.fn() }, undefined);
    for (const id of ['default', 'mpr']) {
      const passive = created[id].passive || [];
      expect(passive.every(t => Boolean(t.toolName))).toBe(true);
    }
  });
});

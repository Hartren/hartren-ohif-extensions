import i18n from 'i18next';
import { utils } from '@ohif/core';
import { id } from './id';
import { assistantToolbarButton } from './assistantButton';
import legacyInitToolGroups from './initToolGroups';
import { getLayoutPanelsConfig, watchCompactScreen, watchPhoneToolbar } from './utils';
import {
  cornerstone,
  basicLayout,
  basicRoute,
  mode as basicMode,
  modeInstance as basicModeInstance,
  extensionDependencies as basicDependencies,
} from '@ohif/mode-basic';

/** Undo watchCompactScreen, watchPhoneToolbar, and compare scroll sync when the mode is left. */
let stopWatchingScreen: (() => void) | null = null;
let stopWatchingToolbar: (() => void) | null = null;
let stopWatchingCompareSync: (() => void) | null = null;

const COMPARE_PROTOCOL_ID = '@ohif/hpCompare';
const IMAGE_SLICE_SYNC_ID = 'IMAGE_SLICE_SYNC';

/**
 * Enables OHIF's built-in imageSlice scroll synchronizer across CT viewports once when
 * @ohif/hpCompare activates. If the radiologist toggles ImageSliceSync off on the toolbar,
 * it stays off for the session.
 */
function watchCompareImageSliceSync(servicesManager: any): () => void {
  const {
    hangingProtocolService,
    viewportGridService,
    displaySetService,
    cornerstoneViewportService,
    syncGroupService,
  } = servicesManager?.services ?? {};
  if (!hangingProtocolService || !viewportGridService || !displaySetService || !cornerstoneViewportService || !syncGroupService) {
    return () => undefined;
  }

  let autoSynced = false;

  const tryEnableSync = () => {
    if (autoSynced) return;
    const activeProtocolId = hangingProtocolService.getActiveProtocol?.()?.protocol?.id;
    if (activeProtocolId !== COMPARE_PROTOCOL_ID) return;

    const viewportsMap = viewportGridService.getState?.()?.viewports;
    if (!viewportsMap || viewportsMap.size < 2) return;

    const ctTargets: Array<{ viewportId: string; renderingEngineId: string }> = [];
    const fallbackTargets: Array<{ viewportId: string; renderingEngineId: string }> = [];

    for (const [viewportId, vpState] of viewportsMap.entries()) {
      const uids: string[] = vpState?.displaySetInstanceUIDs ?? [];
      if (uids.length === 0) continue;
      const ds = displaySetService.getDisplaySetByUID?.(uids[0]);
      if (!ds?.isReconstructable) continue;
      const csViewport = cornerstoneViewportService.getCornerstoneViewport?.(viewportId);
      const renderingEngineId = csViewport?.getRenderingEngine?.()?.id;
      if (!renderingEngineId) continue;
      const entry = { viewportId, renderingEngineId };
      fallbackTargets.push(entry);
      if (String(ds.Modality ?? '').toUpperCase() === 'CT') {
        ctTargets.push(entry);
      }
    }

    const targets = ctTargets.length >= 2 ? ctTargets : fallbackTargets;
    if (targets.length < 2) return;

    for (const { viewportId, renderingEngineId } of targets) {
      syncGroupService.addViewportToSyncGroup(viewportId, renderingEngineId, {
        type: 'imageSlice',
        id: IMAGE_SLICE_SYNC_ID,
        source: true,
        target: true,
      });
    }
    autoSynced = true;
  };

  const subs: Array<{ unsubscribe?: () => void }> = [];
  if (hangingProtocolService.EVENTS?.PROTOCOL_CHANGED) {
    subs.push(hangingProtocolService.subscribe(hangingProtocolService.EVENTS.PROTOCOL_CHANGED, tryEnableSync));
  }
  if (viewportGridService.EVENTS?.GRID_STATE_CHANGED) {
    subs.push(viewportGridService.subscribe(viewportGridService.EVENTS.GRID_STATE_CHANGED, tryEnableSync));
  }
  if (viewportGridService.EVENTS?.LAYOUT_CHANGED) {
    subs.push(viewportGridService.subscribe(viewportGridService.EVENTS.LAYOUT_CHANGED, tryEnableSync));
  }
  tryEnableSync();

  return () => {
    for (const sub of subs) {
      sub?.unsubscribe?.();
    }
  };
}

const tracked = {
  measurements: '@ohif/extension-measurement-tracking.panelModule.trackedMeasurements',
  thumbnailList: '@ohif/extension-measurement-tracking.panelModule.seriesList',
  viewport: '@ohif/extension-measurement-tracking.viewportModule.cornerstone-tracked',
};

const assistant = {
  panel: '@hartren/ohif-assistant-extension.panelModule.assistantPanel',
  layout: '@hartren/ohif-assistant-extension.layoutTemplateModule.assistantViewerLayout',
};

const extensionDependencies = {
  ...basicDependencies,
  '@ohif/extension-measurement-tracking': '^3.0.0',
  '@hartren/ohif-assistant-extension': '0.2.0',
  '@hartren/ohif-reporting-extension': '0.2.0',
};

// Built on every mode entry: the panel layout depends on the current screen size
// (see getLayoutPanelsConfig), so it must not be frozen at module load.
const getAssistantLayout = () => ({
  ...basicLayout,
  id: assistant.layout,
  props: {
    ...basicLayout.props,
    ...getLayoutPanelsConfig(tracked, { panel: cornerstone.segmentation }, assistant),
    viewports: [
      {
        namespace: tracked.viewport,
        displaySetsToDisplay: basicLayout.props.viewports[0].displaySetsToDisplay,
      },
      ...basicLayout.props.viewports,
    ],
  },
});

const hartrenRoute = {
  ...basicRoute,
  path: 'hartren',
  // Cloned like the basic route does, so nothing shared with `basicLayout` is mutated.
  layoutTemplate: () => utils.structuredCloneWithFunctions(getAssistantLayout()),
};

const modeInstance = {
  ...basicModeInstance,
  id,
  routeName: 'hartren',
  hide: false,
  displayName: i18n.t('Modes:Reporting Viewer'),
  routes: [hartrenRoute],
  extensions: extensionDependencies,
  hangingProtocol: ['@ohif/hpCompare', 'default'],
  toolbarButtons: [
    ...basicModeInstance.toolbarButtons,
    assistantToolbarButton,
    {
      id: 'GenerateReport',
      uiType: 'ohif.toolButton',
      props: {
        icon: 'generateReport',
        label: 'Reporting',
        tooltip: 'Reporting',
        commands: 'toggleReporting',
        evaluate: 'evaluate.reporting',
      },
    },
  ],
  toolbarSections: [
    ...basicModeInstance.toolbarSections,
    {
      primary: [
        'MeasurementTools', 'Zoom', 'Pan', 'TrackballRotate', 'WindowLevel',
        'Capture', 'Layout', 'Crosshairs', 'ImageSliceSync', 'Assistant', 'GenerateReport', 'MoreTools',
      ],
    },
  ],
  onModeEnter(args) {
    // Before anything renders: the layout and Reporting read `html.rpt-compact`.
    stopWatchingScreen?.();
    stopWatchingScreen = watchCompactScreen();
    basicModeInstance.onModeEnter.call(this, args);
    // A phone gets a shorter toolbar. It follows rotation and resizes, from the toolbar just registered.
    stopWatchingToolbar?.();
    stopWatchingToolbar = watchPhoneToolbar(args.servicesManager.services.toolbarService);
    stopWatchingCompareSync?.();
    stopWatchingCompareSync = watchCompareImageSliceSync(args.servicesManager);
  },
  onModeExit(args) {
    stopWatchingCompareSync?.();
    stopWatchingCompareSync = null;
    stopWatchingToolbar?.();
    stopWatchingToolbar = null;
    basicModeInstance.onModeExit?.call(this, args);
    stopWatchingScreen?.();
    stopWatchingScreen = null;
  },
  initToolGroups({ extensionManager, toolGroupService, commandsManager }) {
    legacyInitToolGroups(extensionManager, toolGroupService, commandsManager, this.labelConfig);
  },
  nonModeModalities: ['SM', 'ECG', 'SR', 'SEG', 'RTSTRUCT'],
};

const mode = {
  ...basicMode,
  id,
  modeInstance,
  extensionDependencies,
};

export default mode;
export { legacyInitToolGroups as initToolGroups };

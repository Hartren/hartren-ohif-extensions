import i18n from 'i18next';
import { utils } from '@ohif/core';
import { id } from './id';
import { assistantToolbarButton } from './assistantButton';
import legacyInitToolGroups from './initToolGroups';
import { getLayoutPanelsConfig, watchCompactScreen, watchPhoneToolbar } from './utils';
import { watchCrossStudySliceSync } from './crossStudySliceSync';
import { FUSED_PET_CT_PROTOCOL_ID, fusedPetCtHangingProtocol } from './fusedPetCtHangingProtocol';
import {
  cornerstone,
  basicLayout,
  basicRoute,
  mode as basicMode,
  modeInstance as basicModeInstance,
  extensionDependencies as basicDependencies,
} from '@ohif/mode-basic';

/** Undo watchCompactScreen, watchPhoneToolbar, and cross-study slice scroll sync when the mode is left. */
let stopWatchingScreen: (() => void) | null = null;
let stopWatchingToolbar: (() => void) | null = null;
let stopWatchingCompareSync: (() => void) | null = null;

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
  hangingProtocol: ['@ohif/hpCompare', FUSED_PET_CT_PROTOCOL_ID, 'default'],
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
    args?.servicesManager?.services?.hangingProtocolService?.addProtocol?.(FUSED_PET_CT_PROTOCOL_ID, fusedPetCtHangingProtocol);
    basicModeInstance.onModeEnter.call(this, args);
    // A phone gets a shorter toolbar. It follows rotation and resizes, from the toolbar just registered.
    stopWatchingToolbar?.();
    stopWatchingToolbar = watchPhoneToolbar(args.servicesManager.services.toolbarService);
    stopWatchingCompareSync?.();
    stopWatchingCompareSync = watchCrossStudySliceSync(args.servicesManager);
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

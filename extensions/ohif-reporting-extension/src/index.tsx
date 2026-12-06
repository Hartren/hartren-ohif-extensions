import React from 'react';
import { id } from './id';
import { Icons } from '@ohif/ui-next';
import { ReactComponent as generateReportIcon } from './assets/icons/generate-report-icon.svg';
import commandsModule from './commandsModule';
import getToolbarModule from './getToolbarModule';
import ReportingStateService from './services/ReportingStateService/ReportingStateService';
import ReportingColumn from './ReportingColumn/ReportingColumn';
import ReportingPointer from './ReportingPointer/ReportingPointer';
import { bindReporting } from './reportingActions';
import { reportingDataServiceRegistration } from './reporting/registration';
import { installTemplateHint } from './reporting/template/templateHint';
import { startMeasurementSync } from './reporting/measurementSync';
import { installPopupSignIn } from '../../ohif-assistant-extension/src/utils/popupSignIn';

// Mode-scoped cleanups, so leaving the viewer unsubscribes everything it subscribed on entry.
let unbindReporting: (() => void) | null = null;
let unsubscribeToolbarRefresh: (() => void) | null = null;
let stopMeasurementSync: (() => void) | null = null;

/**
 * The Reporting extension: the Reporting column and the assistant's pointer (components for the Assistant
 * layout), the toolbar button, the reporting commands, and the two services behind them.
 *
 * It declares only the modules it provides. OHIF skips a module function that is missing, but logs a
 * warning for one that returns nothing, so no empty stubs are kept here for the viewport, layout
 * template, SOP class handler, hanging protocol, context and data source modules.
 */
export default {
  /** Unique across all extensions. */
  id,

  /** Registers the services and the toolbar icon, before the extension itself is registered. */
  preRegistration: ({ servicesManager }) => {
    // "Sign in with Hartren" (config.hartren). The Assistant extension installs it too; the first call wins.
    try {
      installPopupSignIn();
    } catch {
      // the panel then shows its usual prompts
    }
    servicesManager.registerService(ReportingStateService.REGISTRATION);
    servicesManager.registerService(reportingDataServiceRegistration);
    // Read `template=<uid>` now, before anything tidies the address, and on every hashchange.
    installTemplateHint();

    // The svg has no intrinsic size and no fill (so it paints black): give it the toolbar icon
    // size (28px) and `currentColor` so it follows the button's text colour like other icons.
    Icons.addIcon('generateReport', props =>
      React.createElement(generateReportIcon, {
        width: 28,
        height: 28,
        fill: 'currentColor',
        ...props,
      })
    );
  },

  getPanelModule: ({ servicesManager, commandsManager }) => [
    // These two are component providers for the Assistant layout (assistantViewerLayout), which renders
    // them inside the viewer stage. They are not meant to be listed in a mode's left/right panels:
    // an OHIF side panel only mounts the active tab, which would lose the draft.
    {
      name: 'reporting',
      iconName: 'generateReport',
      iconLabel: 'Reporting',
      label: 'Reporting',
      component: props => (
        <ReportingColumn servicesManager={servicesManager} commandsManager={commandsManager} {...props} />
      ),
    },
    {
      name: 'reportingPointer',
      iconName: 'generateReport',
      iconLabel: 'Reporting pointer',
      label: 'Reporting pointer',
      component: props => <ReportingPointer servicesManager={servicesManager} {...props} />,
    },
  ],

  getToolbarModule,

  getCommandsModule: ({ servicesManager }) => ({
    definitions: commandsModule({ servicesManager }),
  }),

  onModeEnter({ servicesManager }) {
    const { ohifAssistantService, reportingStateService, toolbarService, viewportGridService } =
      servicesManager.services;

    // Keep the report data and the panel state in step with the active session, even while the
    // panel is collapsed, and give the assistant its report commands.
    unbindReporting?.();
    unbindReporting = ohifAssistantService ? bindReporting(servicesManager) : null;

    // Tracked viewer measurements → Report data Measurements, on unless `reporting.measurementSync` is `false`.
    stopMeasurementSync?.();
    stopMeasurementSync = startMeasurementSync(servicesManager);

    // Re-evaluate the toolbar button (its highlight follows the panel mode).
    unsubscribeToolbarRefresh?.();
    unsubscribeToolbarRefresh = reportingStateService
      ? reportingStateService.subscribe(reportingStateService.EVENTS.STATE_CHANGED, () =>
          toolbarService.refreshToolbarState({
            viewportId: viewportGridService.getState().activeViewportId,
          })
        ).unsubscribe
      : null;

    const assistantWidget = ohifAssistantService?.getAgent?.();
    if (!assistantWidget) {
      return;
    }
    const commands = commandsModule({ servicesManager });
    // Generate and the panel commands are skipped for a turn started on another study.
    assistantWidget.registerCommands(ohifAssistantService.guardCommandsForStudyOnScreen?.(commands) ?? commands);
  },

  onModeExit({ servicesManager }) {
    unbindReporting?.();
    unbindReporting = null;
    stopMeasurementSync?.();
    stopMeasurementSync = null;
    unsubscribeToolbarRefresh?.();
    unsubscribeToolbarRefresh = null;
    servicesManager?.services?.reportingDataService?.destroy?.();
  },
};

import React from 'react';
import { id } from './id';
import { Icons } from '@ohif/ui-next';
import generateReportIcon from './assets/icons/GenerateReportIcon';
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
import { installEditableHotkeyGuard } from './reporting/editableHotkeyGuard';
import { accessTokenFor, createReportApiClient } from './reporting/registration';
import { ReportApiError } from './reporting/api/ReportApiError';
import { createOrderLookup } from './reporting/orders/orderLookup';
import type { OrderLookup } from './reporting/orders/orderLookup';
import { withOrderBadge } from './reporting/orders/OrderBadgeColumn';
import { runAccessionLaunch } from './reporting/orders/accessionLaunch';

// Mode-scoped cleanups, so leaving the viewer unsubscribes everything it subscribed on entry.
let unbindReporting: (() => void) | null = null;
let unsubscribeToolbarRefresh: (() => void) | null = null;
let stopMeasurementSync: (() => void) | null = null;
let removeEditableHotkeyGuard: (() => void) | null = null;
// One order lookup for the study list, made when the extension registers.
let orderLookup: OrderLookup | null = null;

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

    // Orders: the study list badge, and a launch by accession (`#accession=`), both through POST /api/orders/query.
    const api = createReportApiClient(servicesManager);
    orderLookup = createOrderLookup({ query: accessions => api.queryOrders({ accessions }) });
    void runAccessionLaunch({
      win: window,
      resolve: accession => api.queryOrders({ accessions: [accession], includeImages: true }),
      hasToken: async () => Boolean(await accessTokenFor(servicesManager)()),
      notify: message =>
        servicesManager.services.uiNotificationService?.show?.({ title: 'Open case', message, type: 'warning', duration: 8000 }),
      isSignInNeeded: error => error instanceof ReportApiError && error.status === 401,
    }).catch(() => {
      // never blocks the viewer
    });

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

  /**
   * The study list's Accession cell gets the order badge. No badge when HL7 is off or the lookup fails.
   * Depends on preRegistration having run first: it creates `orderLookup`. OHIF calls preRegistration for every
   * extension before it reads modules, so this holds; if that order ever changes, the badge is simply absent.
   */
  getCustomizationModule: () => [
    {
      name: 'global',
      value: orderLookup
        ? { 'workList.columns': { $apply: (columns: unknown) => withOrderBadge(columns, orderLookup as OrderLookup) } }
        : {},
    },
  ],

  getCommandsModule: ({ servicesManager }) => ({
    definitions: commandsModule({ servicesManager }),
  }),

  onModeEnter({ servicesManager }) {
    const { ohifAssistantService, reportingStateService, toolbarService, viewportGridService } =
      servicesManager.services;

    // The service outlives onModeExit, which unsubscribes it from the order status: subscribe again (idempotent).
    servicesManager.services.reportingDataService?.subscribeOrders?.();
    // Keep the report data and the panel state in step with the active session, even while the
    // panel is collapsed, and give the assistant its report commands.
    unbindReporting?.();
    unbindReporting = ohifAssistantService ? bindReporting(servicesManager) : null;

    // Typing in the report document or the panel's editable fields must not run viewport shortcuts.
    removeEditableHotkeyGuard?.();
    removeEditableHotkeyGuard = installEditableHotkeyGuard(() => servicesManager.services.hotkeysManager);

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
    removeEditableHotkeyGuard?.();
    removeEditableHotkeyGuard = null;
    unbindReporting?.();
    unbindReporting = null;
    stopMeasurementSync?.();
    stopMeasurementSync = null;
    unsubscribeToolbarRefresh?.();
    unsubscribeToolbarRefresh = null;
    servicesManager?.services?.reportingDataService?.destroy?.();
  },
};

export { CandidateViewportBridge, OhifViewerAdapter } from './sdk';
export type {
  CandidateViewportAdapter,
  CandidateViewportTarget,
  ExternalAiGeometry,
  OhifServicesManager,
  OhifViewerAdapterOptions,
  RefinementHook,
  RefinementRequest,
  RefinementResult,
} from './sdk';

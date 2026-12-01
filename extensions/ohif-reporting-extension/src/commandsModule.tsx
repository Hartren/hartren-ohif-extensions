import { focusReportSection, openReporting, updateReport } from './reportingActions';

/**
 * Reporting commands. Anything the assistant can call by voice must be listed (with its name)
 * in the Assistant backend's tool definitions: frontend commands carry no schema of their own.
 *
 * Signing stays an explicit click: the Assistant's `signReport` (registered with the
 * other Assistant commands in reporting/assistant/commands.ts) only opens the Sign confirmation popup,
 * and the report is signed when the radiologist presses Sign in it.
 */
export default function commandsModule({ servicesManager }) {
  const { reportingStateService } = servicesManager.services;

  return {
    // The toolbar button: collapsed -> docked, otherwise -> collapsed.
    toggleReporting: {
      commandFn: async () => {
        if (reportingStateService.getState().mode === 'rail') {
          await openReporting(servicesManager);
        } else {
          reportingStateService.collapse();
        }
      },
    },
    openReporting: { commandFn: () => openReporting(servicesManager) },
    dockReporting: { commandFn: () => reportingStateService.dock() },
    expandReporting: { commandFn: () => reportingStateService.expand() },
    collapseReporting: { commandFn: () => reportingStateService.collapse() },

    // Generate / Update report. Also the voice command "generate report".
    updateReport: { commandFn: () => updateReport(servicesManager) },

    // The assistant points at the template section it is asking about.
    focusReportSection: {
      commandFn: ({ section }: { section: string }) => focusReportSection(servicesManager, section),
    },

    // "Generate report". Kept under its original name: it used to open the report modal, and the
    // agent may already call it. It now opens the panel and renders the report (same as updateReport).
    generateReport: { commandFn: () => updateReport(servicesManager) },
  };
}

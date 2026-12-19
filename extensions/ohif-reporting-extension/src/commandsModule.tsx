import { openReporting, updateReport } from './reportingActions';
import { createOhifReportingPanel } from './reportingPanel';

/**
 * Reporting commands. Anything the assistant can call by voice must be listed (with its name)
 * in the Assistant backend's tool definitions: frontend commands carry no schema of their own.
 *
 * Signing stays an explicit click: the Assistant's `signReport` (registered with the
 * other Assistant commands in reporting/assistant/commands.ts) only opens the Sign confirmation popup,
 * and the report is signed when the radiologist presses Sign in it.
 */
export default function commandsModule({ servicesManager }) {
  const panel = createOhifReportingPanel(servicesManager);

  return {
    // The toolbar button: collapsed -> docked (through the open path), otherwise -> collapsed.
    toggleReporting: { commandFn: () => panel.toggle() },
    // Always runs the open path (availability check, Assistant on, ensureSession); an expanded panel stays expanded.
    openReporting: { commandFn: () => openReporting(servicesManager) },
    dockReporting: { commandFn: () => servicesManager.services.reportingStateService.dock() },
    expandReporting: { commandFn: () => servicesManager.services.reportingStateService.expand() },
    collapseReporting: { commandFn: () => panel.setLayout('collapsed') },

    // Generate / Update report. Also the voice command "generate report".
    updateReport: { commandFn: () => updateReport(servicesManager) },

    // The assistant points at the template section it is asking about.
    focusReportSection: {
      commandFn: ({ section }: { section: string }) => panel.focusSection(section),
    },

    // "Generate report". Kept under its original name: it used to open the report modal, and the
    // agent may already call it. It now opens the panel and renders the report (same as updateReport).
    generateReport: { commandFn: () => updateReport(servicesManager) },
  };
}

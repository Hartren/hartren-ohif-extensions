/**
 * Host-facing ReportingPanel layout adapter for OHIF.
 *
 * Maps the ReportingPanel layout contract (collapsed | docked | expanded, setLayout, toggle,
 * focusSection, onLayoutChanged) onto ReportingStateService and the openReporting session gate.
 */
import { focusReportSection, openReporting } from './reportingActions';
import type { ReportingMode } from './services/ReportingStateService/reportingState';

export type ReportingPanelLayout = 'collapsed' | 'docked' | 'expanded';

export interface ReportingPanelLayoutChangedEvent {
  readonly layout: ReportingPanelLayout;
  readonly previous: ReportingPanelLayout;
}

export interface OhifReportingPanel {
  readonly layout: ReportingPanelLayout;
  readonly available: boolean;
  setLayout(layout: ReportingPanelLayout): Promise<boolean>;
  toggle(): Promise<boolean>;
  focusSection(section: string): Promise<boolean>;
  onLayoutChanged(listener: (event: ReportingPanelLayoutChangedEvent) => void): () => void;
}

function modeToLayout(mode: ReportingMode | string): ReportingPanelLayout {
  if (mode === 'expanded') return 'expanded';
  if (mode === 'docked') return 'docked';
  return 'collapsed';
}

export function createOhifReportingPanel(servicesManager: any): OhifReportingPanel {
  const getStateService = () => servicesManager.services.reportingStateService;

  return {
    get layout(): ReportingPanelLayout {
      return modeToLayout(getStateService().getState().mode);
    },
    get available(): boolean {
      return Boolean(getStateService().getState().available);
    },
    async setLayout(layout: ReportingPanelLayout): Promise<boolean> {
      const stateService = getStateService();
      if (layout === 'collapsed') {
        stateService.collapse();
        return true;
      }
      const leavingCollapsed = modeToLayout(stateService.getState().mode) === 'collapsed';
      if (leavingCollapsed) {
        const opened = await openReporting(servicesManager);
        if (layout === 'expanded' && stateService.getState().mode !== 'rail') {
          stateService.expand();
        }
        return opened;
      }
      if (layout === 'expanded') {
        stateService.expand();
      } else {
        stateService.dock();
      }
      return true;
    },
    async toggle(): Promise<boolean> {
      return this.layout === 'collapsed' ? this.setLayout('docked') : this.setLayout('collapsed');
    },
    async focusSection(section: string): Promise<boolean> {
      return focusReportSection(servicesManager, section);
    },
    onLayoutChanged(listener: (event: ReportingPanelLayoutChangedEvent) => void): () => void {
      const stateService = getStateService();
      let previous = modeToLayout(stateService.getState().mode);
      const sub = stateService.subscribe(stateService.EVENTS?.STATE_CHANGED ?? 'event::ReportingStateService:stateChanged', (state: { mode?: ReportingMode }) => {
        const next = modeToLayout(state?.mode ?? stateService.getState().mode);
        if (next !== previous) {
          const event: ReportingPanelLayoutChangedEvent = { layout: next, previous };
          previous = next;
          listener(event);
        }
      });
      return () => {
        sub?.unsubscribe?.();
      };
    },
  };
}

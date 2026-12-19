import fs from 'fs';
import path from 'path';
import { regenerateAfterAssistantTurns } from '../src/reportingActions';
import { AUTO_GENERATE_KEY, WARN_HAND_EDITS_KEY } from '../src/reporting/assistantEdits';

// One regenerate at the end of an Assistant turn that changed Report data.
function setup(overrides: Record<string, any> = {}) {
  let listener: ((turn: any) => void) | null = null;
  let starter: (() => void) | null = null;
  let revision = 0;
  const state = { updating: false, hasRendered: true, available: true };
  const reportingDataService: any = {
    isLocked: jest.fn(() => false),
    isGenerating: jest.fn(() => false),
    getLetterState: jest.fn(() => ({ hasLetter: true })),
    isReportStale: jest.fn(() => true),
    getDataRevision: jest.fn(() => revision),
    isHandEdited: jest.fn(() => false),
    requestGenerateConfirm: jest.fn(),
    updateReport: jest.fn(async () => true),
    isReady: () => true,
    getInitState: () => 'ready',
    initialize: jest.fn(),
    flushPendingEdits: jest.fn(async () => true),
    ...overrides,
  };
  const reportingStateService: any = {
    getState: () => state,
    setUpdating: jest.fn(),
    setView: jest.fn(),
    markRendered: jest.fn(),
    open: jest.fn(),
  };
  const ohifAssistantService: any = {
    onTurnEnd: jest.fn(fn => {
      listener = fn;
      return () => (listener = null);
    }),
    onTurnStart: jest.fn(fn => {
      starter = fn;
      return () => (starter = null);
    }),
    isAssistantEnabled: () => true,
    ensureSession: async () => true,
  };
  const servicesManager = {
    services: { reportingDataService, reportingStateService, ohifAssistantService, uiNotificationService: { show: jest.fn() }, assistantStateService: {} },
  };
  const stop = regenerateAfterAssistantTurns(servicesManager);
  // A turn that records something bumps the data revision before it ends.
  const emit = (turn: any, { changesData = true } = {}) => {
    starter?.();
    if (changesData) {
      revision += 1;
    }
    listener?.(turn);
  };
  return {
    emit,
    handEditNow: () => (revision += 1),
    stop,
    reportingDataService,
    reportingStateService,
    state,
    listening: () => !!listener || !!starter,
  };
}

beforeEach(() => window.localStorage.clear());

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

describe('regenerateAfterAssistantTurns', () => {
  it('starts Update report after a turn that wrote report data', async () => {
    const { emit, reportingStateService } = setup();
    emit({ toolCalls: 2, failed: false, sessionChanged: false });
    await settle();
    expect(reportingStateService.setUpdating).toHaveBeenCalledWith(true);
  });

  it('does nothing when Auto-generate is off, the turn failed, ran no tools or changed nothing', async () => {
    window.localStorage.setItem(AUTO_GENERATE_KEY, 'false');
    const off = setup();
    off.emit({ toolCalls: 2, failed: false, sessionChanged: false });
    expect(off.reportingStateService.setUpdating).not.toHaveBeenCalled();
    window.localStorage.clear();

    const failed = setup();
    failed.emit({ toolCalls: 2, failed: true, sessionChanged: false });
    failed.emit({ toolCalls: 0, failed: false, sessionChanged: false });
    failed.emit({ toolCalls: 1, failed: false, sessionChanged: true });
    expect(failed.reportingStateService.setUpdating).not.toHaveBeenCalled();

    const unchanged = setup({ isReportStale: jest.fn(() => false) });
    unchanged.emit({ toolCalls: 1, failed: false, sessionChanged: false });
    await settle();
    expect(unchanged.reportingStateService.setUpdating).not.toHaveBeenCalled();
  });

  it('asks first over hand edits while the warning is on, and goes ahead once it is off', async () => {
    const warned = setup({ isHandEdited: jest.fn(() => true) });
    warned.emit({ toolCalls: 1, failed: false, sessionChanged: false });
    expect(warned.reportingDataService.requestGenerateConfirm).toHaveBeenCalledTimes(1);
    expect(warned.reportingStateService.setUpdating).not.toHaveBeenCalled();

    window.localStorage.setItem(WARN_HAND_EDITS_KEY, 'false');
    const quiet = setup({ isHandEdited: jest.fn(() => true) });
    quiet.emit({ toolCalls: 1, failed: false, sessionChanged: false });
    await settle();
    expect(quiet.reportingDataService.requestGenerateConfirm).not.toHaveBeenCalled();
    expect(quiet.reportingStateService.setUpdating).toHaveBeenCalledWith(true);
  });

  it('a question only does not regenerate, even when the data was already out of date', async () => {
    const { emit, handEditNow, reportingStateService } = setup();
    handEditNow(); // edited by hand before the turn: the report is out of date
    emit({ toolCalls: 1, failed: false, sessionChanged: false }, { changesData: false }); // askReportExpert only
    await settle();
    expect(reportingStateService.setUpdating).not.toHaveBeenCalled();
    emit({ toolCalls: 1, failed: false, sessionChanged: false }); // the next turn records an edit
    await settle();
    expect(reportingStateService.setUpdating).toHaveBeenCalledWith(true);
  });

  it('stops listening when unbound', () => {
    const { emit, stop, reportingStateService, listening } = setup();
    stop();
    expect(listening()).toBe(false);
    emit({ toolCalls: 1, failed: false, sessionChanged: false });
    expect(reportingStateService.setUpdating).not.toHaveBeenCalled();
  });
});

describe('the Reporting column wiring', () => {
  const column = fs.readFileSync(path.join(__dirname, '../src/ReportingColumn/ReportingColumn.tsx'), 'utf8');
  const actions = fs.readFileSync(path.join(__dirname, '../src/reportingActions.ts'), 'utf8');

  it('shows the hand-edit warning only while it is on, with "Do not show this again" checked by default', () => {
    expect(column).toMatch(/state\.hasRendered && state\.handEdited && readSetting\(WARN_HAND_EDITS_KEY, true\)/);
    expect(column).toMatch(/data-testid="dont-show-again"\s+defaultChecked/);
    expect(column).toMatch(/action === 'generate'\) \{\s+setDialog\(null\);\s+await confirmGenerate\(servicesManager, dontShowAgainRef\.current\);/);
    expect(actions).toMatch(/export async function confirmGenerate[\s\S]{0,140}if \(dontShowAgain\) \{\s+writeSetting\(WARN_HAND_EDITS_KEY, false\);/);
  });

  it('has the Auto-generate option on the preview, and opens the warning for an Assistant turn', () => {
    expect(column).toMatch(/data-testid="auto-generate"/);
    expect(column).toMatch(/REPORTING_EVENTS\.GENERATE_CONFIRM_REQUESTED/);
  });

  // Auto-generate on the Report preview heading line; the warning's choice only on its popup.
  it('puts Auto-generate on the Report preview heading line (docked tab row and expanded heading), not a row of its own', () => {
    expect(column).toMatch(/<span className="rpt-split-head rpt-split-head--preview">[\s\S]{0,200}\{autoGenerateOption\}/);
    expect(column).toMatch(/<\/div>\s*\{state\.view === 'reporting' && autoGenerateOption\}\s*<\/div>/);
    expect(column).not.toMatch(/rpt-generate-options/);
    // The expanded heading row is no longer hidden from screen readers as a whole: it holds a control.
    expect(column).not.toMatch(/className="rpt-split-heads" aria-hidden="true"/);
  });

  it('has no hand-edit warning checkbox outside the popup; the popup keeps its own', () => {
    expect(column).not.toMatch(/data-testid="warn-hand-edits"/);
    expect(column).not.toMatch(/Warn before overwriting hand edits/);
    expect(column.match(/type="checkbox"/g)).toHaveLength(2); // Auto-generate and "Do not show this again"
    expect(column).toMatch(/<label className="rpt-dont-show">[\s\S]{0,200}data-testid="dont-show-again"/);
  });

  it('keeps each checkbox next to its text on a phone (no stretched box, no spread-out label)', () => {
    const css = fs.readFileSync(path.join(__dirname, '../src/ReportingColumn/ReportingColumn.css'), 'utf8');
    const rule = (selector: string) => css.match(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
    expect(rule('.rpt-auto-generate,\n.rpt-dont-show')).toMatch(/justify-content:\s*flex-start/);
    expect(rule('.rpt-auto-generate input,\n.rpt-dont-show input')).toMatch(/flex:\s*0 0 auto;[\s\S]*width:\s*auto/);
  });

  it('tells the Assistant after each Generate and registers the Silent check', () => {
    expect(actions).toMatch(/REPORTING_EVENTS\.REPORT_GENERATED[\s\S]{0,80}sendReportGeneratedContext/);
    expect(actions).toMatch(/isAssistantSilent: \(\) =>/);
    expect(actions).toMatch(/unsubscribers\.push\(regenerateAfterAssistantTurns\(servicesManager\)\)/);
  });
});

import { rawTemplate } from '../__fixtures__/templates';
import ReportingDataService, { REMOVAL_QUESTION_TIMEOUT_MS } from '../../src/reporting/service/ReportingDataService';
import { createAssistantCommands } from '../../src/reporting/assistant/commands';
import { confirmGenerate, openSignConfirmation, regenerateAfterAssistantTurns } from '../../src/reportingActions';
import { WARN_HAND_EDITS_KEY, readSetting, writeSetting } from '../../src/reporting/assistantEdits';
import { initialReportingState } from '../../src/services/ReportingStateService/reportingState';
// The shared SDK parity cases (a generated copy; do not edit it here).
import { PARITY_CASES, runParityCase } from './sdkParity.generated';

// SDK behavior parity: the shared parity cases run against the OHIF extension as it is today.
// Delete uses the real ReportingDataService and the Assistant commands. Generate is the turn-end
// auto-generate (the extension registers no generateReport Assistant tool); confirming its warning runs
// the Reporting column's own Confirm handler (confirmGenerate). Sign is the Assistant's signReport
// with the real openSignConfirmation. Synthetic data only.

type Call = { kind: 'delete'; itemId: string } | { kind: 'generate' } | { kind: 'sign' };
type Dialog = 'delete' | 'overwrite' | 'sign' | null;

async function makeOhifHarness() {
  // The delete question's 2-minute timer, so "nobody answered" can be played without waiting.
  const realSetTimeout = global.setTimeout;
  const deleteTimers: Array<() => void> = [];
  global.setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) => {
    if (ms === REMOVAL_QUESTION_TIMEOUT_MS) {
      deleteTimers.push(fn);
    }
    return realSetTimeout(fn, ms, ...rest);
  }) as typeof setTimeout;

  let stored: Array<{ itemID: string; itemType: string; itemText: string; organ?: string }> = [];
  const log: Call[] = [];
  let mark = 0;
  let dialog: Dialog = null;
  let handEdited = false;
  let revision = 0;

  // Delete: the real data service over a fake API.
  const api: any = {
    getReport: jest.fn(async () => ({ reportID: 'r1', items: stored.map(item => ({ ...item })) })),
    createReport: jest.fn(async () => ({ reportID: 'created', items: [] })),
    listTemplates: jest.fn(async () => [rawTemplate()]),
    getUserData: jest.fn(async () => ({})),
    deleteItem: jest.fn(async (_session: string, _report: string, itemId: string) => {
      log.push({ kind: 'delete', itemId });
      stored = stored.filter(item => item.itemID !== itemId);
    }),
    createItem: jest.fn(async () => ({ itemID: 'N1', itemType: 'Finding', itemText: 'x' })),
  };
  const service = new ReportingDataService({ api });

  // Generate and sign: the action functions over the services they read.
  const state = { ...initialReportingState, available: true, mode: 'docked', hasRendered: true, isStale: false, status: 'draft', updating: false, saving: false };
  let turnEnd: ((turn: unknown) => void) | null = null;
  let turnStart: (() => void) | null = null;
  const reportingDataService: any = {
    isLocked: () => false,
    isGenerating: () => false,
    getLetterState: () => ({ hasLetter: true }),
    isReportStale: () => true,
    getDataRevision: () => revision,
    isHandEdited: () => handEdited,
    requestGenerateConfirm: () => {
      dialog = 'overwrite';
    },
    updateReport: jest.fn(async () => {
      log.push({ kind: 'generate' });
      handEdited = false;
      return true;
    }),
    isReady: () => true,
    getInitState: () => 'ready',
    initialize: () => undefined,
    flushPendingEdits: async () => true,
    requestSignConfirm: () => {
      dialog = 'sign';
    },
    sign: jest.fn(async () => {
      log.push({ kind: 'sign' });
      return true;
    }),
  };
  const servicesManager = {
    services: {
      reportingDataService,
      reportingStateService: {
        getState: () => state,
        setUpdating: (updating: boolean) => {
          state.updating = updating;
        },
        setView: () => undefined,
        markRendered: () => undefined,
        open: () => undefined,
      },
      ohifAssistantService: {
        onTurnEnd: (fn: (turn: unknown) => void) => {
          turnEnd = fn;
          return () => (turnEnd = null);
        },
        onTurnStart: (fn: () => void) => {
          turnStart = fn;
          return () => (turnStart = null);
        },
        isAssistantEnabled: () => true,
        ensureSession: async () => true,
      },
      uiNotificationService: { show: () => undefined },
      assistantStateService: {},
    },
  };
  const stopTurns = regenerateAfterAssistantTurns(servicesManager);
  const commands: any = createAssistantCommands(service, { openSignConfirmation: () => openSignConfirmation(servicesManager) });

  return {
    deleteTimeoutMs: REMOVAL_QUESTION_TIMEOUT_MS,
    async arrange({ items, handEdited: edited = false, overwriteWarningOff = false }: any) {
      window.localStorage.clear();
      if (overwriteWarningOff) {
        writeSetting(WARN_HAND_EDITS_KEY, false);
      }
      stored = items.map((item: any) => ({ itemID: item.itemId, itemType: item.itemType, itemText: item.itemText, ...(item.itemType === 'Finding' ? { organ: 'Other' } : {}) }));
      service.setSession({ sessionId: 's1', reportId: 'r1' });
      await service.initialize();
      handEdited = edited;
      mark = log.length;
    },
    callTool(tool: string, args: Record<string, unknown> = {}): Promise<string> {
      if (tool === 'generateReport') {
        // An Assistant turn that changed report data ends; the extension regenerates.
        turnStart?.();
        revision += 1;
        turnEnd?.({ toolCalls: 1, failed: false, sessionChanged: false });
        return Promise.resolve('');
      }
      return Promise.resolve(commands[tool].commandFn(args)).then(answer => String(answer ?? ''));
    },
    settle: () => new Promise<void>(resolve => realSetTimeout(resolve, 0)),
    openDialog: (): Dialog => (service.getRemovalQuestion() ? 'delete' : dialog),
    async answer(choice: 'confirm' | 'cancel') {
      if (service.getRemovalQuestion()) {
        service.answerRemoval(choice === 'confirm');
        return;
      }
      const open = dialog;
      dialog = null;
      if (open === 'overwrite' && choice === 'confirm') {
        // The column's Confirm handler; "Do not show this again" is checked by default.
        await confirmGenerate(servicesManager, true);
        if (readSetting(WARN_HAND_EDITS_KEY, true)) {
          throw new Error('Confirm with "Do not show this again" left the warning on');
        }
      }
    },
    async expireDialog() {
      const fire = deleteTimers[deleteTimers.length - 1];
      if (!fire) {
        throw new Error('the delete question has no timer');
      }
      fire();
    },
    calls: () => log.slice(mark),
    storedItemIds: async () => stored.map(item => item.itemID),
    async dispose() {
      stopTurns();
      window.localStorage.clear();
      global.setTimeout = realSetTimeout;
    },
  };
}

describe('SDK behavior parity on the OHIF extension', () => {
  for (const parityCase of PARITY_CASES) {
    it(parityCase.id + ' ' + parityCase.row + ': ' + parityCase.title, () => runParityCase(parityCase, makeOhifHarness as any));
  }
});

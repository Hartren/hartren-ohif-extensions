// GENERATED from the SDK parity suite (src/testing/parity/suite.ts, 3865e9d) by scripts/export-parity.mjs.
// Do not edit here: change the suite in the SDK and export it again.
/**
 * The shared behavior parity suite. One set of cases runs through thin adapters: today's
 * hosts (the OHIF extension, the standalone report editor) and the new SDK. Each case checks only what an outsider sees:
 * the Assistant's answer, the dialog shown, the API request sent and the stored result.
 *
 * Self-contained on purpose (no imports, no test framework): scripts/export-parity.mjs copies it as
 * plain JavaScript into the old hosts' test folders, so jest, node and vitest all run the same cases.
 */
export const PARITY_ROWS = [
    {
        row: 'deleteReportItem',
        oldBehavior: 'Always asks first: Delete/Keep dialog, 2-minute timeout, nothing deleted until Delete',
        sdkHome: 'core ReportCommands + ConfirmPresenter.confirmDelete',
    },
    {
        row: 'generateReport',
        oldBehavior: 'Confirms only when the report body has hand edits and "don\'t show again" is not set; otherwise runs directly',
        sdkHome: 'core ReportCommands + ConfirmPresenter.confirmOverwrite',
    },
    {
        row: 'signReport',
        oldBehavior: 'Opens the Sign confirmation, never signs',
        sdkHome: 'core ReportCommands + ConfirmPresenter.confirmSign',
    },
];
function check(ok, message) {
    if (!ok)
        throw new Error(message);
}
const ITEMS = [
    { itemId: 'f1', itemType: 'Finding', itemText: 'Synthetic finding.' },
    { itemId: 'i1', itemType: 'Impression', itemText: 'Synthetic impression.' },
];
const deletes = (h) => h.calls().filter(call => call.kind === 'delete');
const generates = (h) => h.calls().filter(call => call.kind === 'generate');
const signs = (h) => h.calls().filter(call => call.kind === 'sign');
const KEPT = 'Not deleted. The radiologist kept the item.';
export const PARITY_CASES = [
    {
        id: 'P-DEL-1',
        row: 'deleteReportItem',
        title: 'asks first: the Delete/Keep dialog opens and nothing is deleted before an answer',
        async run(h) {
            await h.arrange({ items: ITEMS });
            const answer = h.callTool('deleteReportItem', { itemID: 'f1' });
            await h.settle();
            check(h.openDialog() === 'delete', 'expected the delete dialog, got ' + h.openDialog());
            check(deletes(h).length === 0, 'a delete request was sent before the answer');
            check((await h.storedItemIds()).includes('f1'), 'the item is gone before the answer');
            await h.answer('cancel');
            await answer;
        },
    },
    {
        id: 'P-DEL-2',
        row: 'deleteReportItem',
        title: 'Delete removes the item: one delete request, item gone, "Deleted the finding."',
        async run(h) {
            await h.arrange({ items: ITEMS });
            const answer = h.callTool('deleteReportItem', { itemID: 'f1' });
            await h.settle();
            await h.answer('confirm');
            const text = await answer;
            await h.settle();
            check(text === 'Deleted the finding.', 'answer was: ' + text);
            check(JSON.stringify(deletes(h)) === JSON.stringify([{ kind: 'delete', itemId: 'f1' }]), 'delete requests: ' + JSON.stringify(deletes(h)));
            check(!(await h.storedItemIds()).includes('f1'), 'the item is still stored');
            check(h.openDialog() === null, 'the dialog is still open');
        },
    },
    {
        id: 'P-DEL-3',
        row: 'deleteReportItem',
        title: 'Keep keeps the item and tells the Assistant',
        async run(h) {
            await h.arrange({ items: ITEMS });
            const answer = h.callTool('deleteReportItem', { itemID: 'i1' });
            await h.settle();
            await h.answer('cancel');
            const text = await answer;
            check(text === KEPT, 'answer was: ' + text);
            check(deletes(h).length === 0, 'a delete request was sent');
            check((await h.storedItemIds()).includes('i1'), 'the item is gone');
        },
    },
    {
        id: 'P-DEL-4',
        row: 'deleteReportItem',
        title: 'no answer in 2 minutes keeps the item',
        async run(h) {
            check(h.deleteTimeoutMs === 120_000, 'delete timeout is ' + h.deleteTimeoutMs);
            await h.arrange({ items: ITEMS });
            const answer = h.callTool('deleteReportItem', { itemID: 'f1' });
            await h.settle();
            check(h.openDialog() === 'delete', 'expected the delete dialog');
            await h.expireDialog();
            const text = await answer;
            await h.settle();
            check(text === KEPT, 'answer was: ' + text);
            check(deletes(h).length === 0, 'a delete request was sent');
            check(h.openDialog() === null, 'the dialog is still open');
        },
    },
    {
        id: 'P-GEN-1',
        row: 'generateReport',
        title: 'no hand edits: generates directly, no dialog',
        async run(h) {
            await h.arrange({ items: ITEMS });
            const answer = h.callTool('generateReport');
            await h.settle();
            await answer;
            await h.settle();
            check(h.openDialog() === null, 'a dialog opened: ' + h.openDialog());
            check(generates(h).length === 1, 'generate requests: ' + generates(h).length);
        },
    },
    {
        id: 'P-GEN-2',
        row: 'generateReport',
        title: 'hand edits: the overwrite warning opens first; Cancel sends nothing',
        async run(h) {
            await h.arrange({ items: ITEMS, handEdited: true });
            const answer = h.callTool('generateReport');
            await h.settle();
            check(h.openDialog() === 'overwrite', 'expected the overwrite warning, got ' + h.openDialog());
            check(generates(h).length === 0, 'generated before the answer');
            await h.answer('cancel');
            await answer;
            await h.settle();
            check(generates(h).length === 0, 'generated after Cancel');
            check(h.openDialog() === null, 'the dialog is still open');
        },
    },
    {
        id: 'P-GEN-3',
        row: 'generateReport',
        title: 'hand edits: confirming the warning generates once',
        async run(h) {
            await h.arrange({ items: ITEMS, handEdited: true });
            const answer = h.callTool('generateReport');
            await h.settle();
            check(h.openDialog() === 'overwrite', 'expected the overwrite warning');
            await h.answer('confirm');
            await answer;
            await h.settle();
            check(generates(h).length === 1, 'generate requests: ' + generates(h).length);
        },
    },
    {
        id: 'P-GEN-4',
        row: 'generateReport',
        title: 'hand edits with "don\'t show again" set: generates directly',
        async run(h) {
            await h.arrange({ items: ITEMS, handEdited: true, overwriteWarningOff: true });
            const answer = h.callTool('generateReport');
            await h.settle();
            await answer;
            await h.settle();
            check(h.openDialog() === null, 'a dialog opened: ' + h.openDialog());
            check(generates(h).length === 1, 'generate requests: ' + generates(h).length);
        },
    },
    {
        id: 'P-SIGN-1',
        row: 'signReport',
        title: 'opens the Sign confirmation and never signs',
        async run(h) {
            await h.arrange({ items: ITEMS });
            const text = await h.callTool('signReport');
            await h.settle();
            check(text !== '', 'no answer to the Assistant');
            check(h.openDialog() === 'sign', 'expected the Sign confirmation, got ' + h.openDialog());
            await h.settle();
            check(signs(h).length === 0, 'the report was signed by the command');
            await h.answer('cancel');
            await h.settle();
            check(signs(h).length === 0, 'the report was signed after Cancel');
        },
    },
];
/** Runs one case on a fresh harness and always disposes it. */
export async function runParityCase(parityCase, makeHarness) {
    const harness = await makeHarness();
    try {
        await parityCase.run(harness);
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error('[' + parityCase.id + '] ' + message);
    }
    finally {
        await harness.dispose();
    }
}

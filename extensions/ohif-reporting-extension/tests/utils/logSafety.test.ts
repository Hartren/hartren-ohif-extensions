import { join } from 'path';
import { consoleCalls, errorNames, sourceFiles, stripComments, unsafeConsoleCalls, unsafeReason } from './consoleCalls';

const SRC = join(__dirname, '../../src');

describe('console calls under src', () => {
  it('scans the whole source tree', () => {
    expect(sourceFiles(SRC).length).toBeGreaterThan(5);
  });

  it('log no raw errors, messages or stacks', () => {
    expect(unsafeConsoleCalls(SRC)).toEqual([]);
  });
});

describe('the source check itself', () => {
  const names = errorNames('try {} catch (failureX) {} p.catch(problem => 1);');

  it.each([
    "console.error('failed:', error);",
    "console.info(err);",
    "console.debug('x ' + e);",
    "console.warn(`failed: ${error}`);",
    "console.log(`failed: ${err.message}`);",
    "console.error('failed', error.message);",
    "console.error(error.stack);",
    "console.trace('failed', failureX);",
    "console.error('failed', problem);",
    "console.error('failed', String(error));",
    "console.error('failed', JSON.stringify(err));",
    "console.error('failed', err.response);",
    "console.warn('failed', apiError);",
    "console.error(\n  'failed',\n  error\n);",
    "console.warn('Sign refused:', apiError.missingFields);",
    "console.info('empty required', emptyRequiredFields(root));",
    "console.debug(emptyRequiredFieldList(root));",
  ])('flags %s', call => {
    const [found] = consoleCalls(call);
    expect(found).toBeDefined();
    expect(unsafeReason(found, names)).not.toBeNull();
  });

  it.each([
    "console.error('failed:', errorLabel(error));",
    "console.error(`failed: ${res.status}`);",
    "console.warn(`A listener of ${event} failed:`, errorLabel(err));",
    "console.info('****** LAYOUT_CHANGED');",
    "console.log('Deferring init: no token (yet)');",
  ])('allows %s', call => {
    const [found] = consoleCalls(call);
    expect(unsafeReason(found, names)).toBeNull();
  });

  it('ignores commented-out calls', () => {
    expect(consoleCalls(stripComments('// console.info(error);\n/* console.error(err); */'))).toEqual([]);
  });
});

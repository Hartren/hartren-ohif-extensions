import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * saveAndPrint.ts is shared with the standalone report editor
 * (its own copy), whose test pins the same hash. A change to one copy must
 * be made to both, with this pin and that one updated together.
 */
const SHARED_SAVE_AND_PRINT_SHA256 = '9237f0ed34fbaf74e032bfd9b33ffb2821e3235fd761276b97e902366e558ff8';

it('saveAndPrint.ts is byte-identical to the standalone report editor copy (pinned hash)', () => {
  const file = readFileSync(join(__dirname, '../../../src/reporting/template/saveAndPrint.ts'));
  expect(createHash('sha256').update(file).digest('hex')).toBe(SHARED_SAVE_AND_PRINT_SHA256);
});

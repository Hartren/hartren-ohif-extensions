import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * exportPdf.ts is shared with the standalone report editor
 * (its own copy), whose test pins the same hash. A change to one copy must be
 * made to both, with this pin and that one updated together, so the viewer and the standalone report editor
 * always produce the same PDF.
 */
const SHARED_EXPORT_PDF_SHA256 = '08e39654b6ce2333322f4f05f325971a1e6df247b18d454d3f64010425df2dbe';

it('exportPdf.ts is byte-identical to the standalone report editor copy (pinned hash)', () => {
  const file = readFileSync(join(__dirname, '../../../src/reporting/template/exportPdf.ts'));
  expect(createHash('sha256').update(file).digest('hex')).toBe(SHARED_EXPORT_PDF_SHA256);
});

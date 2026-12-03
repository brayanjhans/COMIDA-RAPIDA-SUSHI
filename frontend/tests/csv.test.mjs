import test from 'node:test';
import assert from 'node:assert/strict';
import { csvCell, toCsv } from '../src/csv.js';

test('CSV: una nota que parece fórmula queda como texto', () => {
  assert.equal(csvCell('=HYPERLINK("http://x","clic")'), `"'=HYPERLINK(""http://x"",""clic"")"`);
  assert.equal(csvCell('+51 987'), `"'+51 987"`);
  assert.equal(csvCell('@cmd'), `"'@cmd"`);
  assert.equal(csvCell('-sin cebolla'), `"'-sin cebolla"`);
});
test('CSV: números y texto normal no cambian', () => {
  assert.equal(csvCell(-12.5), '"-12.5"');
  assert.equal(csvCell('-3.00'), '"-3.00"');
  assert.equal(csvCell('Sin cebolla'), '"Sin cebolla"');
  assert.equal(csvCell(null), '""');
  assert.ok(toCsv([['a', 'b'], ['c']]).startsWith('﻿"a";"b"\r\n"c"'));
});

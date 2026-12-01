import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CODE128_PATTERNS, code128Values, encodeCode128 } from '../src/lib/code128.ts';

/** Decodes widths back to text (code set B) and checks the checksum, as a scanner would. */
function decode(widths: number[]): string {
  const symbols: number[] = [];
  let i = 0;
  while (i < widths.length) {
    const len = widths.length - i === 7 ? 7 : 6;
    const pattern = widths.slice(i, i + len).join('');
    const value = CODE128_PATTERNS.indexOf(pattern as (typeof CODE128_PATTERNS)[number]);
    assert.ok(value >= 0, `Unknown pattern ${pattern}`);
    symbols.push(value);
    i += len;
  }
  assert.equal(symbols[0], 104, 'Start B');
  assert.equal(symbols.at(-1), 106, 'Stop');
  const data = symbols.slice(1, -2);
  const checksum = data.reduce((s, v, k) => s + v * (k + 1), 104) % 103;
  assert.equal(symbols.at(-2), checksum, 'Checksum');
  return data.map((v) => String.fromCharCode(v + 32)).join('');
}

test('every Code 128 pattern is 11 modules wide (stop 13) and patterns are unique', () => {
  assert.equal(CODE128_PATTERNS.length, 107);
  CODE128_PATTERNS.forEach((p, v) => assert.equal([...p].reduce((s, d) => s + Number(d), 0), v === 106 ? 13 : 11, `value ${v}`));
  assert.equal(new Set(CODE128_PATTERNS).size, 107);
});

test('known checksum (Wikipedia example PJJ123C)', () => {
  const values = code128Values('PJJ123C');
  assert.deepEqual(values.slice(0, 8), [104, 48, 42, 42, 17, 18, 19, 35]);
  assert.equal(values.at(-2), 55);
});

test('admission numbers and UHIDs round-trip through the barcode', () => {
  for (const text of ['IPD/2026/0042', 'ADM-000123', 'MRD100', 'a b~{}']) assert.equal(decode(encodeCode128(text)), text);
});

test('characters a scanner cannot carry are refused', () => {
  assert.throws(() => encodeCode128(''));
  assert.throws(() => encodeCode128('é'));
  assert.throws(() => encodeCode128('tab\there'));
});

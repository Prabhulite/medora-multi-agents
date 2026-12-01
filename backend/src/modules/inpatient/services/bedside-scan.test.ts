import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gtinOf, normalizeScan, wristbandMatches } from './bedside-scan.js';

test('scans are normalised: spaces, case and scanner symbology prefixes', () => {
  assert.equal(normalizeScan(' adm-000123 '), 'ADM-000123');
  assert.equal(normalizeScan(']C1ADM-000123'), 'ADM-000123');
  assert.equal(normalizeScan(']E08901234567890'), '8901234567890');
  assert.equal(normalizeScan(null), '');
});

test('GTIN is read from GS1 data and EAN codes', () => {
  assert.equal(gtinOf('(01)08901234567890(17)261231(10)B123'), '08901234567890');
  assert.equal(gtinOf('010890123456789017261231'), '08901234567890');
  assert.equal(gtinOf('8901234567890'), '08901234567890', 'EAN-13 padded to 14');
  assert.equal(gtinOf('MED-PARA650'), null);
});

test('wristband matches the admission number or the MRD/UHID, nothing else', () => {
  assert.ok(wristbandMatches('ipd/2026/0042', 'IPD/2026/0042', 'MRD100'));
  assert.ok(wristbandMatches('mrd100', 'IPD/2026/0042', 'MRD100'));
  assert.ok(!wristbandMatches('IPD/2026/0043', 'IPD/2026/0042', 'MRD100'));
  assert.ok(!wristbandMatches('', 'IPD/2026/0042', 'MRD100'));
  assert.ok(!wristbandMatches('MRD100', 'IPD/2026/0042', null));
});

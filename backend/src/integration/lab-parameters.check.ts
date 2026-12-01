import assert from 'node:assert/strict';
import type { CheckContext } from './context.js';

/** Multi-parameter lab tests: catalog parameters, one value per parameter, High/Low flags, summary line, names on the order. */
export default async function check(ctx: CheckContext) {
  const tag = Date.now().toString().slice(-6);
  const cbc = [
    { name: 'Haemoglobin', unit: 'g/dL', low: 13, high: 17 },
    { name: 'Total WBC', unit: '/cumm', low: 4000, high: 11000 },
    { name: 'Platelets', unit: 'lakh/cumm', low: 1.5, high: 4.5 },
    { name: 'Blood group', unit: null, low: null, high: null, range: 'A / B / AB / O' },
  ];
  assert.equal((await ctx.request('POST', '/api/laboratory/tests', { testCode: `BAD${tag}`, testName: 'Bad range', priority: 'routine', turnaroundHours: 4, price: 10, parameters: [{ name: 'X', low: 5, high: 1 }] })).status, 422, 'Low above high refused');
  assert.equal((await ctx.request('POST', '/api/laboratory/tests', { testCode: `DUP${tag}`, testName: 'Duplicate', priority: 'routine', turnaroundHours: 4, price: 10, parameters: [{ name: 'Hb' }, { name: 'hb' }] })).status, 422, 'Duplicate parameter names refused');
  const test = await ctx.ok('POST', '/api/laboratory/tests', { testCode: `CBC${tag}`, testName: 'CBC parameters', category: 'Haematology', priority: 'routine', turnaroundHours: 4, price: 300, parameters: cbc }, 201);
  assert.equal(test.parameters.length, 4);
  const patient = await ctx.ok('POST', '/api/patients', { firstName: 'Labparam', lastName: 'Check', gender: 'female', ageYears: 30, createVisit: false, contact: { mobileNumber: '9876500091' } }, 201);
  const order = await ctx.ok('POST', '/api/laboratory/orders', { patientId: patient.id, testId: test.id }, 201);
  assert.equal(order.testParameters.length, 4, 'Order carries the parameter list for entry');
  await ctx.ok('PATCH', `/api/laboratory/orders/${order.id}/collect`, { specimenLabel: `EDTA-${tag}` });
  assert.equal((await ctx.request('PATCH', `/api/laboratory/orders/${order.id}/result`, { resultValues: [{ name: 'Glucose', value: '90' }] })).status, 422, 'Unknown parameter refused');
  assert.equal((await ctx.request('PATCH', `/api/laboratory/orders/${order.id}/result`, {})).status, 422, 'Empty result refused');
  const saved = await ctx.ok('PATCH', `/api/laboratory/orders/${order.id}/result`, { resultValues: [{ name: 'Haemoglobin', value: '11.2' }, { name: 'Total WBC', value: '12,400' }, { name: 'Platelets', value: '2.6' }, { name: 'Blood group', value: 'B positive' }], resultNotes: 'Mild anaemia' });
  const v = (name: string) => saved.resultValues.find((r: { name: string }) => r.name === name);
  assert.equal(v('Haemoglobin').flag, 'L'); assert.equal(v('Total WBC').flag, 'H'); assert.equal(v('Platelets').flag, null); assert.equal(v('Blood group').flag, null);
  assert.equal(v('Haemoglobin').unit, 'g/dL', 'Unit copied from the test');
  assert.match(saved.resultValue, /Haemoglobin 11\.2 g\/dL \(L\)/);
  assert.ok(saved.resultedByName, 'Order names who entered the result');
  const listed = (await ctx.ok('GET', `/api/laboratory/worklist?search=${order.orderNumber}`)).items.find((o: { id: number }) => o.id === order.id);
  assert.equal(listed.resultedByName, saved.resultedByName, 'Worklist rows carry the names too (used by the printed report)');
  // Editing the test's parameters is recorded as a catalog revision; single-value tests still work.
  await ctx.ok('PATCH', `/api/laboratory/tests/${test.id}`, { parameters: [...cbc, { name: 'ESR', unit: 'mm/hr', low: 0, high: 15 }] });
  const plain = await ctx.ok('POST', '/api/laboratory/tests', { testCode: `RBS${tag}`, testName: 'Plain sugar', priority: 'routine', turnaroundHours: 2, price: 80 }, 201);
  const plainOrder = await ctx.ok('POST', '/api/laboratory/orders', { patientId: patient.id, testId: plain.id }, 201);
  await ctx.ok('PATCH', `/api/laboratory/orders/${plainOrder.id}/collect`, { specimenLabel: `FL-${tag}` });
  assert.equal((await ctx.request('PATCH', `/api/laboratory/orders/${plainOrder.id}/result`, { resultValues: [{ name: 'X', value: '1' }] })).status, 422, 'Parameters refused for a single-value test');
  const single = await ctx.ok('PATCH', `/api/laboratory/orders/${plainOrder.id}/result`, { resultValue: '96', resultUnit: 'mg/dL', referenceRange: '70 - 140' });
  assert.equal(single.resultValues, null); assert.equal(single.resultValue, '96');
  // Save & send with the critical flag: final at once, flagged critical (the doctor is notified).
  const criticalOrder = await ctx.ok('POST', '/api/laboratory/orders', { patientId: patient.id, testId: plain.id }, 201);
  await ctx.ok('PATCH', `/api/laboratory/orders/${criticalOrder.id}/collect`, { specimenLabel: `CR-${tag}` });
  const sentCritical = await ctx.ok('PATCH', `/api/laboratory/orders/${criticalOrder.id}/result`, { resultValue: '600', resultUnit: 'mg/dL', release: true, criticalResult: true });
  assert.equal(sentCritical.status, 'completed', 'Sent in one step'); assert.equal(sentCritical.criticalResult, true, 'Critical flag kept');
  assert.equal((await ctx.request('PATCH', `/api/laboratory/orders/${criticalOrder.id}/result`, { resultValue: '601' })).status, 409, 'A sent result cannot be edited');
  assert.ok(sentCritical.verifiedAt && sentCritical.completedAt, 'Confirmed and released by the same person in one step');

  // Ready-made catalog: every entry is valid, loading it twice adds nothing the second time, and its tests flag results.
  const { LAB_CATALOG } = await import('../database/lab-catalog.js');
  const { checkLabCatalog, seedLabCatalog } = await import('../database/seed-lab-catalog.js');
  assert.deepEqual(checkLabCatalog(LAB_CATALOG), [], 'Catalog entries are valid');
  assert.ok(LAB_CATALOG.length >= 150, 'Catalog covers the common tests');
  await seedLabCatalog(ctx.dataSource);
  assert.equal((await seedLabCatalog(ctx.dataSource)).added, 0, 'Loading again adds nothing');
  const [lft] = await ctx.dataSource.query("SELECT id FROM laboratory_tests WHERE test_code = 'TFT'");
  const tftOrder = await ctx.ok('POST', '/api/laboratory/orders', { patientId: patient.id, testId: Number(lft.id) }, 201);
  await ctx.ok('PATCH', `/api/laboratory/orders/${tftOrder.id}/collect`, { specimenLabel: `TFT-${tag}` });
  const tft = await ctx.ok('PATCH', `/api/laboratory/orders/${tftOrder.id}/result`, { resultValues: [{ name: 'TSH', value: '9.8' }] });
  const tsh = tft.resultValues.find((r: { name: string }) => r.name === 'TSH');
  assert.equal(tsh.unit, 'µIU/mL'); assert.equal(tsh.flag, 'H', 'Catalog range flags a high TSH');
  assert.equal(Number((await ctx.dataSource.query('SELECT COUNT(*) AS n FROM laboratory_report_archives WHERE order_id = ?', [criticalOrder.id]))[0].n), 1, 'The sent report is archived');
}

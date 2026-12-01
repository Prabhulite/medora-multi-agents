import assert from 'node:assert/strict';
import type { CheckContext } from './context.js';

/** Prescribing safety: live review, serious alerts block saving until a reason is given, overrides are audited. */
export default async function check(ctx: CheckContext) {
  const tag = Date.now().toString().slice(-6);
  const addMedicine = async (brand: string, generic: string, strength: string, form = 'Tablet') => {
    const result = await ctx.dataSource.query('INSERT INTO medications (medicine_code, generic_name, brand_name, form, strength, unit, is_active) VALUES (?, ?, ?, ?, ?, ?, 1)', [`DS${tag}${brand.slice(0, 4).toUpperCase()}`, generic, `${brand} ${tag}`, form, strength, 'tablet']);
    return Number(result.insertId);
  };
  const warfarin = await addMedicine('Warf', 'Warfarin', '5 mg');
  const ibuprofen = await addMedicine('Brufen', 'Ibuprofen', '400 mg');
  const metronidazole = await addMedicine('Flagyl', 'Metronidazole', '400 mg');
  const pantoprazole = await addMedicine('Pantop', 'Pantoprazole', '40 mg');
  const omeprazole = await addMedicine('Omez', 'Omeprazole', '20 mg', 'Capsule');
  const methotrexate = await addMedicine('Folitrax', 'Methotrexate', '7.5 mg');
  const patient = await ctx.ok('POST', '/api/patients', { firstName: 'Safety', lastName: `Check${tag}`, gender: 'male', ageYears: 52, createVisit: false, contact: { mobileNumber: `98765${tag.slice(-5)}` } }, 201);
  const line = (medicationId: number, frequency = '1-0-1', dosage = '1') => ({ medicationId, dosage, frequency, durationDays: 5, quantity: 10, route: 'oral' });
  const rx = (items: unknown[], extra: Record<string, unknown> = {}) => ({ patientId: patient.id, diagnosis: 'Safety check', items, ...extra });

  // Live review while prescribing.
  const review = await ctx.ok('POST', '/api/op-prescriptions/safety-check', { patientId: patient.id, items: [line(warfarin, '0-0-1'), line(ibuprofen)] });
  const bleeding = review.alerts.find((a: { title: string }) => a.title === 'Bleeding risk');
  assert.equal(bleeding?.severity, 'major');
  assert.equal(review.overrideRequired, true);
  assert.deepEqual(review.currentMedicines, []);
  const quiet = await ctx.ok('POST', '/api/op-prescriptions/safety-check', { patientId: patient.id, items: [line(pantoprazole, '1-0-0')] });
  assert.equal(quiet.alerts.length, 0, 'A routine medicine raises nothing');

  // Saving: refused without a reason, or with a reason that is too short; saved and audited with one.
  const refused = await ctx.request('POST', '/api/op-prescriptions', rx([line(warfarin, '0-0-1'), line(ibuprofen)]));
  assert.equal(refused.status, 409);
  assert.match(refused.message ?? '', /serious safety alerts/);
  assert.equal((await ctx.request('POST', '/api/op-prescriptions', rx([line(warfarin, '0-0-1'), line(ibuprofen)], { safetyOverrideReason: 'ok' }))).status, 409, 'A token reason is not enough');
  const saved = await ctx.ok('POST', '/api/op-prescriptions', rx([line(warfarin, '0-0-1'), line(ibuprofen)], { safetyOverrideReason: 'Short 3-day course; INR checked today, PPI cover advised' }), 201);
  const [audit] = await ctx.dataSource.query("SELECT change_summary AS s, after_data AS d FROM patient_audit_logs WHERE patient_id = ? AND action = 'drug_safety_override' ORDER BY id DESC LIMIT 1", [patient.id]);
  assert.ok(audit, 'Override recorded in the patient audit log');
  assert.match(audit.s, new RegExp(saved.rxNumber));
  assert.match(audit.s, /Bleeding risk/);
  assert.equal(JSON.parse(audit.d).reason, 'Short 3-day course; INR checked today, PPI cover advised');

  // The saved medicines are now "current": a new antibiotic is checked against warfarin.
  const later = await ctx.ok('POST', '/api/op-prescriptions/safety-check', { patientId: patient.id, items: [line(metronidazole, '1-1-1')] });
  const inr = later.alerts.find((a: { title: string }) => a.title === 'Raised INR');
  assert.equal(inr?.severity, 'major');
  assert.ok(inr.medicines.some((m: string) => m.includes('already taking')), 'Current medicine named');
  assert.ok(later.currentMedicines.length >= 2);

  // Patient-chart prescriptions (one medicine at a time) are reviewed the same way.
  const chart = { patientId: patient.id, medicationId: metronidazole, medicineName: `Flagyl ${tag}`, dosage: '1', frequency: '1-1-1', durationDays: 5, quantityPrescribed: 15, route: 'oral' };
  assert.equal((await ctx.request('POST', '/api/pharmacy/prescriptions', chart)).status, 409);
  await ctx.ok('POST', '/api/pharmacy/prescriptions', { ...chart, safetyOverrideReason: 'Specialist advice; INR monitoring arranged' }, 201);

  // Moderate alerts (two PPIs) are shown but do not block.
  const ppis = await ctx.ok('POST', '/api/op-prescriptions/safety-check', { patientId: patient.id, items: [line(pantoprazole, '1-0-0'), line(omeprazole, '1-0-0')] });
  assert.ok(ppis.alerts.some((a: { title: string; severity: string }) => a.title === 'Two proton-pump inhibitors' && a.severity === 'moderate'));
  assert.equal(ppis.overrideRequired, false);

  // Daily methotrexate is stopped; weekly goes through.
  const daily = await ctx.ok('POST', '/api/op-prescriptions/safety-check', { patientId: patient.id, items: [line(methotrexate, '1-0-0')] });
  assert.ok(daily.alerts.some((a: { kind: string; severity: string }) => a.kind === 'frequency' && a.severity === 'major'));
  const weekly = await ctx.ok('POST', '/api/op-prescriptions/safety-check', { patientId: patient.id, items: [line(methotrexate, 'Weekly')] });
  assert.ok(!weekly.alerts.some((a: { kind: string }) => a.kind === 'frequency'));

  // Permission: the review needs prescribing rights.
  ctx.asLimitedUser();
  assert.equal((await ctx.request('POST', '/api/op-prescriptions/safety-check', { patientId: patient.id, items: [] })).status, 403);
  ctx.asAdmin();
  assert.equal((await ctx.request('POST', '/api/op-prescriptions/safety-check', { patientId: 99999999, items: [] })).status, 404);
}

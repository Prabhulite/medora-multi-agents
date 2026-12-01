import assert from 'node:assert/strict';
import type { CheckContext } from './context.js';
import { env } from '../config/env.js';

/** Ward barcode administration: wristband data, scan matching, wrong patient/medicine, early dose, scan policy. */
export default async function check(ctx: CheckContext) {
  const tag = Date.now().toString().slice(-6);
  const addMedicine = async (brand: string, generic: string) => Number((await ctx.dataSource.query('INSERT INTO medications (medicine_code, generic_name, brand_name, form, strength, unit, is_active) VALUES (?, ?, ?, ?, ?, ?, 1)', [`BC${tag}${brand.slice(0, 3).toUpperCase()}`, generic, `${brand} ${tag}`, 'Tablet', '500 mg', 'tablet'])).insertId);
  const amox = await addMedicine('Mox', 'Amoxicillin');
  const pcm = await addMedicine('Pacimol', 'Paracetamol');
  const ean = `890${tag}1234`;
  assert.equal((await ctx.ok('PATCH', `/api/pharmacy/medications/${amox}/barcode`, { barcode: ` ${ean} ` })).barcode, ean);
  assert.equal((await ctx.request('PATCH', `/api/pharmacy/medications/${pcm}/barcode`, { barcode: ean })).status, 409, 'One barcode, one medicine');

  const patient = await ctx.ok('POST', '/api/patients', { firstName: 'Wristband', lastName: `Check${tag}`, gender: 'female', ageYears: 61, createVisit: false, contact: { mobileNumber: `97654${tag.slice(-5)}` } }, 201);
  const other = await ctx.ok('POST', '/api/patients', { firstName: 'Other', lastName: `Bed${tag}`, gender: 'male', ageYears: 40, createVisit: false, contact: { mobileNumber: `97653${tag.slice(-5)}` } }, 201);
  const ward = await ctx.ok('POST', '/api/inpatient/wards', { code: `BCW${tag}`, name: `Barcode ward ${tag}`, wardType: 'general', floor: 1 }, 201);
  const beds = await ctx.ok('POST', `/api/inpatient/wards/${ward.id}/beds`, { numbers: [`BC1-${tag}`, `BC2-${tag}`] }, 201);
  const admission = await ctx.ok('POST', '/api/inpatient/admissions', { patientId: patient.id, bedId: beds[0].id }, 201);
  const otherAdmission = await ctx.ok('POST', '/api/inpatient/admissions', { patientId: other.id, bedId: beds[1].id }, 201);

  // Wristband print data.
  const band = await ctx.ok('GET', `/api/inpatient/admissions/${admission.id}/wristband`);
  assert.equal(band.barcode, admission.admissionNumber);
  assert.equal(band.bedNumber, `BC1-${tag}`);
  assert.match(band.patientName, /Wristband/);
  assert.equal(band.age, '61 y');

  // What a scanned pack is: by pack barcode (EAN or GS1 GTIN) or by Medora's medicine code.
  assert.equal((await ctx.ok('GET', `/api/inpatient/scan/medicine?code=${ean}`)).id, amox);
  assert.equal((await ctx.ok('GET', `/api/inpatient/scan/medicine?code=${encodeURIComponent(`(01)0${ean}(17)271231`)}`)).id, amox, 'GS1 data matrix content');
  assert.equal((await ctx.ok('GET', `/api/inpatient/scan/medicine?code=BC${tag}PAC`)).id, pcm, 'Medicine code');
  assert.equal((await ctx.request('GET', '/api/inpatient/scan/medicine?code=NOPE123')).status, 404);

  const order = await ctx.ok('POST', '/api/pharmacy/prescriptions', { patientId: patient.id, medicationId: amox, medicineName: `Mox ${tag}`, dosage: '1', frequency: '1-0-1', durationDays: 5, quantityPrescribed: 10, route: 'oral' }, 201);
  const give = (extra: Record<string, unknown>) => ctx.request('POST', `/api/inpatient/admissions/${admission.id}/medication-administrations`, { prescriptionId: order.id, outcome: 'given', doseGiven: '500 mg', ...extra });

  // Wrong patient / wrong or unknown medicine are refused.
  const wrongPatient = await give({ patientScan: otherAdmission.admissionNumber, medicineScan: ean });
  assert.equal(wrongPatient.status, 409);
  assert.match(wrongPatient.message ?? '', /WRONG PATIENT/);
  const wrongMedicine = await give({ patientScan: admission.admissionNumber, medicineScan: `BC${tag}PAC` });
  assert.equal(wrongMedicine.status, 409);
  assert.match(wrongMedicine.message ?? '', /WRONG MEDICINE/);
  assert.equal((await give({ patientScan: admission.admissionNumber, medicineScan: 'UNKNOWN999' })).status, 409);

  // Both scans right: recorded as barcode-verified (the MRD/UHID number on the band also works).
  const verified = await give({ patientScan: ` ${band.mrdNumber.toLowerCase()} `, medicineScan: ean });
  assert.equal(verified.status, 201, verified.message);
  assert.equal(verified.data.verifiedByScan, true);
  assert.equal(verified.data.patientScan.trim().toUpperCase(), band.mrdNumber.toUpperCase());

  // Twice-a-day order given again at once: too soon, unless the nurse confirms.
  const early = await give({ patientScan: admission.admissionNumber, medicineScan: ean });
  assert.equal(early.status, 409);
  assert.match(early.message ?? '', /too early/);
  const confirmed = await give({ patientScan: admission.admissionNumber, medicineScan: ean, confirmEarly: true, notes: 'Doctor asked for an extra dose' });
  assert.equal(confirmed.status, 201, confirmed.message);
  assert.equal(confirmed.data.earlyDoseConfirmed, true);

  // Withheld / refused need no scan.
  const withheld = await ctx.request('POST', `/api/inpatient/admissions/${admission.id}/medication-administrations`, { prescriptionId: order.id, outcome: 'withheld', notes: 'Nil by mouth before procedure' });
  assert.equal(withheld.status, 201);
  assert.equal(withheld.data.verifiedByScan, false);

  // Hospital policy "scanning required": a given dose without scans needs a reason.
  const policy = env as { MEDICATION_SCAN_REQUIRED: boolean };
  const before = policy.MEDICATION_SCAN_REQUIRED;
  policy.MEDICATION_SCAN_REQUIRED = true;
  try {
    const pcmOrder = await ctx.ok('POST', '/api/pharmacy/prescriptions', { patientId: patient.id, medicationId: pcm, medicineName: `Pacimol ${tag}`, dosage: '1', frequency: 'SOS', durationDays: 3, quantityPrescribed: 6, route: 'oral' }, 201);
    const unscanned = await ctx.request('POST', `/api/inpatient/admissions/${admission.id}/medication-administrations`, { prescriptionId: pcmOrder.id, outcome: 'given', doseGiven: '500 mg' });
    assert.equal(unscanned.status, 422);
    assert.match(unscanned.message ?? '', /Scan the patient wristband/);
    const skipped = await ctx.request('POST', `/api/inpatient/admissions/${admission.id}/medication-administrations`, { prescriptionId: pcmOrder.id, outcome: 'given', doseGiven: '500 mg', scanSkipReason: 'Wristband unreadable, re-printing' });
    assert.equal(skipped.status, 201, skipped.message);
    assert.equal(skipped.data.scanSkipReason, 'Wristband unreadable, re-printing');
  } finally {
    policy.MEDICATION_SCAN_REQUIRED = before;
  }

  ctx.asLimitedUser();
  assert.equal((await ctx.request('GET', `/api/inpatient/admissions/${admission.id}/wristband`)).status, 403);
  assert.equal((await ctx.request('PATCH', `/api/pharmacy/medications/${amox}/barcode`, { barcode: null })).status, 403);
  ctx.asAdmin();
}

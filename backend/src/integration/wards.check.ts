import assert from 'node:assert/strict';
import type { CheckContext } from './context.js';

/** Ward and bed setup from the app: add, rename, maintenance, switch off; occupied beds and wards are protected. */
export default async function check(ctx: CheckContext) {
  const tag = Date.now().toString().slice(-5);
  const ward = await ctx.ok('POST', '/api/inpatient/wards', { code: `PVT${tag}`, name: 'Private Ward', wardType: 'private', floor: 2 }, 201);
  assert.equal((await ctx.request('POST', '/api/inpatient/wards', { code: `PVT${tag}`, name: 'Again' })).status, 409, 'Duplicate ward code refused');
  assert.equal((await ctx.request('POST', '/api/inpatient/wards', { code: 'bad code!', name: 'Bad' })).status, 422);
  const beds = await ctx.ok('POST', `/api/inpatient/wards/${ward.id}/beds`, { numbers: ['P-1', 'P-2', 'P-3'] }, 201);
  assert.equal(beds.length, 3);
  assert.equal((await ctx.request('POST', `/api/inpatient/wards/${ward.id}/beds`, { numbers: ['p-2'] })).status, 409, 'Duplicate bed number refused');
  assert.equal((await ctx.request('POST', `/api/inpatient/wards/${ward.id}/beds`, { numbers: ['X', 'x'] })).status, 422);
  const p3 = beds.find((b: { number: string }) => b.number === 'P-3');
  assert.equal((await ctx.ok('PATCH', `/api/inpatient/beds/${p3.id}`, { status: 'maintenance' })).status, 'maintenance');
  assert.equal((await ctx.request('PATCH', `/api/inpatient/beds/${p3.id}`, { number: 'P-1' })).status, 409, 'Rename to an existing number refused');
  await ctx.ok('PATCH', `/api/inpatient/wards/${ward.id}`, { name: 'Private Ward (2nd floor)' });
  // A bed with a patient cannot be put under maintenance, and its ward cannot be switched off.
  const patient = await ctx.ok('POST', '/api/patients', { firstName: 'Wardsetup', lastName: 'Check', gender: 'male', ageYears: 50, createVisit: false, contact: { mobileNumber: '9876500093' } }, 201);
  const p1 = beds.find((b: { number: string }) => b.number === 'P-1');
  // The patient came through OPD first; admitting them closes that OP visit and takes them off the OPD and doctor queues.
  const opVisit = await ctx.ok('POST', '/api/visits/checkin', { patientId: patient.id, doctorId: 1, natureOfVisit: 'OP consultation', purposeOfVisit: 'Chest pain' }, 201);
  const opdIds = async (status?: string) => (await ctx.ok('GET', `/api/visits${status ? `?status=${status}` : ''}`) as Array<{ id: number }>).map((v) => v.id);
  assert.ok((await opdIds()).includes(opVisit.id) && (await opdIds('waiting')).includes(opVisit.id), 'Checked-in patient is in the OPD queue');
  const admission = await ctx.ok('POST', '/api/inpatient/admissions', { patientId: patient.id, bedId: p1.id }, 201);
  assert.ok(!(await opdIds()).includes(opVisit.id) && !(await opdIds('waiting')).includes(opVisit.id) && !(await opdIds('inside')).includes(opVisit.id), 'Admitted patient leaves the OPD queue');
  assert.ok((await opdIds('done')).includes(opVisit.id), 'The OP visit is still listed under Done');
  const closedVisit = await ctx.ok('GET', `/api/visits/${opVisit.id}`);
  assert.equal(closedVisit.queueState, 'checked_out', 'The OP visit is closed');
  const doctorQueue = await ctx.ok('GET', '/api/visits/doctor-queue?doctorId=1');
  assert.ok(!doctorQueue.rows.some((r: { id: number }) => r.id === opVisit.id), 'Admitted patient leaves the doctor queue');
  assert.equal((await ctx.request('PATCH', `/api/inpatient/beds/${p1.id}`, { status: 'maintenance' })).status, 409);
  assert.equal((await ctx.request('PATCH', `/api/inpatient/wards/${ward.id}`, { isActive: false })).status, 409);
  await ctx.dataSource.query("UPDATE admissions SET status='discharged', discharged_at=CURRENT_TIMESTAMP() WHERE id=?", [admission.id]);
  await ctx.dataSource.query("UPDATE beds SET status='available' WHERE id=?", [p1.id]);
  await ctx.ok('PATCH', `/api/inpatient/wards/${ward.id}`, { isActive: false });
  const setup = await ctx.ok('GET', '/api/inpatient/wards/setup');
  const row = setup.find((w: { id: number }) => w.id === ward.id);
  assert.equal(row.isActive, false, 'Switched-off ward still listed in setup');
  assert.deepEqual(row.beds.map((b: { number: string }) => b.number), ['P-1', 'P-2', 'P-3']);
  const active = await ctx.ok('GET', '/api/inpatient/wards');
  assert.ok(!active.some((w: { id: number }) => w.id === ward.id), 'Switched-off ward hidden from admissions');

  // A bed number is used only once in the whole hospital, even across wards (and even if that bed is switched off).
  const icu = await ctx.ok('POST', '/api/inpatient/wards', { code: `ICU${tag}`, name: 'ICU Check', wardType: 'icu', floor: 1 }, 201);
  assert.equal((await ctx.request('POST', `/api/inpatient/wards/${icu.id}/beds`, { numbers: ['p-2'] })).status, 409, 'Bed number from another ward refused');
  const [icu1] = await ctx.ok('POST', `/api/inpatient/wards/${icu.id}/beds`, { numbers: [`I${tag}-1`] }, 201);
  assert.equal((await ctx.request('PATCH', `/api/inpatient/beds/${icu1.id}`, { number: 'P-3' })).status, 409, 'Rename to a number used in another ward refused');

  // A bed added by mistake can be deleted; a bed with patient history cannot.
  const flags = Object.fromEntries(row.beds.map((b: { number: string; canDelete: boolean }) => [b.number, b.canDelete]));
  assert.deepEqual(flags, { 'P-1': false, 'P-2': true, 'P-3': true }, 'Only never-used beds offer Delete');
  assert.equal((await ctx.request('DELETE', `/api/inpatient/beds/${p1.id}`)).status, 409, 'A bed a patient used cannot be deleted');
  await ctx.ok('DELETE', `/api/inpatient/beds/${p3.id}`);
  const afterDelete = (await ctx.ok('GET', '/api/inpatient/wards/setup')).find((w: { id: number }) => w.id === ward.id);
  assert.deepEqual(afterDelete.beds.map((b: { number: string }) => b.number), ['P-1', 'P-2'], 'Deleted bed is gone');
  assert.equal((await ctx.request('DELETE', `/api/inpatient/beds/${p3.id}`)).status, 404);
  await ctx.ok('POST', `/api/inpatient/wards/${icu.id}/beds`, { numbers: ['P-3'] }, 201);

  // Emergency → inpatient in one step: choosing a bed in the disposition admits the patient and closes the ER case.
  const erPatient = await ctx.ok('POST', '/api/patients', { firstName: 'Erbed', lastName: 'Check', gender: 'female', ageYears: 61, createVisit: false, contact: { mobileNumber: '9876500094' } }, 201);
  const erCase = await ctx.ok('POST', '/api/emergency/cases', { patientId: erPatient.id, triageCategory: 'red', chiefComplaint: 'Chest pain' }, 201);
  assert.equal((await ctx.request('PATCH', `/api/emergency/cases/${erCase.id}/status`, { status: 'admitted', dispositionNote: 'Needs ICU', bedId: icu1.id })).status, 409, 'Start care first');
  await ctx.ok('PATCH', `/api/emergency/cases/${erCase.id}/status`, { status: 'in_care' });
  assert.equal((await ctx.request('PATCH', `/api/emergency/cases/${erCase.id}/status`, { status: 'admitted', dispositionNote: 'Needs ICU' })).status, 409, 'Admitted without a bed is refused');
  const p2 = beds.find((b: { number: string }) => b.number === 'P-2');
  assert.equal((await ctx.request('PATCH', `/api/emergency/cases/${erCase.id}/status`, { status: 'admitted', dispositionNote: 'Needs ward', bedId: p2.id })).status, 409, 'A bed in a switched-off ward is refused');
  const closed = await ctx.ok('PATCH', `/api/emergency/cases/${erCase.id}/status`, { status: 'admitted', dispositionNote: 'Needs ICU', bedId: icu1.id, doctorId: 1 });
  assert.equal(closed.status, 'admitted', 'ER case closed as admitted');
  const [erAdmission] = await ctx.dataSource.query("SELECT id, bed_id AS bedId, reason, status FROM admissions WHERE patient_id = ? AND status <> 'discharged'", [erPatient.id]);
  assert.ok(erAdmission, 'Inpatient admission made from the ER');
  assert.equal(Number(erAdmission.bedId), icu1.id, 'In the chosen bed');
  assert.match(String(erAdmission.reason), new RegExp(erCase.caseNumber), 'Admission says it came from the ER case');
  const [icuBed] = await ctx.dataSource.query('SELECT status FROM beds WHERE id = ?', [icu1.id]);
  assert.equal(icuBed.status, 'occupied', 'Bed now occupied');
  // Discharge with a take-home prescription: printed on the summary; a medicine the patient is allergic to is refused.
  await ctx.ok('POST', `/api/clinical/patients/${erPatient.id}/allergies`, { allergen: 'Penicillin', reaction: 'Rash', severity: 'moderate' }, 201);
  const discharge = (medications: unknown[]) => ({ dischargeSummary: 'Treated for chest pain, stable', dischargeDiagnosis: 'Unstable angina', details: { medications }, medicationsReviewed: true, medicationReview: [], homeMedicationsReviewed: true, homeMedicationReview: [] });
  for (const name of ['Penicillin', 'Penicillin V 250 mg', 'Amoxycillin 500 mg']) {
    assert.equal((await ctx.request('PATCH', `/api/inpatient/admissions/${erAdmission.id}/discharge`, discharge([{ medicineName: name, frequency: '1-0-1', days: 5 }]))).status, 409, `${name} refused for a penicillin allergy`);
  }
  assert.equal((await ctx.request('PATCH', `/api/inpatient/admissions/${erAdmission.id}/discharge`, discharge([{ medicineName: '', days: 5 }]))).status, 422, 'A medicine needs a name');
  await ctx.ok('PATCH', `/api/inpatient/admissions/${erAdmission.id}/discharge`, discharge([
    { medicineName: 'Aspirin 75 mg', dose: '1 tab', frequency: '0-1-0', timing: 'After food', days: 30, instructions: 'Do not stop without advice' },
    { medicineName: 'Atorvastatin 40 mg', dose: '1 tab', frequency: '0-0-1', timing: 'At bedtime', days: 30 },
  ]));
  const report = await ctx.ok('GET', `/api/inpatient/admissions/${erAdmission.id}/discharge-report`);
  const takeHome = report.admission.details.medications;
  assert.deepEqual(takeHome.map((m: { medicineName: string }) => m.medicineName), ['Aspirin 75 mg', 'Atorvastatin 40 mg'], 'Discharge medications kept for the printed summary');
  assert.equal(takeHome[0].frequency, '0-1-0');
  assert.equal(takeHome[1].days, 30);

  // Ward rate with nursing / housekeeping per day and a one-time admission charge: added with room rent, once only.
  const dayWard = await ctx.ok('POST', '/api/inpatient/wards', { code: `DAY${tag}`, name: 'Daily charges ward', wardType: 'general', floor: 1 }, 201);
  const [dayBed] = await ctx.ok('POST', `/api/inpatient/wards/${dayWard.id}/beds`, { numbers: [`D${tag}-1`] }, 201);
  await ctx.ok('POST', '/api/inpatient-billing/tariffs', { wardId: dayWard.id, dailyRate: 1500, nursingRate: 300, housekeepingRate: 100, admissionFee: 500, effectiveFrom: '2020-01-01' }, 201);
  const stayPatient = await ctx.ok('POST', '/api/patients', { firstName: 'Dailyrate', lastName: 'Check', gender: 'male', ageYears: 40, createVisit: false, contact: { mobileNumber: '9876500095' } }, 201);
  const stay = await ctx.ok('POST', '/api/inpatient/admissions', { patientId: stayPatient.id, bedId: dayBed.id }, 201);
  await ctx.dataSource.query('UPDATE admissions SET admitted_at = DATE_SUB(admitted_at, INTERVAL 2 DAY) WHERE id = ?', [stay.id]);
  await ctx.ok('POST', `/api/inpatient-billing/admissions/${stay.id}/room-charges`, {});
  const again2 = await ctx.ok('POST', `/api/inpatient-billing/admissions/${stay.id}/room-charges`, {});
  const lines = again2.bill.lines.filter((l: { status: string }) => l.status === 'active');
  const count = (head: string) => lines.filter((l: { head?: string }) => l.head === head).length;
  assert.equal(lines.filter((l: { category: string }) => l.category === 'room').length, 3, 'Room rent for 3 days');
  assert.equal(count('nursing'), 3, 'Nursing per day');
  assert.equal(count('housekeeping'), 3, 'Housekeeping per day');
  assert.equal(count('admission'), 1, 'Admission charge once');
  assert.equal(Number(again2.bill.totals.gross), 3 * (1500 + 300 + 100) + 500, 'Totals add up, nothing added twice');
  // Editing a bill line changes it in place (no cancelled copy) and records the change in the patient's audit log.
  const added = await ctx.ok('POST', `/api/inpatient-billing/admissions/${stay.id}/charges`, { category: 'service', billHead: 'procedures', description: 'Admission fee', quantity: 1, unitPrice: 250, gstRate: 12 }, 201);
  const line = added.lines.find((l: { description: string; status: string }) => l.description === 'Admission fee' && l.status === 'active');
  const edited = await ctx.ok('PATCH', `/api/inpatient-billing/admissions/${stay.id}/charges/${line.id}`, { billHead: 'admission', quantity: 2, unitPrice: 300, gstRate: null });
  const same = edited.lines.filter((l: { description: string }) => l.description === 'Admission fee');
  assert.equal(same.length, 1, 'Still one line: edited in place');
  assert.equal(same[0].head, 'admission');
  assert.equal(same[0].amount, 600);
  assert.equal(same[0].gstRate, null);
  const [log] = await ctx.dataSource.query("SELECT before_data AS b FROM patient_audit_logs WHERE patient_id = ? AND action = 'inpatient_charge_edited' ORDER BY id DESC LIMIT 1", [stayPatient.id]);
  assert.match(String(log.b), /250/, 'Old values kept in the audit log');
  const roomLine = edited.lines.find((l: { category: string; status: string }) => l.category === 'room' && l.status === 'active');
  assert.equal((await ctx.request('PATCH', `/api/inpatient-billing/admissions/${stay.id}/charges/${roomLine.id}`, { unitPrice: 1 })).status, 409, 'Room rent is not edited by hand');
  await ctx.dataSource.query("UPDATE admissions SET status='discharged', discharged_at=CURRENT_TIMESTAMP() WHERE id=?", [stay.id]);
  await ctx.dataSource.query("UPDATE beds SET status='available' WHERE id=?", [dayBed.id]);

  ctx.asLimitedUser();
  assert.equal((await ctx.request('POST', '/api/inpatient/wards', { code: `NO${tag}`, name: 'No access' })).status, 403);
  assert.equal((await ctx.request('DELETE', `/api/inpatient/beds/${icu1.id}`)).status, 403);
  assert.equal((await ctx.request('GET', `/api/inpatient/admissions/dues?ids=${admission.id}`)).status, 403, 'Dues are only for staff who can see bills');
}

import assert from 'node:assert/strict';
import type { CheckContext } from './context.js';

/**
 * Reception -> doctor -> prescription -> print, plus UHID numbering and the inpatient bill staying inpatient-only.
 */
export default async function check(ctx: CheckContext) {
  const now = new Date();
  const monthCode = `${String(now.getFullYear()).slice(-2)}${String(now.getMonth() + 1).padStart(2, '0')}`;

  // Departments: specialities are flagged clinical (check-in lists only these); office departments are not.
  const departments: Array<{ name: string; isClinical: boolean }> = await ctx.ok('GET', '/api/departments/active');
  for (const name of ['Orthopaedics', 'Paediatrics', 'Dermatology', 'General Medicine']) {
    assert.equal(departments.find((d) => d.name === name)?.isClinical, true, `${name} is a clinical department`);
  }
  const office = await ctx.ok('POST', '/api/departments', { code: 'it-office', name: 'Integration Office', isActive: true }, 201);
  assert.equal(office.isClinical, false, 'New departments default to office');
  const madeClinical = await ctx.ok('PUT', `/api/departments/${office.id}`, { isClinical: true });
  assert.equal(madeClinical.isClinical, true);

  // Doctor codes continue from the highest DOC-#### even when the newest doctor has a hand-made code.
  await ctx.dataSource.query("INSERT INTO doctor_master (doctor_code,name,mobile_number,qualification,specialization_id,department_id,medical_registration_number,is_active) VALUES ('DOC-0007','Code Seq One','9999999981','MBBS',1,1,'SEQ-REG-1',1),('DOC-TRIAL-01','Code Seq Trial','9999999982','MBBS',1,1,'SEQ-REG-2',1)");
  const { doctorRepository } = await import('../modules/doctors/repositories/doctor.repository.js');
  assert.equal(await doctorRepository.nextDoctorCode(), 'DOC-0008');
  await ctx.dataSource.query("DELETE FROM doctor_master WHERE doctor_code IN ('DOC-0007','DOC-TRIAL-01')");

  // UHID: YYMM + monthly running number, all digits, consecutive.
  const register = (firstName: string, mobile: string) => ctx.ok('POST', '/api/patients', {
    firstName, lastName: 'Opflow', gender: 'female', ageYears: 34, createVisit: false, contact: { mobileNumber: mobile },
  }, 201);
  const first = await register('Uhid', '9876500011');
  const second = await register('Uhidtwo', '9876500012');
  assert.match(first.mrdNumber, new RegExp(`^${monthCode}\\d{4,}$`), `UHID ${first.mrdNumber} should start with ${monthCode}`);
  assert.equal(Number(second.mrdNumber), Number(first.mrdNumber) + 1);
  const found = await ctx.ok('GET', `/api/patients/search?q=${first.mrdNumber}`);
  const foundRows = Array.isArray(found) ? found : found.items ?? found.rows ?? [];
  assert.ok(foundRows.some((row: { id: number }) => row.id === first.id), 'Patient is searchable by UHID');

  // Reception: check-in with vitals and complaint.
  const badVitals = await ctx.request('POST', '/api/visits/checkin', { patientId: first.id, doctorId: 1, natureOfVisit: 'OP consultation', purposeOfVisit: 'Fever', vitals: { bpSystolic: 70, bpDiastolic: 90 } });
  assert.equal(badVitals.status, 422, 'Systolic lower than diastolic is rejected');
  const halfBp = await ctx.request('POST', '/api/visits/checkin', { patientId: first.id, doctorId: 1, natureOfVisit: 'OP consultation', purposeOfVisit: 'Fever', vitals: { bpSystolic: 120 } });
  assert.equal(halfBp.status, 422, 'BP needs both values');
  // Live queue: an open doctor screen hears about a new check-in straight away.
  const live = await ctx.openStream('/api/visits/queue-stream');
  assert.match(live.contentType, /text\/event-stream/);
  assert.equal(await live.waitFor('hello'), true, 'Stream greets on connect');
  const visit = await ctx.ok('POST', '/api/visits/checkin', {
    patientId: first.id, doctorId: 1, natureOfVisit: 'OP consultation', purposeOfVisit: 'Fever',
    vitals: { chiefComplaint: 'Fever and body ache for 3 days', bpSystolic: 128, bpDiastolic: 84, pulseRate: 92, temperatureF: 100.6, spo2: 98, weightKg: 61.5 },
  }, 201);
  assert.equal(visit.queueState, 'waiting');
  assert.equal(await live.waitFor('queue'), true, 'Check-in pushes a live queue update');
  live.close();
  assert.equal(visit.vitals.chiefComplaint, 'Fever and body ache for 3 days');
  assert.equal(visit.vitals.temperatureF, 100.6);
  assert.equal(visit.vitals.bpSystolic, 128);
  assert.ok(visit.vitals.recordedAt);
  const plainVisit = await ctx.ok('POST', '/api/visits/checkin', { patientId: second.id, doctorId: 1, natureOfVisit: 'OP consultation', purposeOfVisit: 'Review' }, 201);
  assert.equal(plainVisit.vitals.bpSystolic, null);
  assert.equal(plainVisit.vitals.recordedAt, null);
  const updated = await ctx.ok('PATCH', `/api/visits/${plainVisit.id}/vitals`, { bpSystolic: 110, bpDiastolic: 70, chiefComplaint: 'Follow-up' });
  assert.equal(updated.vitals.bpDiastolic, 70);
  assert.equal(updated.vitals.chiefComplaint, 'Follow-up');
  assert.equal((await ctx.request('PATCH', `/api/visits/${plainVisit.id}/vitals`, { spo2: 140 })).status, 422);
  assert.equal((await ctx.request('PATCH', '/api/visits/99999999/vitals', { spo2: 97 })).status, 404);

  // Doctor queue: token order, reception details visible to the doctor.
  const adminQueue = await ctx.ok('GET', '/api/visits/doctor-queue');
  assert.equal(adminQueue.needsDoctor, true, 'A user with no doctor profile is asked to pick a doctor');
  assert.equal(adminQueue.rows.length, 0);
  const queue = await ctx.ok('GET', '/api/visits/doctor-queue?doctorId=1');
  const row = queue.rows.find((r: { id: number }) => r.id === visit.id);
  assert.ok(row, 'Checked-in patient appears in the doctor queue');
  assert.equal(row.patientMrdNumber, first.mrdNumber);
  assert.equal(row.vitals.pulseRate, 92);
  assert.equal(row.patientAgeYears, 34);
  const tokens = queue.rows.map((r: { tokenNumber: number }) => r.tokenNumber);
  assert.deepEqual(tokens, [...tokens].sort((a, b) => a - b), 'Queue is in token order');
  assert.equal(queue.summary.total, queue.rows.length);
  const fetched = await ctx.ok('GET', `/api/visits/${visit.id}`);
  assert.equal(fetched.vitals.spo2, 98);
  ctx.asLimitedUser();
  assert.equal((await ctx.request('GET', '/api/visits/doctor-queue?doctorId=1')).status, 403);
  assert.equal((await ctx.request('POST', '/api/op-prescriptions', {})).status, 403);
  assert.equal((await ctx.request('GET', `/api/visits/${visit.id}`)).status, 403);
  ctx.asAdmin();

  // Catalog: the essential medicine list is installed.
  const catalog = await ctx.ok('GET', '/api/pharmacy/medications') as Array<{ id: number; brandName: string; genericName: string; form: string }>;
  const find = (generic: string, form: string) => catalog.find((m) => m.genericName === generic && m.form === form);
  const paracetamol = catalog.find((m) => m.brandName === 'Paracetamol 650 mg Tablet');
  const pantoprazole = find('Pantoprazole', 'tablet');
  const coAmox = catalog.find((m) => m.genericName === 'Amoxicillin + Clavulanic Acid' && m.form === 'tablet');
  assert.ok(paracetamol && pantoprazole && coAmox, 'Essential medicines are in the catalog');
  assert.ok(catalog.length >= 300, `Catalog has ${catalog.length} medicines`);
  for (const form of ['tablet', 'capsule', 'syrup', 'injection', 'eye drops', 'inhaler', 'infusion']) assert.ok(catalog.some((m) => m.form === form), `Catalog has ${form}`);

  const counts = async () => {
    const [r] = await ctx.dataSource.query('SELECT (SELECT COUNT(*) FROM op_prescriptions WHERE patient_id = ?) AS headers, (SELECT COUNT(*) FROM prescriptions WHERE patient_id = ?) AS rxLines', [first.id, first.id]);
    return { headers: Number(r.headers), lines: Number(r.rxLines) };
  };
  const item = (medicationId: number, extra: Record<string, unknown> = {}) => ({ medicationId, dosage: '1 tablet', frequency: '1-0-1', durationDays: 5, quantity: 10, route: 'oral', instructions: 'After food', ...extra });
  const base = { patientId: first.id, visitId: visit.id, diagnosis: 'Acute febrile illness' };

  // Nothing is saved when any line is wrong.
  const before = await counts();
  assert.equal((await ctx.request('POST', '/api/op-prescriptions', { ...base, items: [item(paracetamol!.id), item(paracetamol!.id)] })).status, 422, 'Duplicate medicine rejected');
  assert.equal((await ctx.request('POST', '/api/op-prescriptions', { ...base, items: [item(paracetamol!.id), item(99999999)] })).status, 422, 'Unknown medicine rejected');
  assert.equal((await ctx.request('POST', '/api/op-prescriptions', { ...base, diagnosis: '', items: [] })).status, 422, 'No medicines is allowed, but a diagnosis is still required');
  assert.equal((await ctx.request('POST', '/api/op-prescriptions', { ...base, diagnosis: '', items: [item(paracetamol!.id)] })).status, 422, 'Diagnosis required');
  await ctx.dataSource.query("INSERT INTO patient_allergies (patient_id, allergen, severity) VALUES (?, 'Amoxicillin', 'severe')", [first.id]);
  const allergic = await ctx.request('POST', '/api/op-prescriptions', { ...base, items: [item(paracetamol!.id), item(coAmox!.id)] });
  assert.equal(allergic.status, 409, 'Allergy to one ingredient of a combination blocks the prescription');
  assert.deepEqual(await counts(), before, 'Failed prescriptions leave nothing behind');

  // The whole prescription saves as one record and moves the patient on in the queue.
  const rx = await ctx.ok('POST', '/api/op-prescriptions', {
    ...base, chiefComplaint: null, examinationNotes: 'Throat congested', investigations: 'CBC, Dengue NS1', advice: 'Plenty of fluids. Rest.',
    followUpDate: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10), completeConsultation: true,
    items: [item(paracetamol!.id, { frequency: '1-1-1', quantity: 15 }), item(pantoprazole!.id, { frequency: '1-0-0', quantity: 5, instructions: 'Before food' })],
  }, 201);
  assert.match(rx.rxNumber, /^RX\/\d{2}\/\d{4,}$/);
  assert.equal(rx.items.length, 2);
  assert.equal(rx.patient.uhid, first.mrdNumber);
  assert.equal(rx.chiefComplaint, 'Fever and body ache for 3 days', 'Complaint from reception carries onto the prescription');
  assert.equal(rx.visit.vitals.temperatureF, 100.6);
  assert.equal(rx.doctor.id, 1, 'Prescription is attributed to the visit doctor');
  assert.ok(rx.hospital.hospitalName.length > 0);
  assert.deepEqual(rx.patient.allergies.map((a: { allergen: string }) => a.allergen), ['Amoxicillin']);
  const after = await counts();
  assert.equal(after.headers, before.headers + 1);
  assert.equal(after.lines, before.lines + 2);
  const seen = await ctx.ok('GET', `/api/visits/${visit.id}`);
  assert.equal(seen.queueState, 'checked_out', 'Saving the prescription checks the patient out');
  assert.ok(seen.checkedOutAt, 'Check-out time is stamped automatically');
  assert.equal((await ctx.request('POST', `/api/visits/${visit.id}/complete-consultation`)).status, 409);
  const queueAfter = await ctx.ok('GET', '/api/visits/doctor-queue?doctorId=1');
  assert.equal(queueAfter.rows.find((r: { id: number }) => r.id === visit.id).prescriptions[0].rxNumber, rx.rxNumber);
  const pending = await ctx.ok('GET', '/api/pharmacy/prescriptions/pending-dispense') as Array<{ patientId: number }>;
  assert.equal(pending.filter((p) => p.patientId === first.id).length, 2, 'Pharmacy sees the medicines to dispense');

  // Doctor finishing without a prescription.
  const done = await ctx.ok('POST', `/api/visits/${plainVisit.id}/complete-consultation`);
  assert.equal(done.queueState, 'checked_out', 'Finishing without a prescription also checks out');
  assert.equal((await ctx.request('PATCH', `/api/visits/${plainVisit.id}/checkout`)).status, 409, 'Already checked out');

  // Medicines may be skipped: diagnosis, tests and advice only.
  const noMeds = await ctx.ok('POST', '/api/op-prescriptions', {
    patientId: second.id, visitId: null, chiefComplaint: null, diagnosis: 'Viral fever', examinationNotes: null,
    investigations: 'CBC', advice: 'Rest', followUpDate: null, completeConsultation: false, items: [],
  }, 201);
  assert.equal(noMeds.items.length, 0);
  assert.match(noMeds.rxNumber, /^RX\//);

  // Old-format numbers are converted (and can be reverted): documents to PREFIX/YY/NNNN, patients to numeric UHIDs.
  const { convertDocumentNumbers, revertDocumentNumbers } = await import('../database/number-format.js');
  await ctx.dataSource.query("UPDATE op_prescriptions SET rx_number = 'RX-26-000077' WHERE id = ?", [noMeds.id]);
  await ctx.dataSource.query("UPDATE patients SET mrd_number = 'MRD-26-0777' WHERE id = ?", [second.id]);
  await convertDocumentNumbers(ctx.dataSource);
  const [convertedRx] = await ctx.dataSource.query('SELECT rx_number AS n FROM op_prescriptions WHERE id = ?', [noMeds.id]);
  assert.equal(convertedRx.n, 'RX/26/0077');
  const [convertedPatient] = await ctx.dataSource.query('SELECT mrd_number AS n FROM patients WHERE id = ?', [second.id]);
  assert.match(convertedPatient.n, /^\d{8,}$/, 'Old MRD number becomes a numeric UHID');
  await revertDocumentNumbers(ctx.dataSource);
  assert.equal((await ctx.dataSource.query('SELECT rx_number AS n FROM op_prescriptions WHERE id = ?', [noMeds.id]))[0].n, 'RX-26-000077');
  assert.equal((await ctx.dataSource.query('SELECT mrd_number AS n FROM patients WHERE id = ?', [second.id]))[0].n, 'MRD-26-0777');
  await ctx.dataSource.query('UPDATE patients SET mrd_number = ? WHERE id = ?', [second.mrdNumber, second.id]);

  const recent = await ctx.ok('GET', '/api/op-prescriptions/recent') as Array<{ id: number; patientName: string; uhid: string }>;
  assert.ok(recent.some((row) => row.id === rx.id && row.uhid === first.mrdNumber), 'Recent prescriptions list shows the new prescription');

  // Print, history, letterhead.
  const printed = await ctx.ok('POST', `/api/op-prescriptions/${rx.id}/print`);
  assert.equal(printed.printCount, 1);
  const history = await ctx.ok('GET', `/api/op-prescriptions?patientId=${first.id}`);
  assert.equal(history.length, 1);
  assert.equal(history[0].items.length, 2);
  assert.equal((await ctx.request('GET', '/api/op-prescriptions')).status, 422);
  assert.equal((await ctx.request('GET', '/api/op-prescriptions/99999999')).status, 404);
  const letterhead = await ctx.ok('GET', '/api/hospital-profile/letterhead');
  assert.equal(letterhead.hospitalName, rx.hospital.hospitalName);

  // Cancel a prescription written in error.
  assert.equal((await ctx.request('POST', `/api/op-prescriptions/${rx.id}/cancel`, { reason: '' })).status, 422);
  const cancelled = await ctx.ok('POST', `/api/op-prescriptions/${rx.id}/cancel`, { reason: 'Wrong patient selected' });
  assert.equal(cancelled.status, 'cancelled');
  assert.ok(cancelled.items.every((i: { status: string }) => i.status === 'stopped'));
  assert.equal((await ctx.request('POST', `/api/op-prescriptions/${rx.id}/cancel`, { reason: 'Again' })).status, 409);

  // Dashboard: one summary call; sections follow the user's permissions.
  const dash = await ctx.ok('GET', '/api/dashboard/summary');
  assert.ok(dash.patients.total >= 2 && dash.patients.today >= 2, 'New registrations counted');
  assert.ok(dash.opToday.total >= 2 && dash.opToday.seen + dash.opToday.checkedOut >= 1, 'OP visits for today are counted');
  assert.equal(dash.weeklyOp.length, 7);
  assert.ok(dash.weeklyOp[6].visits >= 2);
  assert.ok(Array.isArray(dash.doctorsToday) && dash.doctorsToday.some((d: { id: number }) => d.id === 1));
  assert.equal(typeof dash.collections.today, 'number');
  ctx.asLimitedUser();
  const limitedDash = await ctx.ok('GET', '/api/dashboard/summary');
  assert.equal(limitedDash.patients, undefined, 'No patient data without patient permission');
  assert.equal(limitedDash.collections, undefined, 'No money figures without billing permission');
  assert.equal(limitedDash.recentActivity, undefined);
  ctx.asAdmin();

  // Same UHID when admitted; the inpatient bill holds only that admission's charges, never the OP items.
  const [bed] = await ctx.dataSource.query("SELECT id FROM beds WHERE ward_id = 1 ORDER BY id LIMIT 1") as Array<{ id: number }>;
  const admission: { insertId: number } = await ctx.dataSource.query("INSERT INTO admissions (admission_number, patient_id, bed_id, admitted_at, status) VALUES (?, ?, ?, CURRENT_TIMESTAMP(), 'admitted')", [`OPW-${Date.now()}`, first.id, bed.id]);
  await ctx.ok('POST', `/api/inpatient-billing/admissions/${admission.insertId}/charges`, { category: 'service', description: 'Nursing care', quantity: 1, unitPrice: 300 }, 201);
  const bill = await ctx.ok('GET', `/api/inpatient-billing/admissions/${admission.insertId}/bill`);
  assert.equal(bill.admission.mrdNumber, first.mrdNumber, 'Admission uses the same UHID');
  assert.equal(bill.lines.length, 1, 'OP visit and prescription are not on the inpatient bill');
  assert.equal(bill.totals.gross, 300);
}

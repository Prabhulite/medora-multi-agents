/**
 * Fills the medora_demo database with realistic, fully synthetic data for a client demo: one login per role,
 * today's OP queue, prescriptions, bills, admissions (one on a treatment package), lab and radiology orders,
 * insurers and TPA cases at different stages. Refuses to run on any database other than medora_demo.
 *
 *   DEMO_API=http://localhost:8080 DEMO_STAFF_PASSWORD=... npx tsx src/demo/seed-demo.ts
 */
import bcrypt from 'bcryptjs';
import mysql from 'mysql2/promise';
import { mkdirSync, writeFileSync } from 'node:fs';

const DB = 'medora_demo';
const base = process.env.DEMO_API ?? 'http://localhost:8080';
const STAFF_PASSWORD = process.env.DEMO_STAFF_PASSWORD;
const ADMIN_PASSWORD = process.env.SUPER_ADMIN_PASSWORD;
if (!STAFF_PASSWORD || STAFF_PASSWORD.length < 10) throw new Error('Set DEMO_STAFF_PASSWORD (10+ characters)');
if (!ADMIN_PASSWORD) throw new Error('Set SUPER_ADMIN_PASSWORD (from deploy/demo/demo.env)');

const db = await mysql.createConnection({ host: process.env.DB_HOST ?? '127.0.0.1', port: Number(process.env.DB_PORT ?? 3306), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: DB });
if ((await db.query('SELECT DATABASE() AS d') as any)[0][0].d !== DB) throw new Error('Refusing: not the demo database');
const [[already]] = await db.query("SELECT COUNT(*) AS n FROM patients") as any;
if (Number(already.n) > 0) throw new Error('medora_demo already has patients. Recreate it (drop the database and run db:setup) before seeding again.');

const hash = await bcrypt.hash(STAFF_PASSWORD, 10);
async function user(username: string, fullName: string, designation: string, roles: string[]) {
  await db.query('INSERT IGNORE INTO users (employee_id,username,full_name,designation,password_hash,is_active,is_super_admin,session_version) VALUES (?,?,?,?,?,1,0,1)', [username.toUpperCase().replace(/\W/g, ''), username, fullName, designation, hash]);
  for (const role of roles) await db.query('INSERT IGNORE INTO user_roles (user_id, role_id) SELECT u.id, r.id FROM users u JOIN roles r ON r.code = ? WHERE u.username = ?', [role, username]);
  const [[row]]: any = await db.query('SELECT id FROM users WHERE username = ?', [username]);
  return Number(row.id);
}

const login = async (u: string, p: string) => {
  const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: u, password: p }) });
  const j: any = await r.json(); if (!j.data?.token) throw new Error(`login ${u}: ${j.message}`); return j.data.token as string;
};
const as = (token: string) => async (method: string, path: string, body?: unknown) => {
  const r = await fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const j: any = await r.json(); if (!r.ok) throw new Error(`${method} ${path} ${r.status} ${j.message} ${JSON.stringify(j.details ?? '')}`); return j.data;
};
const admin = as(await login(process.env.SUPER_ADMIN_USERNAME ?? 'admin', ADMIN_PASSWORD));
const inDays = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

// ---- Hospital, departments, doctors and staff logins ----
await db.query("UPDATE hospital_profiles SET hospital_name='Medora Demo Hospital', hospital_type='Multi-speciality Hospital'");
const departments = await admin('GET', '/api/departments') as any[];
const specs = await admin('GET', '/api/specializations') as any[];
const dept = (re: RegExp) => departments.find((d) => re.test(d.name))?.id ?? departments.find((d) => d.isClinical)?.id ?? null;
const spec = (re: RegExp) => specs.find((s) => re.test(s.name))?.id ?? specs[0]?.id ?? null;

const staff: Array<[string, string, string, string[]]> = [
  ['reception', 'Meera (Reception)', 'Front Office Executive', ['front_desk', 'admissions_clerk']],
  ['nurse.latha', 'Latha (Staff Nurse)', 'Staff Nurse', ['ward_nurse']],
  ['lab.tech', 'Sanjay (Lab Technician)', 'Lab Technician', ['lab_technician', 'lab_reviewer']],
  ['radiology', 'Nisha (Radiology)', 'Radiographer', ['radiology_technician', 'radiologist']],
  ['pharmacist', 'Vinod (Pharmacist)', 'Pharmacist', ['pharmacist']],
  ['cashier', 'Rahul (Cashier)', 'Cashier', ['cashier']],
  ['tpa.desk', 'Anitha (Insurance Desk)', 'TPA Coordinator', ['finance_officer', 'admissions_clerk']],
  ['manager', 'Thomas (Hospital Manager)', 'Operations Manager', ['hospital_manager']],
];
for (const [u, n, d, r] of staff) await user(u, n, d, r);
const doctorUsers: Array<[string, string, string, string, RegExp, RegExp]> = [
  ['dr.anil', 'Dr. Anil Menon', 'Consultant Physician', 'MBBS, MD (General Medicine)', /general medicine|internal/i, /medicine/i],
  ['dr.priya', 'Dr. Priya Raman', 'Consultant Paediatrician', 'MBBS, MD (Paediatrics)', /paediatric|pediatric/i, /paediatric|pediatric/i],
  ['dr.suresh', 'Dr. Suresh Kumar', 'Consultant Orthopaedic Surgeon', 'MBBS, MS (Orthopaedics)', /ortho/i, /ortho/i],
];
const doctorIds: number[] = [];
for (const [i, [u, name, designation, qual, specRe, deptRe]] of doctorUsers.entries()) {
  const uid = await user(u, name, designation, ['physician']);
  await db.query('INSERT IGNORE INTO doctor_master (doctor_code,name,mobile_number,qualification,specialization_id,department_id,medical_registration_number,is_active,account_user_id) VALUES (?,?,?,?,?,?,?,1,?)',
    [`DOC-00${i + 1}`, name, `98470000${i + 1}${i + 1}`, qual, spec(specRe), dept(deptRe), `KMC-${41230 + i}`, uid]);
  const [[row]]: any = await db.query('SELECT id FROM doctor_master WHERE doctor_code = ?', [`DOC-00${i + 1}`]);
  doctorIds.push(Number(row.id));
}
const [anil, priya, suresh] = doctorIds;
const drAnil = as(await login('dr.anil', STAFF_PASSWORD));
const drSuresh = as(await login('dr.suresh', STAFF_PASSWORD));

// ---- Patients and today's OP queue ----
const people: Array<[string, string, string, number, string, number, Record<string, unknown> | null]> = [
  ['Lakshmi', 'Nair', 'female', 52, '9846010101', anil, { chiefComplaint: 'Headache and giddiness since morning', bpSystolic: 168, bpDiastolic: 98, pulseRate: 88, temperatureF: 98.4, spo2: 97, weightKg: 68 }],
  ['Arun', 'Kumar', 'male', 29, '9846010102', anil, { chiefComplaint: 'Fever with chills for 2 days, body pain', bpSystolic: 118, bpDiastolic: 76, pulseRate: 104, temperatureF: 101.8, spo2: 98, weightKg: 72 }],
  ['Fathima', 'Beevi', 'female', 64, '9846010103', anil, { chiefComplaint: 'Known diabetic, routine review, tingling in feet', bpSystolic: 138, bpDiastolic: 84, pulseRate: 80, spo2: 98, weightKg: 74, bloodSugarMgDl: 236 }],
  ['Joseph', 'Mathew', 'male', 45, '9846010104', anil, { chiefComplaint: 'Cough with sputum for 1 week', bpSystolic: 126, bpDiastolic: 82, pulseRate: 90, temperatureF: 99.6, spo2: 96, weightKg: 78 }],
  ['Sneha', 'Pillai', 'female', 34, '9846010105', anil, { chiefComplaint: 'Burning epigastric pain after meals', bpSystolic: 112, bpDiastolic: 72, pulseRate: 78, spo2: 99, weightKg: 58 }],
  ['Aadhya', 'Krishnan', 'female', 4, '9846010106', priya, { chiefComplaint: 'Fever and running nose for 2 days', pulseRate: 112, temperatureF: 100.8, spo2: 98, weightKg: 16 }],
  ['Rohan', 'Das', 'male', 7, '9846010107', priya, { chiefComplaint: 'Loose stools since yesterday', pulseRate: 104, temperatureF: 99.2, weightKg: 22 }],
  ['Gopalan', 'Nambiar', 'male', 67, '9846010108', suresh, { chiefComplaint: 'Right knee pain on walking', bpSystolic: 142, bpDiastolic: 86, pulseRate: 76, weightKg: 81 }],
  ['Kavitha', 'Suresh', 'female', 38, '9846010109', suresh, null],
];
const visits: any[] = []; const patients: any[] = [];
for (const [firstName, lastName, gender, ageYears, mobile, doctorId, vitals] of people) {
  const p = await admin('POST', '/api/patients', { firstName, lastName, gender, ageYears, createVisit: false, contact: { mobileNumber: mobile } });
  patients.push(p);
  visits.push(await admin('POST', '/api/visits/checkin', { patientId: p.id, doctorId, natureOfVisit: 'Consultation', purposeOfVisit: 'Consultation', ...(vitals ? { vitals } : {}) }));
}
for (const [f, l, g, a, m] of [['Ramesh', 'Iyer', 'male', 49, '9846010110'], ['Mary', 'Thomas', 'female', 58, '9846010111'], ['Divya', 'Menon', 'female', 27, '9846010112'], ['Abdul', 'Rahman', 'male', 61, '9846010113']] as const) {
  patients.push(await admin('POST', '/api/patients', { firstName: f, lastName: l, gender: g, ageYears: a, createVisit: false, contact: { mobileNumber: m } }));
}
const byName = (first: string) => patients.find((p) => p.firstName === first);

// ---- Prescriptions (doctor portal) ----
const meds = await admin('GET', '/api/pharmacy/medications') as any[];
const med = (brand: string) => { const m = meds.find((x) => x.brandName === brand); if (!m) throw new Error(`no ${brand}`); return m.id; };
const item = (brand: string, dosage: string, frequency: string, durationDays: number, quantity: number, instructions: string) => ({ medicationId: med(brand), dosage, frequency, durationDays, quantity, route: 'oral', instructions });
await drAnil('POST', '/api/op-prescriptions', { patientId: visits[0].patientId, visitId: visits[0].id, diagnosis: 'Essential hypertension, uncontrolled', examinationNotes: 'No focal neurological deficit.', investigations: 'RFT, Lipid profile, ECG', advice: 'Low salt diet. Daily walk 30 minutes.', followUpDate: inDays(14), completeConsultation: true,
  items: [item('Telmisartan + Amlodipine 40 mg + 5 mg Tablet', '1 tab', '1-0-0', 30, 30, 'After food'), item('Atorvastatin 10 mg Tablet', '1 tab', '0-0-1', 30, 30, 'After food')] });
await drAnil('POST', '/api/op-prescriptions', { patientId: visits[2].patientId, visitId: visits[2].id, diagnosis: 'Type 2 diabetes mellitus with peripheral neuropathy', investigations: 'HbA1c, FBS / PPBS', advice: 'Diabetic diet. Foot care.', followUpDate: inDays(7), completeConsultation: true,
  items: [item('Glimepiride + Metformin 2 mg + 500 mg Tablet', '1 tab', '1-0-1', 30, 60, 'Before food'), item('Methylcobalamin 1500 mcg Tablet', '1 tab', '1-0-0', 30, 30, 'After food'), item('Pregabalin 75 mg Capsule', '1 cap', '0-0-1', 30, 30, 'At bedtime')] });
await drAnil('POST', '/api/op-prescriptions', { patientId: visits[4].patientId, visitId: visits[4].id, diagnosis: 'Acid peptic disease', advice: 'Avoid spicy food, small frequent meals.', followUpDate: inDays(10), completeConsultation: true,
  items: [item('Pantoprazole 40 mg Tablet', '1 tab', '1-0-0', 14, 14, 'Before food')] });
await drAnil('POST', `/api/visits/${visits[1].id}/start-consultation`);

// ---- OP bills and payments ----
for (const [i, amt, method] of [[0, 400, 'cash'], [2, 400, 'upi'], [4, 400, 'card'], [5, 350, 'cash'], [7, 500, 'upi']] as const) {
  const inv = await admin('POST', '/api/billing/invoices', { patientId: visits[i].patientId, items: [{ description: 'Consultation fee', quantity: 1, unitPrice: amt }] });
  await admin('POST', `/api/billing/invoices/${inv.id}/payments`, { amount: amt, method });
}

// ---- Lab and radiology orders ----
const tests = await admin('GET', '/api/laboratory/tests') as any[];
const test = (code: string) => tests.find((t) => t.testCode === code)?.id ?? tests[0].id;
for (const [first, code, priority] of [['Joseph', 'CBC', 'routine'], ['Fathima', 'RFT', 'routine'], ['Arun', 'CBC', 'urgent'], ['Lakshmi', 'LFT', 'routine']] as const) {
  await admin('POST', '/api/laboratory/orders', { patientId: byName(first).id, testId: test(code), doctorId: anil, priority, clinicalNotes: 'Ordered in OP' });
}
const modalities = await admin('GET', '/api/radiology/modalities') as any[];
const xray = modalities.find((m) => /x-?ray/i.test(m.modalityName)) ?? modalities[0];
await admin('POST', '/api/radiology/orders', { patientId: byName('Joseph').id, modalityId: xray.id, studyName: 'Chest X-ray PA view', doctorId: anil, priority: 'routine', clinicalNotes: 'Cough 1 week, r/o pneumonia' });
await admin('POST', '/api/radiology/orders', { patientId: byName('Gopalan').id, modalityId: xray.id, studyName: 'X-ray right knee AP/Lateral', doctorId: suresh, priority: 'routine', clinicalNotes: 'Knee pain' });

// ---- Price list: room rates and treatment packages ----
const wards = await admin('GET', '/api/inpatient/wards') as any[];
for (const [i, w] of wards.entries()) await admin('POST', '/api/inpatient-billing/tariffs', { wardId: w.id, dailyRate: i === 0 ? 1500 : 3500, nursingRate: i === 0 ? 400 : 700, admissionFee: 500, effectiveFrom: '2020-01-01' }).catch(() => undefined);
const tkr = await admin('POST', '/api/inpatient-billing/packages', { code: 'PKG-TKR', name: 'Total knee replacement (one knee)', price: 185000, includedDays: 5, coveredHeads: ['bed', 'nursing', 'housekeeping', 'theatre', 'theatre_gases', 'surgeon', 'anaesthetist', 'assistant', 'consumables'], inclusions: 'Ward bed 5 days, OT, surgeon, anaesthetist, routine consumables', exclusions: 'Implant above ₹60,000, blood, ICU, extra days' });
await admin('POST', '/api/inpatient-billing/packages', { code: 'PKG-NVD', name: 'Normal delivery', price: 25000, includedDays: 2, coveredHeads: ['bed', 'nursing', 'housekeeping', 'theatre', 'surgeon', 'consumables'], inclusions: 'Labour room, 2 days ward, obstetrician', exclusions: 'Baby care, NICU, extra days' });
await admin('POST', '/api/inpatient-billing/packages', { code: 'PKG-LAPCHOLE', name: 'Laparoscopic cholecystectomy', price: 55000, includedDays: 2, coveredHeads: ['bed', 'nursing', 'housekeeping', 'theatre', 'theatre_gases', 'surgeon', 'anaesthetist', 'consumables'], inclusions: 'Ward bed 2 days, OT, surgeon, anaesthetist', exclusions: 'Lab, imaging, pharmacy, extra days' });

// ---- Admissions ----
const beds = wards.flatMap((w: any) => w.beds.map((b: any) => ({ ...b, wardName: w.name })));
const ramesh = await admin('POST', '/api/inpatient/admissions', { patientId: byName('Ramesh').id, bedId: beds[1].id, doctorId: anil, reason: 'Community acquired pneumonia' });
await db.query('UPDATE admissions SET admitted_at = DATE_SUB(admitted_at, INTERVAL 1 DAY) WHERE id = ?', [ramesh.id]);
await admin('POST', `/api/inpatient-billing/admissions/${ramesh.id}/room-charges`, {});
await admin('POST', `/api/inpatient-billing/admissions/${ramesh.id}/charges`, { category: 'professional', description: 'Consultant visit - Dr. Anil Menon', quantity: 2, unitPrice: 500, doctorId: anil });
await admin('POST', `/api/inpatient-billing/admissions/${ramesh.id}/charges`, { category: 'service', billHead: 'procedures', description: 'Nebulisation', quantity: 4, unitPrice: 150 });
await admin('POST', `/api/inpatient-billing/admissions/${ramesh.id}/charges`, { category: 'service', billHead: 'radiology', description: 'Chest X-ray', quantity: 1, unitPrice: 450 });
await admin('POST', `/api/inpatient-billing/admissions/${ramesh.id}/advances`, { amount: 5000, method: 'cash', reference: null });

const mary = await admin('POST', '/api/inpatient/admissions', { patientId: byName('Mary').id, bedId: beds[beds.length - 1].id, doctorId: suresh, reason: 'Osteoarthritis right knee - total knee replacement' });
await db.query('UPDATE admissions SET admitted_at = DATE_SUB(admitted_at, INTERVAL 2 DAY) WHERE id = ?', [mary.id]);
await admin('POST', `/api/inpatient-billing/admissions/${mary.id}/room-charges`, {});
await admin('POST', `/api/inpatient-billing/admissions/${mary.id}/charges`, { category: 'service', billHead: 'theatre', description: 'OT charges - TKR', quantity: 1, unitPrice: 35000 });
await admin('POST', `/api/inpatient-billing/admissions/${mary.id}/charges`, { category: 'professional', description: 'Surgeon fee - Dr. Suresh Kumar', quantity: 1, unitPrice: 45000, doctorId: suresh });
await admin('POST', `/api/inpatient-billing/admissions/${mary.id}/charges`, { category: 'service', billHead: 'laboratory', description: 'Pre-op investigations', quantity: 1, unitPrice: 2200 });
await admin('POST', `/api/inpatient-billing/admissions/${mary.id}/package`, { packageId: tkr.id });

// Ward medicine orders for Mary (for the barcode medication round).
await drSuresh('POST', '/api/pharmacy/prescriptions', { patientId: byName('Mary').id, medicationId: med('Paracetamol 650 mg Tablet'), medicineName: 'Paracetamol 650 mg Tablet', dosage: '1', frequency: '1-1-1', durationDays: 5, quantityPrescribed: 15, route: 'oral', instructions: 'After food' });
await drSuresh('POST', '/api/pharmacy/prescriptions', { patientId: byName('Mary').id, medicationId: med('Pantoprazole 40 mg Tablet'), medicineName: 'Pantoprazole 40 mg Tablet', dosage: '1', frequency: '1-0-0', durationDays: 5, quantityPrescribed: 5, route: 'oral', instructions: 'Before food' });
await db.query("UPDATE medications SET barcode = '8901234500011' WHERE brand_name = 'Paracetamol 650 mg Tablet'");
await db.query("UPDATE medications SET barcode = '8901234500028' WHERE brand_name = 'Pantoprazole 40 mg Tablet'");

// ---- Insurers and TPA cases ----
const star = await admin('POST', '/api/credit-companies/companies', { code: 'STARHEALTH', name: 'Star Health Insurance', companyType: 'insurer', creditDays: 30 });
const icici = await admin('POST', '/api/credit-companies/companies', { code: 'ICICILOMBARD', name: 'ICICI Lombard', companyType: 'insurer', creditDays: 45 });
await admin('POST', '/api/credit-companies/companies', { code: 'CGHS', name: 'CGHS', companyType: 'government', creditDays: 60 });
const docs = async (id: number, types: string[]) => { for (const t of types) await admin('PUT', `/api/tpa/cases/${id}/documents/${t}`, { received: true }); };
const act = (id: number, body: Record<string, unknown>) => admin('POST', `/api/tpa/cases/${id}/actions`, body);

const caseMary = await admin('POST', '/api/tpa/cases', { patientId: byName('Mary').id, admissionId: mary.id, companyId: star.id, tpaName: 'Medi Assist', policyNumber: 'SH-2025-884512', memberNumber: 'MA-77812', diagnosis: 'Primary osteoarthritis right knee', plannedTreatment: 'Total knee replacement (right)', estimatedAmount: 185000 });
await docs(caseMary.id, ['id_proof', 'policy_card', 'pre_auth_form', 'doctor_notes', 'investigation_reports']);
await act(caseMary.id, { action: 'submit' });
await act(caseMary.id, { action: 'approve', amount: 150000, reference: 'CLM-SH-55120' });

const caseRamesh = await admin('POST', '/api/tpa/cases', { patientId: byName('Ramesh').id, admissionId: ramesh.id, companyId: icici.id, tpaName: 'Paramount TPA', policyNumber: 'IL-HP-221907', diagnosis: 'Community acquired pneumonia', plannedTreatment: 'IV antibiotics, nebulisation', estimatedAmount: 45000 });
await docs(caseRamesh.id, ['id_proof', 'policy_card', 'pre_auth_form']);
await act(caseRamesh.id, { action: 'submit' });
await act(caseRamesh.id, { action: 'raise_query', note: 'Please send chest X-ray report and CBC' });

// Past cases (discharged patients) so the receivables dashboard has figures.
for (const [first, company, amount, finalBill, finalOk, settle] of [['Divya', star, 60000, 58000, 54500, 54500], ['Abdul', icici, 120000, 131000, 118000, null]] as const) {
  const c = await admin('POST', '/api/tpa/cases', { patientId: byName(first).id, companyId: company.id, policyNumber: `POL-${first.toUpperCase()}-01`, diagnosis: first === 'Divya' ? 'Acute appendicitis' : 'Unstable angina - PTCA', estimatedAmount: amount });
  await docs(c.id, ['id_proof', 'policy_card', 'pre_auth_form', 'discharge_summary', 'final_bill']);
  await act(c.id, { action: 'submit' });
  await act(c.id, { action: 'approve', amount });
  await act(c.id, { action: 'submit_final', amount: finalBill });
  await act(c.id, { action: 'final_approve', amount: finalOk });
  if (settle) await act(c.id, { action: 'settle', amount: settle, reference: 'UTR40211987' });
}

// ---- Vaccines ----
for (const [code, name] of [['BCG', 'BCG Vaccine'], ['OPV', 'Oral Polio Vaccine'], ['HEPB', 'Hepatitis B Vaccine'], ['PENTA', 'Pentavalent Vaccine'], ['MR', 'Measles-Rubella Vaccine'], ['TD', 'Tetanus-Diphtheria (Td)']]) await admin('POST', '/api/vaccination/vaccines', { code, name }).catch(() => undefined);
const vaccines = await admin('GET', '/api/vaccination/vaccines') as any[];
const mr = vaccines.find((v) => v.code === 'MR');
if (mr) await admin('POST', '/api/vaccination/records', { patientId: byName('Aadhya').id, vaccineId: mr.id, doseNumber: 2, administeredOn: inDays(0), nextDueOn: null, lotNumber: 'MR2611A', remarks: 'No reaction' });

// Demo admin password chosen for the client demo (the server settings need a long one; this sets the login itself).
if (process.env.DEMO_ADMIN_PASSWORD) {
  await db.query('UPDATE users SET password_hash = ?, session_version = session_version + 1 WHERE is_super_admin = 1 AND username = ?', [await bcrypt.hash(process.env.DEMO_ADMIN_PASSWORD, 12), process.env.SUPER_ADMIN_USERNAME ?? 'admin']);
}
// Optional per-user demo passwords: DEMO_USER_PASSWORDS="dr.anil=<password>,reception=<password>" (others keep the staff password).
for (const pair of (process.env.DEMO_USER_PASSWORDS ?? '').split(',').map((p) => p.trim()).filter(Boolean)) {
  const at = pair.indexOf('=');
  if (at > 0) await db.query('UPDATE users SET password_hash = ? WHERE username = ? AND is_super_admin = 0', [await bcrypt.hash(pair.slice(at + 1), 10), pair.slice(0, at)]);
}

const logins = [
  `Medora demo logins (staff password for all except admin: ${STAFF_PASSWORD})`,
  `Admin portal:  ${process.env.SUPER_ADMIN_USERNAME ?? 'admin'} (super admin, password in demo.env), reception, nurse.latha, lab.tech, radiology, pharmacist, cashier, tpa.desk, manager`,
  'Doctor portal: dr.anil (General Medicine), dr.priya (Paediatrics), dr.suresh (Orthopaedics)',
  'Ward barcode demo: Mary Thomas wristband = her admission number; packs: 8901234500011 (Paracetamol 650), 8901234500028 (Pantoprazole 40)',
].join('\n');
// On the server the deploy folder is not shipped, so create it (the weekly reset would otherwise end with an error).
const loginsFile = new URL('../../../deploy/demo/logins.txt', import.meta.url);
mkdirSync(new URL('.', loginsFile), { recursive: true });
writeFileSync(loginsFile, `${logins}\n`);
console.log('Demo data ready:', { patients: patients.length, visits: visits.length, admissions: [ramesh.admissionNumber, mary.admissionNumber], tpaCases: 4 });
await db.end();

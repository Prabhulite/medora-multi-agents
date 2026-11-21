/** Fills the throwaway medora_demo database with realistic synthetic data for manual screenshots. Never run on a real DB. */
import bcrypt from 'bcryptjs';
import mysql from 'mysql2/promise';

const db = await mysql.createConnection({ host: '127.0.0.1', port: 3407, user: 'root', database: 'medora_demo' });
if ((await db.query('SELECT DATABASE() AS d'))[0][0].d !== 'medora_demo') throw new Error('wrong database');
const base = 'http://localhost:5263';
const PASS = 'Demo!Pass2026';
const hash = await bcrypt.hash(PASS, 10);

async function user(username: string, fullName: string, designation: string, role: string) {
  await db.query('INSERT IGNORE INTO users (employee_id,username,full_name,designation,password_hash,is_active,is_super_admin,session_version) VALUES (?,?,?,?,?,1,0,1)', [username.toUpperCase(), username, fullName, designation, hash]);
  await db.query('INSERT IGNORE INTO user_roles (user_id, role_id) SELECT u.id, r.id FROM users u JOIN roles r ON r.code = ? WHERE u.username = ?', [role, username]);
  const [[row]]: any = await db.query('SELECT id FROM users WHERE username = ?', [username]);
  return row.id as number;
}
const anilUser = await user('dr.anil', 'Dr. Anil Menon', 'Consultant Physician', 'physician');
const priyaUser = await user('dr.priya', 'Dr. Priya Raman', 'Consultant Paediatrician', 'physician');
const suresUser = await user('dr.suresh', 'Dr. Suresh Kumar', 'Consultant Orthopaedic Surgeon', 'physician');
await user('reception', 'Meera (Reception)', 'Front Office Executive', 'front_desk');
await user('nurse.latha', 'Latha (Staff Nurse)', 'Staff Nurse', 'ward_nurse');
await user('cashier', 'Rahul (Cashier)', 'Cashier', 'cashier');

const doctors: Array<[string, string, string, string, number, number, number]> = [
  ['DOC-001', 'Dr. Anil Menon', '9847000001', 'MBBS, MD (General Medicine)', 4, 4, anilUser],
  ['DOC-002', 'Dr. Priya Raman', '9847000002', 'MBBS, MD (Paediatrics)', 6, 4, priyaUser],
  ['DOC-003', 'Dr. Suresh Kumar', '9847000003', 'MBBS, MS (Orthopaedics)', 5, 4, suresUser],
];
for (const [code, name, mobile, qual, spec, dept, uid] of doctors) {
  await db.query('INSERT IGNORE INTO doctor_master (doctor_code,name,mobile_number,qualification,specialization_id,department_id,medical_registration_number,is_active,account_user_id) VALUES (?,?,?,?,?,?,?,1,?)', [code, name, mobile, qual, spec, dept, `TCMC-${code.slice(-3)}45`, uid]);
}
const [[anil]]: any = await db.query("SELECT id FROM doctor_master WHERE doctor_code='DOC-001'");
const [[priya]]: any = await db.query("SELECT id FROM doctor_master WHERE doctor_code='DOC-002'");
const [[suresh]]: any = await db.query("SELECT id FROM doctor_master WHERE doctor_code='DOC-003'");

const login = async (u: string, p: string) => ((await (await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: u, password: p }) })).json()) as any).data.token as string;
const as = (token: string) => async (method: string, path: string, body?: unknown) => {
  const r = await fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j: any = await r.json(); if (!r.ok) throw new Error(`${method} ${path} ${r.status} ${j.message} ${JSON.stringify(j.details ?? '')}`); return j.data;
};
const admin = as(await login('superadmin', 'DemoAdmin!2026'));
const drAnil = as(await login('dr.anil', PASS));

const people: Array<[string, string, string, number, string, number, Record<string, unknown> | null]> = [
  ['Lakshmi', 'Nair', 'female', 52, '9846010101', anil.id, { chiefComplaint: 'Headache and giddiness since morning', bpSystolic: 168, bpDiastolic: 98, pulseRate: 88, temperatureF: 98.4, spo2: 97, weightKg: 68 }],
  ['Arun', 'Kumar', 'male', 29, '9846010102', anil.id, { chiefComplaint: 'Fever with chills for 2 days, body pain', bpSystolic: 118, bpDiastolic: 76, pulseRate: 104, temperatureF: 101.8, spo2: 98, weightKg: 72 }],
  ['Fathima', 'Beevi', 'female', 64, '9846010103', anil.id, { chiefComplaint: 'Known diabetic, routine review, tingling in feet', bpSystolic: 138, bpDiastolic: 84, pulseRate: 80, spo2: 98, weightKg: 74, bloodSugarMgDl: 236 }],
  ['Joseph', 'Mathew', 'male', 45, '9846010104', anil.id, { chiefComplaint: 'Cough with sputum for 1 week', bpSystolic: 126, bpDiastolic: 82, pulseRate: 90, temperatureF: 99.6, spo2: 96, weightKg: 78 }],
  ['Sneha', 'Pillai', 'female', 34, '9846010105', anil.id, { chiefComplaint: 'Burning epigastric pain after meals', bpSystolic: 112, bpDiastolic: 72, pulseRate: 78, spo2: 99, weightKg: 58 }],
  ['Aadhya', 'Krishnan', 'female', 4, '9846010106', priya.id, { chiefComplaint: 'Fever and running nose for 2 days', pulseRate: 112, temperatureF: 100.8, spo2: 98, weightKg: 16 }],
  ['Rohan', 'Das', 'male', 7, '9846010107', priya.id, { chiefComplaint: 'Loose stools since yesterday', pulseRate: 104, temperatureF: 99.2, weightKg: 22 }],
  ['Gopalan', 'Nambiar', 'male', 67, '9846010108', suresh.id, { chiefComplaint: 'Right knee pain on walking', bpSystolic: 142, bpDiastolic: 86, pulseRate: 76, weightKg: 81 }],
  ['Mary', 'Thomas', 'female', 58, '9846010109', suresh.id, null],
];
const visits: any[] = []; const patients: any[] = [];
for (const [firstName, lastName, gender, ageYears, mobile, doctorId, vitals] of people) {
  const p = await admin('POST', '/api/patients', { firstName, lastName, gender, ageYears, createVisit: false, contact: { mobileNumber: mobile } });
  patients.push(p);
  visits.push(await admin('POST', '/api/visits/checkin', { patientId: p.id, doctorId, natureOfVisit: 'Consultation', purposeOfVisit: 'Consultation', ...(vitals ? { vitals } : {}) }));
}
// Two more patients registered (no visit today) for the patient list
for (const [f, l, g, a, m] of [['Ramesh', 'Iyer', 'male', 49, '9846010110'], ['Divya', 'Menon', 'female', 27, '9846010111']] as const) patients.push(await admin('POST', '/api/patients', { firstName: f, lastName: l, gender: g, ageYears: a, createVisit: false, contact: { mobileNumber: m } }));

const meds = await admin('GET', '/api/pharmacy/medications') as any[];
const med = (brand: string) => { const m = meds.find((x) => x.brandName === brand); if (!m) throw new Error(`no ${brand}`); return m.id; };
const item = (brand: string, dosage: string, frequency: string, durationDays: number, quantity: number, instructions: string, route = 'oral') => ({ medicationId: med(brand), dosage, frequency, durationDays, quantity, route, instructions });
const inDays = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

// Earlier prescription for Fathima so "Previous prescriptions" has history (written on today's visit then shown as history for a later one is not possible; so give Lakshmi one now)
await drAnil('POST', '/api/op-prescriptions', { patientId: visits[0].patientId, visitId: visits[0].id, diagnosis: 'Essential hypertension, uncontrolled', examinationNotes: 'No focal neurological deficit. Fundus normal.', investigations: 'RFT, Lipid profile, ECG', advice: 'Low salt diet. Daily walk 30 minutes. Check BP weekly.', followUpDate: inDays(14), completeConsultation: true,
  items: [item('Telmisartan + Amlodipine 40 mg + 5 mg Tablet', '1 tab', '1-0-0', 30, 30, 'After food'), item('Atorvastatin 10 mg Tablet', '1 tab', '0-0-1', 30, 30, 'After food')] });
await drAnil('POST', '/api/op-prescriptions', { patientId: visits[2].patientId, visitId: visits[2].id, diagnosis: 'Type 2 diabetes mellitus with peripheral neuropathy', investigations: 'HbA1c, FBS / PPBS, RFT', advice: 'Diabetic diet. Foot care. Review with reports.', followUpDate: inDays(7), completeConsultation: true,
  items: [item('Glimepiride + Metformin 2 mg + 500 mg Tablet', '1 tab', '1-0-1', 30, 60, 'Before food'), item('Methylcobalamin 1500 mcg Tablet', '1 tab', '1-0-0', 30, 30, 'After food'), item('Pregabalin 75 mg Capsule', '1 cap', '0-0-1', 30, 30, 'At bedtime')] });
await drAnil('POST', `/api/visits/${visits[1].id}/start-consultation`);

// OP bills and payments
for (const [i, amt] of [[0, 300], [2, 300], [5, 300], [7, 400]] as const) {
  const inv = await admin('POST', '/api/billing/invoices', { patientId: visits[i].patientId, items: [{ description: 'Consultation fee', quantity: 1, unitPrice: amt }] });
  await admin('POST', `/api/billing/invoices/${inv.id}/payments`, { amount: amt, method: i % 2 ? 'upi' : 'cash' });
}

// Admission with charges and an advance (Ramesh)
const [[bed]]: any = await db.query("SELECT id FROM beds WHERE number='GEN-02'");
const adm = await admin('POST', '/api/inpatient/admissions', { patientId: patients[9].id, bedId: bed.id, doctorId: anil.id, reason: 'Community acquired pneumonia' });
await admin('POST', '/api/inpatient-billing/tariffs', { wardId: 1, dailyRate: 1500, effectiveFrom: '2020-01-01' }).catch(() => undefined);
await admin('POST', `/api/inpatient-billing/admissions/${adm.id}/room-charges`, {});
await admin('POST', `/api/inpatient-billing/admissions/${adm.id}/charges`, { category: 'professional', description: 'Consultant visit - Dr. Anil Menon', quantity: 2, unitPrice: 500, doctorId: anil.id });
await admin('POST', `/api/inpatient-billing/admissions/${adm.id}/charges`, { category: 'service', description: 'Nebulisation', quantity: 4, unitPrice: 150 });
await admin('POST', `/api/inpatient-billing/admissions/${adm.id}/charges`, { category: 'service', description: 'Chest X-ray', quantity: 1, unitPrice: 450 });
await admin('POST', `/api/inpatient-billing/admissions/${adm.id}/advances`, { amount: 5000, method: 'cash', reference: null });

// Vaccines
for (const [code, name] of [['BCG', 'BCG Vaccine'], ['OPV', 'Oral Polio Vaccine'], ['HEPB', 'Hepatitis B Vaccine'], ['PENTA', 'Pentavalent Vaccine'], ['MR', 'Measles-Rubella Vaccine'], ['TD', 'Tetanus-Diphtheria (Td)']]) await admin('POST', '/api/vaccination/vaccines', { code, name });
const vaccines = await admin('GET', '/api/vaccination/vaccines') as any[];
await admin('POST', '/api/vaccination/records', { patientId: visits[5].patientId, vaccineId: vaccines.find((v) => v.code === 'MR').id, doseNumber: 2, administeredOn: inDays(0), nextDueOn: null, lotNumber: 'MR2611A', remarks: 'No reaction' });

await db.query("UPDATE hospital_profiles SET hospital_name='VRSI', hospital_type='Multi-speciality Hospital'");
console.log('ok', { anil: anil.id, visits: visits.map((v) => `${v.id}:${v.tokenNumber}`), admission: adm.id, patients: patients.map((p) => `${p.id}:${p.mrdNumber}`) });
await db.end();

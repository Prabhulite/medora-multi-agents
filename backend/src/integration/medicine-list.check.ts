import assert from 'node:assert/strict';
import type { CheckContext } from './context.js';
import { allergyClash, assertNoRecordedAllergy } from '../modules/clinical/services/allergy-check.js';

/** Medicine list for prescribing (no stock): add, rename, switch off / on, search, duplicate guard, permissions. */
export default async function check(ctx: CheckContext) {
  const tag = Date.now().toString().slice(-6);
  const name = `Amoxyclav Test ${tag}`;
  const added = await ctx.ok('POST', '/api/pharmacy/medicine-list', { brandName: name, genericName: 'Amoxicillin + Clavulanic acid', form: 'tablet', strength: '625 mg' }, 201);
  assert.match(added.medicineCode, /^MED-\d{5}$/, 'Code given automatically');
  assert.equal(added.isActive, true);
  const second = await ctx.ok('POST', '/api/pharmacy/medicine-list', { brandName: `${name} Syrup`, form: 'syrup' }, 201);
  assert.equal(second.genericName, `${name} Syrup`, 'Generic name defaults to the medicine name');
  assert.notEqual(second.medicineCode, added.medicineCode);
  assert.equal((await ctx.request('POST', '/api/pharmacy/medicine-list', { brandName: name.toUpperCase(), strength: '625 MG' })).status, 409, 'Same name and strength refused');
  assert.equal((await ctx.request('POST', '/api/pharmacy/medicine-list', { brandName: '  ' })).status, 422, 'Name is required');
  assert.equal((await ctx.request('POST', '/api/pharmacy/medicine-list', { brandName: `${name} 2`, medicineCode: added.medicineCode })).status, 409, 'Code must be unique');

  const renamed = await ctx.ok('PATCH', `/api/pharmacy/medicine-list/${added.id}`, { brandName: `${name} Duo`, strength: '1 g' });
  assert.equal(renamed.brandName, `${name} Duo`);
  assert.equal(renamed.strength, '1 g');
  assert.equal(renamed.medicineCode, added.medicineCode, 'Code does not change on rename');

  const found = await ctx.ok('GET', `/api/pharmacy/medicine-list?search=${encodeURIComponent(`Test ${tag}`)}`);
  assert.equal(found.items.length, 2);
  assert.ok(found.activeTotal >= 2);

  // Switched off: gone from the list and from the prescribing lookup, back after switching on.
  await ctx.ok('PATCH', `/api/pharmacy/medicine-list/${second.id}`, { isActive: false });
  const active = await ctx.ok('GET', `/api/pharmacy/medicine-list?search=${encodeURIComponent(`Test ${tag}`)}`);
  assert.deepEqual(active.items.map((m: { id: number }) => m.id), [added.id]);
  const all = await ctx.ok('GET', `/api/pharmacy/medicine-list?all=1&search=${encodeURIComponent(`Test ${tag}`)}`);
  assert.equal(all.items.length, 2, 'Switched-off medicine still listed with all=1');
  const prescribing = await ctx.ok('GET', `/api/pharmacy/medications?search=${encodeURIComponent(`Test ${tag}`)}`);
  const prescribingIds = (Array.isArray(prescribing) ? prescribing : prescribing.items ?? []).map((m: { id: number }) => m.id);
  assert.ok(!prescribingIds.includes(second.id), 'Switched-off medicine not offered when prescribing');
  await ctx.ok('PATCH', `/api/pharmacy/medicine-list/${second.id}`, { isActive: true });

  assert.equal((await ctx.request('PATCH', '/api/pharmacy/medicine-list/999999999', { brandName: 'X' })).status, 404);

  // Names-only Excel import: check first (nothing saved), then import; existing names are left alone.
  const sheet = [
    { row: 2, brandName: `Pantop ${tag} Tab`, strength: '40 mg', genericName: 'Pantoprazole' },
    { row: 3, brandName: `${name} Duo`, strength: '1 g' },
    { row: 4, brandName: `pantop ${tag} tab`, strength: '40 MG' },
    { row: 5, brandName: '' },
    { row: 6, brandName: `Dolo ${tag} Syrup`, medicineCode: added.medicineCode },
  ];
  const preview = await ctx.ok('POST', '/api/pharmacy/medicine-list/import', { rows: sheet, commit: false });
  assert.deepEqual(preview.summary, { rows: 5, newMedicines: 1, existing: 2, errors: 2 });
  assert.equal(Number((await ctx.dataSource.query('SELECT COUNT(*) AS n FROM medications WHERE brand_name = ?', [`Pantop ${tag} Tab`]))[0].n), 0, 'Check saves nothing');
  const imported = await ctx.ok('POST', '/api/pharmacy/medicine-list/import', { rows: sheet, commit: true }, 201);
  assert.equal(imported.summary.newMedicines, 1);
  const [pantop] = await ctx.dataSource.query('SELECT generic_name AS g, form, medicine_code AS code FROM medications WHERE brand_name = ?', [`Pantop ${tag} Tab`]);
  assert.equal(pantop.g, 'Pantoprazole');
  assert.equal(pantop.form, 'tablet', 'Form read from the name');
  assert.match(pantop.code, /^MED-\d{5}$/);
  assert.equal((await ctx.ok('POST', '/api/pharmacy/medicine-list/import', { rows: sheet.slice(0, 1), commit: true }, 201)).summary.newMedicines, 0, 'Importing again adds nothing');

  // A starter service with a placeholder price: saving a real price clears the note, so the OP bill can use it.
  const [cat] = await ctx.dataSource.query('SELECT id FROM service_categories ORDER BY id LIMIT 1');
  const [dept] = await ctx.dataSource.query('SELECT id FROM departments ORDER BY id LIMIT 1');
  if (cat && dept) {
    const svc = await ctx.ok('POST', '/api/services', { serviceName: `Dressing check ${tag}`, categoryId: Number(cat.id), departmentId: Number(dept.id), serviceType: 'OP', billingApplicable: 'OP', defaultPrice: 2, defaultDiscountPercent: 0, effectiveFrom: new Date().toISOString().slice(0, 10), description: 'Starter catalog: placeholder price; review before patient billing.' }, 201);
    const priced = await ctx.ok('PUT', `/api/services/${svc.id}`, { serviceName: `Dressing check ${tag}`, categoryId: Number(cat.id), departmentId: Number(dept.id), serviceType: 'OP', billingApplicable: 'OP', defaultPrice: 150, defaultDiscountPercent: 0, effectiveFrom: new Date().toISOString().slice(0, 10), description: 'Starter catalog: placeholder price; review before patient billing.' });
    assert.equal(priced.description ?? null, null, 'Placeholder note cleared when a real price is saved');
    assert.equal(Number(priced.defaultPrice), 150);
    const kept = await ctx.ok('PUT', `/api/services/${svc.id}`, { serviceName: `Dressing check ${tag}`, categoryId: Number(cat.id), departmentId: Number(dept.id), serviceType: 'OP', billingApplicable: 'OP', defaultPrice: 150, defaultDiscountPercent: 0, effectiveFrom: new Date().toISOString().slice(0, 10), description: 'Small wound dressing' });
    assert.equal(kept.description, 'Small wound dressing', 'Other descriptions are kept');
  }

  // New user with no username / password typed: username from the name, first password = username + last 4 of mobile.
  const [anyRole] = await ctx.dataSource.query("SELECT id FROM roles WHERE code = 'front_desk' LIMIT 1");
  const [anyDept] = await ctx.dataSource.query('SELECT id FROM departments ORDER BY id LIMIT 1');
  const person = `Dr. Kavya ${tag} Raman`;
  const madeUser = await ctx.ok('POST', '/api/users', { fullName: person, mobileNumber: '98400 14821', departmentId: Number(anyDept.id), roleIds: [Number(anyRole.id)] }, 201);
  assert.equal(madeUser.username, `kavya.${tag}.raman`, 'Username made from the name (title dropped)');
  assert.equal(madeUser.initialPassword, `kavya.${tag}.raman4821`, 'First password is username + last 4 digits of the mobile');
  assert.equal((await ctx.request('POST', '/api/auth/login', { username: madeUser.username, password: madeUser.initialPassword })).status, 200, 'The new person can sign in');
  const suggestion = await ctx.ok('GET', `/api/users/username-suggestion?name=${encodeURIComponent(person)}`);
  assert.equal(suggestion.username, `kavya.${tag}.raman2`, 'Same name again gets a number');
  const twin = await ctx.ok('POST', '/api/users', { fullName: person, mobileNumber: '9840000007', departmentId: Number(anyDept.id), roleIds: [Number(anyRole.id)] }, 201);
  assert.equal(twin.username, `kavya.${tag}.raman2`);
  const typed = await ctx.ok('POST', '/api/users', { fullName: `Typed ${tag}`, username: `typed.${tag}`, password: 'Typed12345', mobileNumber: '9840000008', departmentId: Number(anyDept.id), roleIds: [Number(anyRole.id)] }, 201);
  assert.equal(typed.username, `typed.${tag}`);
  assert.equal(typed.initialPassword, undefined, 'A typed password is never sent back');

  // Allergy matching: by word, by drug family, with Indian spellings; unrelated medicines and part-words are allowed.
  const blocked: Array<[string, string]> = [['Penicillin', 'Penicillin V 250 mg'], ['Penicillin', 'Amoxycillin 500 mg'], ['Amoxicillin', 'Ampicillin injection'],
    ['Sulpha drugs', 'Cotrimoxazole DS'], ['Aspirin', 'Ibuprofen 400'], ['Cephalosporins', 'Cefixime 200'], ['ciprofloxacin', 'Levofloxacin 500'], ['Cephalexin', 'Cefalexin 500']];
  for (const [allergen, medicine] of blocked) assert.ok(allergyClash(allergen, medicine), `${medicine} blocked for ${allergen} allergy`);
  const allowed: Array<[string, string]> = [['Penicillin', 'Paracetamol 650'], ['Sulfa', 'Sulfur ointment'], ['Aspirin', 'Pantoprazole 40'], ['Dust', 'Cetirizine 10'], ['Azithromycin', 'Amoxicillin 500']];
  for (const [allergen, medicine] of allowed) assert.equal(allergyClash(allergen, medicine), null, `${medicine} allowed for ${allergen} allergy`);

  // Allergy groups: seeded with the seven built-in families; a new group blocks its medicines; switched off, it does not.
  const groups = await ctx.ok('GET', '/api/clinical/allergy-families');
  assert.ok(groups.some((g: { name: string }) => g.name === 'Penicillins'), 'Built-in groups are in the list');
  const carba = await ctx.ok('POST', '/api/clinical/allergy-families', { name: `Carbapenems ${tag}`, aliases: 'carbapenem', members: 'meropenem, imipenem,\n ertapenem' }, 201);
  assert.equal(carba.members, 'meropenem, imipenem, ertapenem', 'Members tidied');
  assert.equal((await ctx.request('POST', '/api/clinical/allergy-families', { name: `carbapenems ${tag}`, members: 'meropenem' })).status, 409, 'Duplicate group name refused');
  const allergic = await ctx.ok('POST', '/api/patients', { firstName: 'Carba', lastName: `Allergy ${tag}`, gender: 'female', ageYears: 30, createVisit: false, contact: { mobileNumber: '9876500196' } }, 201);
  await ctx.ok('POST', `/api/clinical/patients/${allergic.id}/allergies`, { allergen: 'Imipenem', severity: 'severe' }, 201);
  await assert.rejects(() => assertNoRecordedAllergy(ctx.dataSource.manager, allergic.id, ['Meropenem 1 g injection']), /same drug family/, 'Imipenem allergy blocks meropenem (same group)');
  await ctx.ok('PATCH', `/api/clinical/allergy-families/${carba.id}`, { isActive: false });
  await assertNoRecordedAllergy(ctx.dataSource.manager, allergic.id, ['Meropenem 1 g injection']);
  assert.equal((await ctx.request('PATCH', '/api/clinical/allergy-families/999999', { isActive: false })).status, 404);

  // OT record: saved when the surgery is completed, editable afterwards, refused before completion.
  const [anyDoctor] = await ctx.dataSource.query('SELECT id FROM doctor_master WHERE is_active = 1 ORDER BY id LIMIT 1');
  const room = await ctx.ok('POST', '/api/surgery/rooms', { code: `OTN${tag}`.slice(0, 20), name: 'OT notes room' }, 201);
  const start = new Date(Date.now() + 86400000 * 30);
  const sc = await ctx.ok('POST', '/api/surgery/cases', { patientId: allergic.id, surgeonId: Number(anyDoctor.id), roomId: room.id, procedure: 'Hernia repair', plannedStart: start.toISOString(), plannedEnd: new Date(start.getTime() + 3600000).toISOString() }, 201);
  assert.equal((await ctx.request('PATCH', `/api/surgery/cases/${sc.id}/notes`, { operativeNotes: 'Too early' })).status, 409, 'OT notes only after completion');
  await ctx.ok('PATCH', `/api/surgery/cases/${sc.id}/action`, { action: 'start' });
  const done = await ctx.ok('PATCH', `/api/surgery/cases/${sc.id}/action`, { action: 'complete', outcomeNote: 'Uneventful', anaesthesiaType: 'Spinal anaesthesia', operativeNotes: 'Mesh repair, no complications', implants: 'Prolene mesh 15x15 cm, lot M123' });
  assert.equal(done.anaesthesiaType, 'Spinal anaesthesia');
  assert.equal(done.implants, 'Prolene mesh 15x15 cm, lot M123');
  const edited = await ctx.ok('PATCH', `/api/surgery/cases/${sc.id}/notes`, { operativeNotes: 'Mesh repair, drain placed', implants: null });
  assert.equal(edited.operativeNotes, 'Mesh repair, drain placed');
  assert.equal(edited.implants, null, 'Implants cleared');
  // Operation price list: five charges per operation, used to fill the surgery bill.
  const op = await ctx.ok('POST', '/api/surgery/procedures', { name: `Lap appendectomy ${tag}`, surgeonFee: 15000, anaesthetistFee: 4000, assistantFee: 2000, theatreCharge: 6000, consumablesCharge: 3500.5 }, 201);
  assert.equal(op.total, 30500.5, 'Total of the five charges');
  assert.equal((await ctx.request('POST', '/api/surgery/procedures', { name: `lap APPENDECTOMY ${tag}` })).status, 409, 'Same operation twice refused');
  const opEdited = await ctx.ok('PATCH', `/api/surgery/procedures/${op.id}`, { theatreCharge: 7000 });
  assert.equal(opEdited.theatreCharge, 7000); assert.equal(opEdited.surgeonFee, 15000);
  await ctx.ok('PATCH', `/api/surgery/procedures/${op.id}`, { isActive: false });
  assert.ok(!(await ctx.ok('GET', '/api/surgery/procedures') as Array<{ id: number }>).some((r) => r.id === op.id), 'Switched-off operation hidden from the bill');
  assert.ok((await ctx.ok('GET', '/api/surgery/procedures?includeInactive=true') as Array<{ id: number }>).some((r) => r.id === op.id));
  assert.equal((await ctx.request('PATCH', '/api/surgery/procedures/999999', { isActive: true })).status, 404);

  ctx.asLimitedUser();
  assert.equal((await ctx.request('GET', '/api/pharmacy/medicine-list')).status, 403);
  assert.equal((await ctx.request('POST', '/api/pharmacy/medicine-list', { brandName: 'Blocked' })).status, 403);
  assert.equal((await ctx.request('PATCH', `/api/pharmacy/medicine-list/${added.id}`, { brandName: 'Blocked' })).status, 403);
  ctx.asAdmin();
}

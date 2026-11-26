import assert from 'node:assert/strict';
import type { CheckContext } from './context.js';

export default async function check(ctx: CheckContext) {
  const tag = Date.now();
  const [bed] = await ctx.dataSource.query('SELECT id, ward_id AS wardId FROM beds WHERE ward_id = 1 ORDER BY id LIMIT 1') as Array<{id:number;wardId:number}>;
  assert.ok(bed, 'Test ward needs a bed');
  const result: {insertId:number} = await ctx.dataSource.query('INSERT INTO admissions (admission_number,patient_id,bed_id,admitted_at,status) VALUES (?,1,?,CURRENT_TIMESTAMP(),?)', [`IPB-${tag}`,bed.id,'admitted']);
  const admissionId = result.insertId;
  const medication: {insertId:number} = await ctx.dataSource.query("INSERT INTO medications (medicine_code,generic_name,brand_name,form,is_active) VALUES (?, 'Synthetic ward medicine', 'Synthetic ward medicine', 'tablet', 1)", [`IPB-${tag}`]);
  await ctx.ok('POST','/api/inpatient-billing/tariffs',{wardId:bed.wardId,dailyRate:750,effectiveFrom:'2020-01-01'},201);
  const accrual = await ctx.ok('POST',`/api/inpatient-billing/admissions/${admissionId}/room-charges`,{});
  assert.ok(accrual.bill.lines.some((l:{category:string})=>l.category==='room'));
  const again = await ctx.ok('POST',`/api/inpatient-billing/admissions/${admissionId}/room-charges`,{});
  assert.equal(again.accrual.created,0);
  assert.equal((await ctx.request('POST',`/api/inpatient-billing/admissions/${admissionId}/charges`,{category:'service',description:'Bad',quantity:1,unitPrice:1.234})).status,422);
  await ctx.ok('POST',`/api/inpatient-billing/admissions/${admissionId}/charges`,{category:'service',description:'Synthetic ward service',quantity:2,unitPrice:100},201);
  // Bill headings: chosen heading is kept, price-list items take theirs from the list, old-style lines are grouped sensibly.
  await ctx.ok('POST',`/api/inpatient-billing/admissions/${admissionId}/charges`,{category:'service',billHead:'nursing',description:'Nursing care per day',quantity:3,unitPrice:400},201);
  assert.equal((await ctx.request('POST',`/api/inpatient-billing/admissions/${admissionId}/charges`,{category:'service',billHead:'not_a_head',description:'X',unitPrice:1})).status,422);
  const gasItem = await ctx.ok('POST','/api/billing/charges',{code:`IPB-GAS-${tag}`,name:'Oxygen per hour',category:'Theatre gases',unitPrice:150,isActive:true},201);
  // Price-list search ranks names that start with the text above names that only contain it ("oxygen" vs "...oxygenator...").
  await ctx.ok('POST','/api/billing/charges',{code:`IPB-KIT-${tag}`,name:'Cardiac kit (oxygenator, grafts)',category:'Consumables',unitPrice:45000,isActive:true},201);
  const found = await ctx.ok('GET','/api/inpatient-billing/charge-items?search=oxygen') as Array<{code:string;name:string}>;
  const at = (code:string) => found.findIndex((r) => r.code === code);
  assert.ok(at(`IPB-GAS-${tag}`) >= 0 && at(`IPB-KIT-${tag}`) > at(`IPB-GAS-${tag}`), 'Oxygen per hour is listed before the oxygenator kit');
  assert.ok(/^oxygen/i.test(found[0]?.name ?? ''), 'The best match comes first');
  await ctx.ok('POST',`/api/inpatient-billing/admissions/${admissionId}/charges`,{category:'service',chargeMasterId:gasItem.id,quantity:4},201);
  const [doc] = await ctx.dataSource.query('SELECT id, name FROM doctor_master WHERE is_active=1 ORDER BY id LIMIT 1');
  const surgItem = await ctx.ok('POST','/api/billing/charges',{code:`IPB-SURG-${tag}`,name:'Surgeon fee - minor',category:'Surgeon fees',unitPrice:2000,isActive:true},201);
  const withDoctor = await ctx.ok('POST',`/api/inpatient-billing/admissions/${admissionId}/charges`,{category:'professional',chargeMasterId:surgItem.id,doctorId:doc.id},201);
  assert.ok(withDoctor.lines.some((l:{description:string;head:string})=>l.description===`Surgeon fee - minor - ${doc.name}`&&l.head==='surgeon'),'Price-list doctor fee names the doctor');
  const heads = (await ctx.ok('GET','/api/inpatient-billing/bill-heads')).map((h:{key:string})=>h.key);
  assert.ok(heads.includes('surgeon') && heads.includes('transfusion'));
  // A lab test / scan ordered for an admitted patient lands on the IP bill; cancelling the order takes it off.
  const labTest: {insertId:number} = await ctx.dataSource.query("INSERT INTO laboratory_tests (test_code,test_name,category,price,is_active) VALUES (?, 'IPB haemogram', 'Haematology', 320, 1)",[`IPB-L-${tag}`]);
  const modality: {insertId:number} = await ctx.dataSource.query("INSERT INTO radiology_modalities (modality_code,modality_name,category,price,is_active) VALUES (?, 'IPB X-ray', 'X-ray', 450, 1)",[`IPB-R-${tag}`]);
  const labOrder = await ctx.ok('POST','/api/laboratory/orders',{patientId:1,testId:labTest.insertId},201);
  const labOrder2 = await ctx.ok('POST','/api/laboratory/orders',{patientId:1,testId:labTest.insertId},201);
  await ctx.ok('POST','/api/radiology/orders',{patientId:1,modalityId:modality.insertId,studyName:'Chest PA view'},201);
  await ctx.ok('POST',`/api/laboratory/orders/${labOrder2.id}/cancel`,{reason:'Ordered twice by mistake'});
  const headed = await ctx.ok('GET',`/api/inpatient-billing/admissions/${admissionId}/bill`);
  const head = (key:string)=>headed.byHead.find((h:{head:string})=>h.head===key);
  assert.equal(head('nursing').amount,1200);
  assert.equal(head('theatre_gases').amount,600,'Price-list item takes its heading from the list category');
  assert.equal(head('bed').lines>0,true,'Room charges show under Bed charges');
  assert.equal(head('services').amount,200,'Typed service without a heading falls under Other services');
  assert.equal(head('laboratory').amount,320,'Only the order still active is billed');
  assert.equal(head('radiology').amount,450);
  assert.ok(headed.lines.some((l:{description:string;status:string})=>l.description.includes(labOrder.orderNumber)&&l.status==='active'));
  assert.ok(headed.lines.some((l:{description:string;status:string})=>l.description.includes(labOrder2.orderNumber)&&l.status==='cancelled'));
  assert.equal(head('surgeon').amount,2000);
  assert.equal(headed.byHead.reduce((t:number,h:{amount:number})=>t+h.amount,0),headed.totals.gross,'Headings add up to the gross');
  const batch: {insertId:number} = await ctx.dataSource.query('INSERT INTO inventory_batches (medication_id,batch_number,expiry_date,purchase_price,selling_price,quantity,is_active,is_quarantined) VALUES (?,?,DATE_ADD(CURRENT_DATE(),INTERVAL 2 YEAR),10,25,10,1,0)',[medication.insertId,`IPB-${tag}`]);
  const request = await ctx.ok('POST','/api/inpatient-billing/ward-requests',{admissionId,lines:[{medicationId:medication.insertId,quantity:2}]},201);
  const issue = await ctx.ok('POST',`/api/inpatient-billing/ward-requests/${request.id}/issue`,{lines:[{lineId:request.lines[0].id,quantity:2}]});
  assert.equal(issue.request.status,'issued');
  assert.equal((await ctx.request('POST',`/api/inpatient-billing/ward-requests/${request.id}/issue`,{lines:[{lineId:request.lines[0].id,quantity:1}]})).status,409);
  await ctx.ok('POST',`/api/inpatient-billing/ward-issues/${issue.issueId}/receive`,{});
  await ctx.ok('POST',`/api/inpatient-billing/ward-issues/${issue.issueId}/return`,{allocationId:issue.request.issues[0].allocations[0].id,quantity:1,reason:'Unused medicine'});
  const [stock] = await ctx.dataSource.query('SELECT quantity FROM inventory_batches WHERE id=?',[batch.insertId]);
  assert.equal(Number(stock.quantity),9);
  await ctx.dataSource.query("UPDATE admissions SET status='discharged', discharged_at=CURRENT_TIMESTAMP() WHERE id=?",[admissionId]);
  const finalized=await ctx.ok('POST',`/api/inpatient-billing/admissions/${admissionId}/finalize`,{discount:0,tax:0,applyAdvances:true});
  assert.ok(finalized.invoice.id);
  const items = await ctx.dataSource.query('SELECT description FROM invoice_items WHERE invoice_id=?',[finalized.invoice.id]);
  assert.ok(items.some((i:{description:string})=>i.description.startsWith('Nursing charges:')),'Invoice lines carry the bill heading');
  // After the bill is final, new orders are not added to it.
  const lateOrder = await ctx.ok('POST','/api/laboratory/orders',{patientId:1,testId:labTest.insertId},201);
  const [{n:late}] = await ctx.dataSource.query('SELECT COUNT(*) AS n FROM inpatient_charges WHERE accrual_key=? AND admission_id=?',[`lab:${lateOrder.id}`,admissionId]);
  assert.equal(Number(late),0);
  const duplicate=await ctx.ok('POST',`/api/inpatient-billing/admissions/${admissionId}/finalize`,{discount:0,tax:0,applyAdvances:true});
  assert.equal(duplicate.invoice.id,finalized.invoice.id);
  assert.equal((await ctx.request('POST',`/api/inpatient-billing/admissions/${admissionId}/charges`,{category:'other',description:'Too late',unitPrice:1})).status,409);
  ctx.asLimitedUser();assert.equal((await ctx.request('GET',`/api/inpatient-billing/admissions/${admissionId}/bill`)).status,403);ctx.asAdmin();
}

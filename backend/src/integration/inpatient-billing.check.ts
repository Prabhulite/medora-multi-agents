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
  const duplicate=await ctx.ok('POST',`/api/inpatient-billing/admissions/${admissionId}/finalize`,{discount:0,tax:0,applyAdvances:true});
  assert.equal(duplicate.invoice.id,finalized.invoice.id);
  assert.equal((await ctx.request('POST',`/api/inpatient-billing/admissions/${admissionId}/charges`,{category:'other',description:'Too late',unitPrice:1})).status,409);
  ctx.asLimitedUser();assert.equal((await ctx.request('GET',`/api/inpatient-billing/admissions/${admissionId}/bill`)).status,403);ctx.asAdmin();
}

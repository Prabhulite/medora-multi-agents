import assert from 'node:assert/strict';
import type { CheckContext } from './context.js';

const pad = (n: number) => String(n).padStart(2, '0');
const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

export default async function check(ctx: CheckContext) {
  const { ok, request, dataSource } = ctx;
  ctx.asAdmin();
  const tag = Date.now().toString(36).toUpperCase();
  const today = localToday();

  // Seed four patients and a service category of our own so reruns never collide.
  const mrds = [1, 2, 3, 4].map((n) => `MEMB-${tag}-${n}`);
  await dataSource.query(`INSERT INTO patients (mrd_number,first_name,last_name,gender) VALUES ${mrds.map(() => "(?,'Member','Check','other')").join(',')}`, mrds);
  const patientRows = await dataSource.query('SELECT id, mrd_number AS mrd FROM patients WHERE mrd_number IN (?)', [mrds]) as Array<{ id: number; mrd: string }>;
  const [p1, p2, p3, p4] = mrds.map((mrd) => Number(patientRows.find((r) => r.mrd === mrd)!.id));
  await dataSource.query('INSERT INTO service_categories (code,name) VALUES (?,?)', [`MEMB-${tag}-CAT`, `Membership check ${tag}`]);
  const [{ id: rawCategoryId }] = await dataSource.query('SELECT id FROM service_categories WHERE code = ?', [`MEMB-${tag}-CAT`]);
  const categoryId = Number(rawCategoryId);

  // Schemes: success, validation failures, duplicate code conflict.
  const schemeCode = `MEMB-${tag}-FAM`;
  const scheme = await ok('POST', '/api/memberships/schemes', { code: schemeCode, name: `Family plan ${tag}`, kind: 'family', validityMonths: 1, fee: 500, maxMembers: 3, rules: [{ area: 'opd', discountPercent: 10 }, { area: 'pharmacy', discountPercent: 5 }, { area: 'opd', serviceCategoryId: categoryId, discountPercent: 25 }] }, 201);
  assert.equal(scheme.rules.length, 3);
  assert.equal(scheme.fee, 500);
  assert.equal((await request('POST', '/api/memberships/schemes', { code: `MEMB-${tag}-BAD`, name: 'Bad', kind: 'family', validityMonths: 12, rules: [{ area: 'opd', discountPercent: 150 }] })).status, 422);
  assert.equal((await request('POST', '/api/memberships/schemes', { code: `MEMB-${tag}-IND`, name: 'Bad individual', kind: 'individual', validityMonths: 12, maxMembers: 2 })).status, 422);
  assert.equal((await request('POST', '/api/memberships/schemes', { code: `MEMB-${tag}-FEE`, name: 'Bad fee', kind: 'family', validityMonths: 12, fee: 10.555 })).status, 422);
  assert.equal((await request('POST', '/api/memberships/schemes', { code: schemeCode, name: 'Duplicate', kind: 'family', validityMonths: 12 })).status, 409);
  assert.equal((await request('POST', '/api/memberships', { schemeId: scheme.id, primaryPatientId: p1, corporateName: null, members: [{ patientId: p2, relation: 'self' }] })).status, 422);

  // Membership enrolment and one-active-membership-per-patient rule.
  const membership = await ok('POST', '/api/memberships', { schemeId: scheme.id, primaryPatientId: p1, feeReference: `RCPT-${tag}`, members: [{ patientId: p2, relation: 'spouse' }] }, 201);
  assert.match(membership.membershipNumber, /^MBR\//);
  assert.equal(membership.status, 'active');
  assert.equal(membership.startDate, today);
  assert.equal(membership.activeMemberCount, 2);
  assert.equal(membership.feeAmount, 500);
  assert.equal((await request('POST', '/api/memberships', { schemeId: scheme.id, primaryPatientId: p2 })).status, 409);

  // Discount lookup.
  const categoryDiscount = await ok('GET', `/api/memberships/discount?patientId=${p2}&area=opd&serviceCategoryId=${categoryId}`);
  assert.equal(categoryDiscount.discountPercent, 25);
  assert.equal(categoryDiscount.ruleSource, 'service_category');
  assert.equal(categoryDiscount.membership.id, membership.id);
  assert.equal((await ok('GET', `/api/memberships/discount?patientId=${p2}&area=opd`)).discountPercent, 10);
  assert.equal((await ok('GET', `/api/memberships/discount?patientId=${p1}&area=laboratory`)).eligible, false);
  assert.equal((await ok('GET', `/api/memberships/discount?patientId=${p4}&area=opd`)).membership, null);
  assert.equal((await request('GET', `/api/memberships/discount?patientId=${p4}&area=dental`)).status, 422);

  // Bulk upload: all-or-nothing rejects, partial mode reports per-row errors and respects the member limit.
  const bulkRows = [{ mrdNumber: mrds[2], relation: 'child' }, { patientId: p4, relation: 'parent' }, { mrdNumber: `MEMB-${tag}-NOPE`, relation: 'other' }];
  assert.equal((await request('POST', `/api/memberships/${membership.id}/members/bulk`, { allOrNothing: true, rows: bulkRows })).status, 422);
  assert.equal((await ok('GET', `/api/memberships/${membership.id}`)).activeMemberCount, 2);
  const bulk = await ok('POST', `/api/memberships/${membership.id}/members/bulk`, { allOrNothing: false, rows: bulkRows });
  assert.equal(bulk.added, 1);
  assert.equal(bulk.failed, 2);
  assert.equal(bulk.rows[0].status, 'added');
  assert.equal(bulk.rows[1].status, 'error');
  assert.equal(bulk.rows[2].error, 'Patient not found');
  assert.equal((await request('POST', `/api/memberships/${membership.id}/members`, { patientId: p4, relation: 'parent' })).status, 409);
  const afterBulk = await ok('GET', `/api/memberships/${membership.id}`);
  const childMember = afterBulk.members.find((m: { patientId: number }) => m.patientId === p3);
  const selfMember = afterBulk.members.find((m: { relation: string }) => m.relation === 'self');
  assert.equal((await request('POST', `/api/memberships/${membership.id}/members/${selfMember.id}/remove`, { reason: 'Not allowed' })).status, 409);
  await ok('POST', `/api/memberships/${membership.id}/members/${childMember.id}/remove`, { reason: 'Moved away' });
  const withParent = await ok('POST', `/api/memberships/${membership.id}/members`, { patientId: p4, relation: 'parent' }, 201);
  assert.equal(withParent.activeMemberCount, 3);
  assert.ok((await ok('GET', `/api/memberships/members?search=MEMB-${tag}&status=active`)).length >= 3);

  // Renewal extends the end date and logs the renewal.
  const renewed = await ok('POST', `/api/memberships/${membership.id}/renew`, { feeReference: `RCPT-${tag}-R` });
  assert.ok(renewed.endDate > membership.endDate);
  assert.equal(renewed.renewals.length, 1);
  assert.equal(renewed.renewals[0].previousEndDate, membership.endDate);

  // Utilisation log.
  await dataSource.query('INSERT INTO invoices (invoice_number,patient_id) VALUES (?,?)', [`MEMB-${tag}-INV`, p2]);
  const [{ id: rawInvoiceId }] = await dataSource.query('SELECT id FROM invoices WHERE invoice_number = ?', [`MEMB-${tag}-INV`]);
  const invoiceId = Number(rawInvoiceId);
  const usage = await ok('POST', '/api/memberships/usages', { patientId: p2, invoiceId, area: 'opd', serviceCategoryId: categoryId, grossAmount: 1000, discountAmount: 250 }, 201);
  assert.equal(usage.discountPercent, 25);
  assert.equal(usage.discountAmount, 250);
  assert.equal((await request('POST', '/api/memberships/usages', { patientId: p2, invoiceId, area: 'opd', serviceCategoryId: categoryId, grossAmount: 1000, discountAmount: 250 })).status, 409);
  assert.equal((await request('POST', '/api/memberships/usages', { patientId: p2, invoiceId, area: 'pharmacy', grossAmount: 100, discountAmount: 50 })).status, 422);
  assert.equal((await request('POST', '/api/memberships/usages', { patientId: p1, invoiceId, area: 'opd', discountAmount: 10 })).status, 422);

  // Reports.
  const discounts = await ok('GET', `/api/memberships/reports/discounts?from=${today}&to=${today}&schemeId=${scheme.id}`);
  assert.equal(discounts.totals.discountAmount, 250);
  assert.equal(discounts.rows[0].area, 'opd');
  const active = await ok('GET', '/api/memberships/reports/active-members');
  assert.equal(active.rows.find((r: { schemeId: number }) => r.schemeId === scheme.id).members, 3);
  const expiring = await ok('GET', '/api/memberships/reports/expiring?days=120');
  assert.ok(expiring.rows.some((r: { id: number }) => r.id === membership.id));
  assert.equal((await request('GET', `/api/memberships/reports/discounts?from=${today}&to=2000-01-01`)).status, 422);

  const reversed = await ok('POST', `/api/memberships/usages/${usage.id}/reverse`, { reason: 'Invoice re-issued' });
  assert.equal(reversed.status, 'reversed');
  assert.equal((await request('POST', `/api/memberships/usages/${usage.id}/reverse`, { reason: 'Again' })).status, 409);
  assert.equal((await ok('GET', `/api/memberships/reports/discounts?from=${today}&to=${today}&schemeId=${scheme.id}`)).totals.discountAmount, 0);

  // Permissions.
  ctx.asLimitedUser();
  assert.equal((await request('GET', '/api/memberships')).status, 403);
  assert.equal((await request('POST', '/api/memberships/schemes', { code: `MEMB-${tag}-X`, name: 'Nope', kind: 'family', validityMonths: 12 })).status, 403);
  assert.equal((await request('GET', `/api/memberships/discount?patientId=${p1}&area=opd`)).status, 403);
  ctx.asAdmin();

  // Cancellation is a status change and releases members.
  const cancelled = await ok('POST', `/api/memberships/${membership.id}/cancel`, { reason: 'Requested by member' });
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.activeMemberCount, 0);
  assert.equal((await request('POST', `/api/memberships/${membership.id}/cancel`, { reason: 'Again please' })).status, 409);
  assert.equal((await request('POST', `/api/memberships/${membership.id}/renew`, {})).status, 409);
  assert.equal((await ok('GET', `/api/memberships/discount?patientId=${p2}&area=opd`)).membership, null);
  assert.ok((await ok('GET', `/api/memberships?search=${encodeURIComponent(membership.membershipNumber)}&status=cancelled`)).some((m: { id: number }) => m.id === membership.id));
}

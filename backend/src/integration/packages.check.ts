import assert from 'node:assert/strict';
import type { CheckContext } from './context.js';

/** Treatment packages: one fixed price replaces covered charges; extra days and uncovered heads are still charged. */
export default async function check(ctx: CheckContext) {
  const tag = Date.now().toString().slice(-6);
  const pkg = await ctx.ok('POST', '/api/inpatient-billing/packages', { code: `LAPCHOLE${tag}`, name: `Lap cholecystectomy ${tag}`, price: 55000, includedDays: 2, coveredHeads: ['bed', 'nursing', 'theatre', 'surgeon', 'consumables'], inclusions: 'Ward bed 2 days, OT, surgeon, routine consumables', exclusions: 'Lab, imaging, pharmacy, extra days' }, 201);
  assert.deepEqual(pkg.coveredLabels, ['Bed charges', 'Nursing charges', 'Theatre charges', 'Surgeon fees', 'Consumables']);
  assert.equal((await ctx.request('POST', '/api/inpatient-billing/packages', { code: `BAD${tag}`, name: 'Bad', price: 10, includedDays: 1, coveredHeads: ['package'] })).status, 422, 'Package cannot cover itself');
  assert.equal((await ctx.request('POST', '/api/inpatient-billing/packages', { code: `LAPCHOLE${tag}`, name: 'Dup', price: 10, includedDays: 1, coveredHeads: ['bed'] })).status, 409);

  const patient = await ctx.ok('POST', '/api/patients', { firstName: 'Package', lastName: `Patient${tag}`, gender: 'female', ageYears: 44, createVisit: false, contact: { mobileNumber: `95432${tag.slice(-5)}` } }, 201);
  const ward = await ctx.ok('POST', '/api/inpatient/wards', { code: `PKW${tag}`, name: `Package ward ${tag}`, wardType: 'general', floor: 1 }, 201);
  const [bed] = await ctx.ok('POST', `/api/inpatient/wards/${ward.id}/beds`, { numbers: [`PK-${tag}`] }, 201);
  await ctx.ok('POST', '/api/inpatient-billing/tariffs', { wardId: ward.id, dailyRate: 2000, nursingRate: 500, effectiveFrom: '2020-01-01' }, 201);
  const admission = await ctx.ok('POST', '/api/inpatient/admissions', { patientId: patient.id, bedId: bed.id }, 201);
  // Admitted two days ago: three stay days (0, 1, 2) of room + nursing.
  await ctx.dataSource.query('UPDATE admissions SET admitted_at = DATE_SUB(admitted_at, INTERVAL 2 DAY) WHERE id = ?', [admission.id]);
  const base = `/api/inpatient-billing/admissions/${admission.id}`;
  await ctx.ok('POST', `${base}/room-charges`);
  await ctx.ok('POST', `${base}/charges`, { category: 'service', billHead: 'theatre', description: 'OT charges', unitPrice: 15000 }, 201);
  await ctx.ok('POST', `${base}/charges`, { category: 'service', billHead: 'laboratory', description: 'LFT', unitPrice: 800 }, 201);
  const before = await ctx.ok('GET', `${base}/bill`);
  assert.equal(before.totals.gross, 3 * 2500 + 15000 + 800, 'Without package: 3 days room+nursing, OT, lab');
  assert.equal(before.treatmentPackage, null);

  const withPkg = await ctx.ok('POST', `${base}/package`, { packageId: pkg.id });
  assert.equal(withPkg.treatmentPackage.name, pkg.name);
  assert.equal(withPkg.treatmentPackage.coveredLines, 5, 'Room+nursing on days 0-1, and OT');
  assert.equal(withPkg.treatmentPackage.coveredAmount, 2 * 2500 + 15000);
  assert.equal(withPkg.totals.gross, 55000 + 2500 + 800, 'Package + day-3 room/nursing + lab');
  const covered = withPkg.lines.filter((l: { status: string }) => l.status === 'in_package');
  assert.equal(covered.length, 5);
  assert.ok(withPkg.lines.some((l: { billHead: string; status: string; amount: number }) => l.billHead === 'package' && l.status === 'active' && l.amount === 55000));
  assert.equal((await ctx.request('POST', `${base}/package`, { packageId: pkg.id })).status, 409, 'One package per bill');

  // A covered charge added later is covered automatically; an uncovered one is charged.
  await ctx.ok('POST', `${base}/charges`, { category: 'service', billHead: 'consumables', description: 'Sutures', unitPrice: 1200 }, 201);
  await ctx.ok('POST', `${base}/charges`, { category: 'service', billHead: 'radiology', description: 'USG abdomen', unitPrice: 1500 }, 201);
  const later = await ctx.ok('GET', `${base}/bill`);
  assert.equal(later.totals.gross, 55000 + 2500 + 800 + 1500);
  assert.equal(later.treatmentPackage.coveredLines, 6);

  // Re-posting room charges keeps the cover (no double charge).
  await ctx.ok('POST', `${base}/room-charges`);
  assert.equal((await ctx.ok('GET', `${base}/bill`)).totals.gross, 55000 + 2500 + 800 + 1500);

  // The package line and covered lines cannot be removed or edited one by one (that would leave charges unbilled).
  const current = await ctx.ok('GET', `${base}/bill`);
  const pkgLine = current.lines.find((l: { billHead: string; status: string }) => l.billHead === 'package' && l.status === 'active');
  const coveredLine = current.lines.find((l: { status: string }) => l.status === 'in_package');
  assert.equal((await ctx.request('POST', `${base}/charges/${pkgLine.id}/cancel`, { reason: 'try to drop the package line' })).status, 409);
  assert.equal((await ctx.request('PATCH', `${base}/charges/${pkgLine.id}`, { unitPrice: 1 })).status, 409);
  assert.equal((await ctx.request('POST', `${base}/charges/${coveredLine.id}/cancel`, { reason: 'try to drop a covered line' })).status, 409);
  assert.equal((await ctx.ok('GET', `${base}/bill`)).totals.gross, 55000 + 2500 + 800 + 1500, 'Nothing changed');

  // Removing the package puts every charge back and cancels the package line.
  assert.equal((await ctx.request('POST', `${base}/package/remove`, { reason: 'x' })).status, 422);
  const removed = await ctx.ok('POST', `${base}/package/remove`, { reason: 'Patient opted for itemised billing' });
  assert.equal(removed.treatmentPackage, null);
  assert.equal(removed.totals.gross, 3 * 2500 + 15000 + 800 + 1200 + 1500);
  assert.equal(removed.lines.filter((l: { status: string }) => l.status === 'in_package').length, 0);

  // Inactive packages cannot be applied; permissions.
  await ctx.ok('PATCH', `/api/inpatient-billing/packages/${pkg.id}`, { isActive: false });
  assert.equal((await ctx.request('POST', `${base}/package`, { packageId: pkg.id })).status, 404);
  assert.ok(!(await ctx.ok('GET', '/api/inpatient-billing/packages')).some((p: { id: number }) => p.id === pkg.id));
  assert.ok((await ctx.ok('GET', '/api/inpatient-billing/packages?all=1')).some((p: { id: number }) => p.id === pkg.id));
  ctx.asLimitedUser();
  assert.equal((await ctx.request('POST', `${base}/package`, { packageId: pkg.id })).status, 403);
  ctx.asAdmin();
}

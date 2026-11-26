import assert from 'node:assert/strict';
import type { CheckContext } from './context.js';

const BASE = '/api/medical-certificates';

export default async function check(ctx: CheckContext) {
  ctx.asAdmin();
  const suffix = Date.now().toString(36).toUpperCase();

  // Seeded default templates exist.
  const templates = await ctx.ok('GET', `${BASE}/templates`);
  for (const code of ['SICK_LEAVE', 'FITNESS', 'MEDICAL_REPORT']) assert.ok(templates.some((t: { code: string }) => t.code === code), `seed template ${code} missing`);
  assert.ok((await ctx.ok('GET', `${BASE}/placeholders`)).some((p: { key: string }) => p.key === 'patient.mrd'));

  // Template management: create, unknown placeholder (422), duplicate code (409).
  const code = `MEDCERT-IT-${suffix}`;
  const template = await ctx.ok('POST', `${BASE}/templates`, {
    code, name: 'Integration sick leave', certificateType: 'sick_leave',
    body: 'Certify {{patient.name}} ({{patient.mrd}}) unwell with {{diagnosis}} for {{days}} days from {{fromDate}} to {{toDate}}. {{remarks}} Signed {{doctor.name}} No {{certificateNumber}}',
  }, 201);
  assert.equal(template.isActive, true);
  assert.equal((await ctx.request('POST', `${BASE}/templates`, { code: `${code}-BAD`, name: 'Bad', certificateType: 'other', body: 'Hello {{patient.secret}}' })).status, 422);
  assert.equal((await ctx.request('POST', `${BASE}/templates`, { code: `${code}-PROTO`, name: 'Bad inherited key', certificateType: 'other', body: '{{constructor}}' })).status, 422);
  assert.equal((await ctx.request('POST', `${BASE}/templates`, { code, name: 'Duplicate', certificateType: 'other', body: 'Hello {{patient.name}}' })).status, 409);

  // Preview renders server-side with escaping.
  const preview = await ctx.ok('POST', `${BASE}/preview`, { templateId: template.id, patientId: 1, doctorId: 1, fromDate: '2026-03-01', toDate: '2026-03-03', diagnosis: 'Viral fever', remarks: '<script>x</script>' });
  assert.equal(preview.days, 3);
  assert.ok(preview.renderedHtml.includes('&lt;script&gt;') && !preview.renderedHtml.includes('<script>'));

  // Validation failures: to < from, and missing dates for a sick-leave template.
  assert.equal((await ctx.request('POST', BASE, { templateId: template.id, patientId: 1, doctorId: 1, fromDate: '2026-03-05', toDate: '2026-03-01' })).status, 422);
  assert.equal((await ctx.request('POST', BASE, { templateId: template.id, patientId: 1, doctorId: 1 })).status, 422);

  // Issue.
  const cert = await ctx.ok('POST', BASE, { templateId: template.id, patientId: 1, doctorId: 1, fromDate: '2026-03-01', toDate: '2026-03-03', diagnosis: 'Viral fever', remarks: 'Rest <advised>' }, 201);
  assert.equal(cert.status, 'issued');
  assert.equal(cert.days, 3);
  assert.equal(cert.printCount, 0);
  assert.match(cert.certificateNumber, /^MCERT\/\d{2}\/\d{4,}$/);
  assert.ok(cert.renderedHtml.includes(cert.certificateNumber));
  assert.ok(cert.renderedHtml.includes('Rest &lt;advised&gt;'));

  // Template edits do not change already-issued text.
  await ctx.ok('PATCH', `${BASE}/templates/${template.id}`, { body: 'Changed {{patient.name}}' });
  assert.equal((await ctx.ok('GET', `${BASE}/${cert.id}`)).renderedHtml, cert.renderedHtml);

  // Print / reprint increments the count.
  const copies = await Promise.all([ctx.ok('POST', `${BASE}/${cert.id}/print`), ctx.ok('POST', `${BASE}/${cert.id}/print`)]);
  assert.deepEqual(copies.map(c => c.printCount).sort(), [1, 2]);
  assert.equal((await ctx.ok('GET', `${BASE}/${cert.id}`)).printCount, 2);
  const audits = await ctx.dataSource.query("SELECT COUNT(*) AS n FROM patient_audit_logs WHERE patient_id = 1 AND action IN ('medical_certificate_printed','medical_certificate_reprinted') AND after_data LIKE ?", [`%"certificateId":${cert.id},%`]);
  assert.equal(Number(audits[0].n), 2);

  // Lists and search.
  assert.ok((await ctx.ok('GET', `${BASE}?patientId=1`)).some((c: { id: number }) => c.id === cert.id));
  assert.ok((await ctx.ok('GET', `${BASE}?search=${encodeURIComponent(cert.certificateNumber)}`)).some((c: { id: number }) => c.id === cert.id));

  // Inactive template cannot be used (409).
  await ctx.ok('PATCH', `${BASE}/templates/${template.id}`, { isActive: false });
  assert.equal((await ctx.request('POST', BASE, { templateId: template.id, patientId: 1, doctorId: 1, fromDate: '2026-03-01', toDate: '2026-03-02' })).status, 409);

  // Revoke; revoked cannot be revoked again or reprinted.
  assert.equal((await ctx.request('POST', `${BASE}/${cert.id}/revoke`, { reason: '' })).status, 422);
  const revoked = await ctx.ok('POST', `${BASE}/${cert.id}/revoke`, { reason: 'Issued in error' });
  assert.equal(revoked.status, 'revoked');
  assert.equal(revoked.revokeReason, 'Issued in error');
  assert.equal((await ctx.request('POST', `${BASE}/${cert.id}/revoke`, { reason: 'Again please' })).status, 409);
  assert.equal((await ctx.request('POST', `${BASE}/${cert.id}/print`)).status, 409);
  assert.ok((await ctx.ok('GET', `${BASE}?status=revoked&patientId=1`)).some((c: { id: number }) => c.id === cert.id));

  // Permissions.
  ctx.asLimitedUser();
  assert.equal((await ctx.request('GET', BASE)).status, 403);
  assert.equal((await ctx.request('POST', BASE, { templateId: template.id, patientId: 1, doctorId: 1, fromDate: '2026-03-01', toDate: '2026-03-02' })).status, 403);
  assert.equal((await ctx.request('POST', `${BASE}/templates`, { code: `${code}-X`, name: 'X', certificateType: 'other', body: 'x' })).status, 403);
  ctx.asAdmin();
}

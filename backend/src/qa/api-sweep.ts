/**
 * API sweep: enumerates every Express route and probes it.
 *  1. No session                -> must be 401 (except public auth/health routes)
 *  2. Super admin, real ids     -> GET must not fail with 5xx
 *  3. Super admin, missing id   -> must be 404/4xx, never 5xx
 *  4. Super admin, empty body   -> writes must answer 4xx validation, never 5xx
 *  5. Staff user, no roles      -> must be 403 unless the route is intentionally open to every signed-in user
 *
 * Usage (against a disposable QA database only, writes may execute):
 *   DB_NAME=<qa db> tsx src/qa/api-sweep.ts <out.json>
 */
import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import bcrypt from 'bcryptjs';

process.env.NODE_ENV = 'test';
const outFile = process.argv[2] || 'api-sweep.json';
const { AppDataSource } = await import('../config/data-source.js');
const { createApp } = await import('../app.js');
await AppDataSource.initialize();

const app = createApp();
type Layer = { route?: { path: string; methods: Record<string, boolean> }; name: string; regexp: RegExp; handle: { stack?: Layer[] } };
const mountPath = (re: RegExp) => re.source.replace('^', '').replace('\\/?(?=\\/|$)', '').replace(/\\\//g, '/').replace(/\/\?\$$/, '').replace(/\$$/, '');
const routes: { method: string; path: string }[] = [];
const walk = (stack: Layer[], prefix: string) => {
  for (const layer of stack) {
    if (layer.route) for (const m of Object.keys(layer.route.methods)) routes.push({ method: m.toUpperCase(), path: prefix + layer.route.path });
    else if (layer.name === 'router' && layer.handle.stack) walk(layer.handle.stack, prefix + mountPath(layer.regexp));
  }
};
walk((app as unknown as { _router: { stack: Layer[] } })._router.stack, '');
const unique = [...new Map(routes.map((r) => [`${r.method} ${r.path}`, r])).values()];

const server = app.listen(0, '127.0.0.1');
await new Promise<void>((r) => server.once('listening', r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const call = async (method: string, path: string, token?: string, body?: unknown) => {
  const res = await fetch(base + path, { method, headers: { 'x-forwarded-for': `10.${randomBytes(3).join('.')}`, ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let message = ''; try { message = JSON.parse(text).message ?? ''; } catch { message = text.slice(0, 120); }
  return { status: res.status, message };
};

const username = `qa_noperm_${randomBytes(3).toString('hex')}`;
await AppDataSource.query('INSERT INTO users (employee_id,username,full_name,password_hash,is_active,is_super_admin,session_version) VALUES (?,?,?,?,1,0,1)', [username, username, 'QA No Permission', await bcrypt.hash('QaNoPerm!Pass123', 10)]);
const login = async (u: string, p: string) => { const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.9.${randomBytes(2).join('.')}` }, body: JSON.stringify({ username: u, password: p }) }); return ((await r.json()) as { data: { token: string } }).data.token; };
const adminToken = await login(process.env.QA_USER || 'superadmin', process.env.QA_PASS || 'QaSuper!Pass123');
const nopermToken = await login(username, 'QaNoPerm!Pass123');

const PUBLIC = /^\/health|^\/api\/auth\/(login|logout|refresh)|^\/api\/fhir\/metadata|^\/api\/public\//;
const DANGEROUS = /change-password|logout|\/auth\/sessions|revoke-all/;
interface Finding { method: string; path: string; probe: string; status: number; severity: 'bug' | 'warning'; detail: string }
const findings: Finding[] = [];
const fill = (path: string, id: string) => path.replace(/:[a-zA-Z]+\??/g, id);
let probes = 0;

for (const { method, path } of unique) {
  const real = fill(path, '1');
  const missing = fill(path, '999999');
  const add = (probe: string, status: number, severity: Finding['severity'], detail: string) => findings.push({ method, path, probe, status, severity, detail });
  if (DANGEROUS.test(path)) continue;

  const anon = await call(method, real, undefined, method === 'GET' ? undefined : {}); probes++;
  if (!PUBLIC.test(path) && anon.status !== 401) add('no session', anon.status, anon.status >= 500 ? 'bug' : 'bug', `Expected 401 without a session, got ${anon.status}`);

  if (method === 'GET') {
    const r = await call('GET', real, adminToken); probes++;
    if (r.status >= 500) add('admin GET id=1', r.status, 'bug', r.message);
    if (path.includes(':')) { const m = await call('GET', missing, adminToken); probes++; if (m.status >= 500) add('admin GET missing id', m.status, 'bug', m.message); else if (m.status === 200 && /\/:id$/.test(path)) add('admin GET missing id', 200, 'warning', 'Returned 200 for a record that should not exist'); }
  } else {
    const target = path.includes(':') ? missing : real;
    const r = await call(method, target, adminToken, {}); probes++;
    if (r.status >= 500) add('admin empty body', r.status, 'bug', r.message);
    const junk = await call(method, target, adminToken, { amount: 'abc', id: -1, date: 'not-a-date', patientId: 'x' }); probes++;
    if (junk.status >= 500) add('admin junk body', junk.status, 'bug', junk.message);
  }

  if (!PUBLIC.test(path)) {
    const np = await call(method, method === 'GET' ? real : (path.includes(':') ? missing : real), nopermToken, method === 'GET' ? undefined : {}); probes++;
    if (np.status >= 500) add('no-permission user', np.status, 'bug', np.message);
    else if (np.status !== 403 && np.status !== 401) add('no-permission user', np.status, 'warning', `Reachable without any role (status ${np.status}). Fine only if every signed-in user should use it.`);
  }
}

writeFileSync(outFile, JSON.stringify({ routes: unique.length, probes, findings }, null, 2));
console.log(`Routes: ${unique.length}  probes: ${probes}  bugs: ${findings.filter((f) => f.severity === 'bug').length}  warnings: ${findings.filter((f) => f.severity === 'warning').length}`);
await AppDataSource.query('DELETE FROM users WHERE username = ?', [username]).catch(() => undefined);
server.close();
await AppDataSource.destroy();

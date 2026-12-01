/**
 * Captures the user-manual screenshots from a Medora demo (synthetic data only). Copy into backend/src/qa/ to run
 * (it uses cdp.ts):  MANUAL_ADMIN=https://... MANUAL_DOCTOR=https://doctor.../doctor ADMIN_USER=.. ADMIN_PASS=..
 *   DOCTOR_USER=.. DOCTOR_PASS=.. npx tsx src/qa/screenshots.ts <outDir>
 * It only opens screens and types into forms without saving, so the demo's data is not changed.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Browser, login } from './cdp.js';

const out = process.argv[2]; mkdirSync(out, { recursive: true });
const ADMIN = process.env.MANUAL_ADMIN ?? 'http://localhost:5164';
const DOCTOR = (process.env.MANUAL_DOCTOR ?? 'http://127.0.0.1:5165/doctor').replace(/\/doctor$/, '');
const W = 1366, H = 820;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Act = (b: Browser) => Promise<void>;

const setVal = (sel: string, text: string, nth = 0) => `(() => { const el = document.querySelectorAll(${JSON.stringify(sel)})[${nth}]; if (!el) return false; const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(text)}); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`;
const clickText = (text: string, scope = 'body') => `(() => { const el = [...document.querySelectorAll(${JSON.stringify(scope)} + ' button, ' + ${JSON.stringify(scope)} + ' a')].find((x) => x.innerText.trim() === ${JSON.stringify(text)}); el?.click(); return Boolean(el); })()`;
const clickStarts = (text: string, scope = 'body') => `(() => { const el = [...document.querySelectorAll(${JSON.stringify(scope)} + ' button, ' + ${JSON.stringify(scope)} + ' a')].find((x) => x.innerText.trim().startsWith(${JSON.stringify(text)})); el?.click(); return Boolean(el); })()`;
const enter = (sel: string) => `document.querySelector(${JSON.stringify(sel)})?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`;
const scrollTo = (sel: string, block = 'start') => `document.querySelector(${JSON.stringify(sel)})?.scrollIntoView({ block: ${JSON.stringify(block)} })`;
const api = (path: string) => `fetch('/api${path}', { credentials: 'include' }).then((r) => r.json()).then((j) => j.data)`;

async function session(base: string, user: string | null, pass: string, shots: (b: Browser) => Array<[string, string, Act?]>) {
  const b = new Browser();
  try {
    await b.start(W, H);
    await b.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1.5, mobile: false });
    if (user && base === DOCTOR) {
      // The doctor portal keeps its own session: sign in the way the doctor portal does (portal header).
      await b.goto(`${base}/login`); await b.settle(2000);
      const body = JSON.stringify({ username: user, password: pass });
      const status = await b.eval<number>(`fetch('/api/auth/login',{method:'POST',credentials:'include',headers:{'content-type':'application/json','x-medora-portal':'doctor'},body:${JSON.stringify(body)}}).then(r=>r.status)`);
      if (status !== 200) throw new Error(`Doctor login failed with ${status}`);
    } else if (user) await login(b, base, user, pass);
    if (user) { await b.goto(`${base}/${base === DOCTOR ? 'doctor' : ''}`); await b.settle(3000); }
    const only = (process.env.SHOTS || '').split(',').filter(Boolean);
    for (const [name, path, act] of shots(b)) {
      if (only.length && !only.some((o) => name.startsWith(o))) continue;
      try {
        await b.send('Emulation.setEmulatedMedia', { media: '' });
        await b.goto(base + path); await b.settle(4000); await wait(500);
        if (act) { await act(b); await b.settle(3000); }
        await wait(500);
        const r = await b.send('Page.captureScreenshot', { format: 'jpeg', quality: 82 });
        writeFileSync(join(out, `${name}.jpg`), Buffer.from(r.data, 'base64'));
        console.log('ok', name);
      } catch (e) { console.log('FAILED', name, (e as Error).message); }
    }
  } finally { await b.close(); }
}

const ADMIN_USER = process.env.ADMIN_USER ?? 'superadmin', ADMIN_PASS = process.env.ADMIN_PASS ?? '';
const DOCTOR_USER = process.env.DOCTOR_USER ?? 'dr.anil', DOCTOR_PASS = process.env.DOCTOR_PASS ?? '';

// Signed out
await session(ADMIN, null, '', () => [['01-login', '/login']]);

// Look up demo records once (patients, admissions, visits) through the API.
const probe = new Browser();
await probe.start(W, H); await login(probe, ADMIN, ADMIN_USER, ADMIN_PASS); await probe.goto(`${ADMIN}/`); await probe.settle(2000);
const patients: any[] = (await probe.eval(api('/patients?limit=50'))) ?? [];
const list = Array.isArray(patients) ? patients : (patients as any).items ?? (patients as any).rows ?? [];
const pid = (first: string) => list.find((p: any) => (p.firstName ?? p.fullName ?? '').startsWith(first))?.id;
const admissions: any[] = (await probe.eval(api('/inpatient/admissions'))) ?? [];
const mary = admissions.find((a: any) => /Mary/.test(a.patientName ?? a.patient?.firstName ?? ''));
const tpaCases: any[] = (await probe.eval(api('/tpa/cases'))) ?? [];
const maryCase = tpaCases.find((c: any) => /Mary/.test(c.patientName));
const queue: any[] = (await probe.eval(api(`/visits/checkins?date=${new Date().toISOString().slice(0, 10)}`)).catch(() => [])) ?? [];
await probe.close();
console.log('lookup', { patients: list.length, joseph: pid('Joseph'), mary: mary?.id, maryCase: maryCase?.id, queue: Array.isArray(queue) ? queue.length : 'n/a' });

await session(ADMIN, ADMIN_USER, ADMIN_PASS, (b) => [
  ['02-dashboard', '/'],
  ['03-patients', '/patients'],
  ['04-register-patient', '/patients/new'],
  ['05-patient-chart', `/patients/${pid('Lakshmi')}`],
  ['06-appointments', '/appointments'],
  ['07-checkin-form', '/checkin/new', async () => {
    await b.eval(setVal('.checkin-vitals textarea', 'Fever with cough for 3 days'));
    for (const [i, v] of ['124', '80', '96', '100.4', '97', '', '64'].entries()) if (v) await b.eval(setVal('.vitals-fields__grid input', v, i));
  }],
  ['08-checkin-list', '/checkin'],
  ['10-queue-console', '/queue-tokens'],
  ['09-doctor-queue-admin', '/op-queue?doctorId=1'],
  ['21-blood-bank', '/blood-bank'],
  ['22-ambulance', '/ambulance'],
  ['24-suppliers', '/suppliers'],
  ['27-supplier-payments', '/supplier-payments'],
  ['28-doctor-payments', '/doctor-payments'],
  ['30-memberships', '/memberships'],
  ['35-expenses', '/expenses'],
  ['39-referral-partners', '/referral-partners'],
  ['40-optician', '/optician'],
  ['41-ward-requests', '/ward-requests'],
  ['11-inpatient', '/inpatient'],
  ['12-inpatient-billing', `/inpatient-billing?admissionId=${mary?.id ?? ''}`],
  ['12b-package-bill', `/inpatient-billing?admissionId=${mary?.id ?? ''}`, async () => { await b.eval(scrollTo('.ipb2__package')); }],
  ['14-billing', '/billing'],
  ['15-pharmacy', '/pharmacy'],
  ['16-laboratory', '/laboratory'],
  ['17-radiology', '/radiology'],
  ['18-vaccination', '/vaccination'],
  ['19-emergency', '/emergency'],
  ['20-surgery', '/surgery'],
  ['23-stores', '/stores'],
  ['25-cash-management', '/cash-management'],
  ['26-credit-companies', '/credit-companies'],
  ['29-channelling', '/channelling'],
  ['31-medical-certificates', '/medical-certificates'],
  ['32-hr', '/hr'],
  ['33-payroll', '/payroll'],
  ['34-reports', '/reports'],
  ['36-hospital-profile', '/hospital-profile'],
  ['37-users', '/users'],
  ['38-roles', '/roles'],
  ['42-audit', '/audit-logs'],
  ['43-nursing', '/nursing'],
  ['44-account-security', '/account/security', async () => { await b.eval(scrollTo('#two-step-heading', 'center')); }],
  // New in edition 2
  ['60-rx-safety', `/patients/${pid('Joseph')}?tab=Rx`, async () => {
    await b.eval(clickStarts('+ Create prescription')); await b.settle(2000);
    await b.eval(setVal('input[placeholder="What is the diagnosis?"]', 'Acute bronchitis'));
    for (const q of ['warfarin', 'ibuprofen 400', 'paracetamol 650']) {
      await b.eval(setVal('.rx-pad__search input', q)); await wait(600);
      await b.eval(`document.querySelector('.rx-pad__results button')?.click()`); await wait(400);
    }
    await b.eval(`(() => { const lines = document.querySelectorAll('.rx-line'); const last = lines[lines.length - 1]; if (!last) return; [...last.querySelectorAll('.rx-chip')].find((x) => x.textContent.trim() === '2')?.click(); })()`); await wait(300);
    await b.eval(`(() => { const lines = document.querySelectorAll('.rx-line'); const last = lines[lines.length - 1]; if (!last) return; [...last.querySelectorAll('.rx-chip')].find((x) => x.textContent.trim() === '1-1-1-1')?.click(); })()`);
    await wait(2000); await b.eval(scrollTo('.rx-safety', 'center'));
  }],
  ['61-ward-scan', '/inpatient', async () => {
    await b.eval(`(() => { const row = [...document.querySelectorAll('tr')].find((r) => r.textContent.includes(${JSON.stringify(mary?.admissionNumber ?? 'Mary')})); [...(row?.querySelectorAll('button') ?? [])].find((x) => x.textContent.trim() === 'Medications')?.click(); })()`);
    await b.settle(2000);
    await b.eval(setVal('#mar-patient-scan', mary?.admissionNumber ?? '')); await b.eval(enter('#mar-patient-scan')); await wait(500);
    await b.eval(setVal('#mar-medicine-scan', '8901234500011')); await b.eval(enter('#mar-medicine-scan')); await wait(1500);
  }],
  ['62-wristband', '/inpatient', async () => {
    await b.eval(`window.print = () => {}`);
    await b.eval(`(() => { const row = [...document.querySelectorAll('tr')].find((r) => r.textContent.includes(${JSON.stringify(mary?.admissionNumber ?? 'Mary')})); [...(row?.querySelectorAll('button') ?? [])].find((x) => x.textContent.trim() === 'Wristband')?.click(); })()`);
    await b.settle(2500);
    await b.eval(`(() => { const w = document.querySelector('.wristband'); if (!w) return; document.body.innerHTML = ''; document.body.style.background = '#fff'; document.body.style.padding = '60px 40px'; document.body.appendChild(w); })()`);
  }],
  ['63-tpa-dashboard', '/tpa'],
  ['64-tpa-case', '/tpa', async () => { await b.eval(`[...document.querySelectorAll('.tpa-row')].find((r) => r.textContent.includes('Mary'))?.click()`); await b.settle(2000); }],
  ['65-tpa-ageing', '/tpa', async () => { await b.eval(clickText('Receivables ageing')); }],
  ['66-price-list-packages', '/medicines?tab=packages'],
  ['67-price-list-medicines', '/medicines'],
  ['68-report-builder', '/reports', async () => {
    await b.eval(clickText('Report builder', '.reports-tabs')); await b.settle(2500);
    await b.eval(setVal('.rb__setup select', 'payments')); await wait(400);
    await b.eval(clickStarts('Summary', '.rb')); await wait(300);
    await b.eval(setVal('.rb__setup .rb__row:nth-of-type(2) label select', 'method')); await wait(300);
    await b.eval(clickStarts('+ add total', '.rb')); await wait(300);
    await b.eval(clickStarts('Run report', '.rb')); await b.settle(2500);
  }],
  ['69-users-two-step', '/users'],
]);

// Doctor portal
await session(DOCTOR, DOCTOR_USER, DOCTOR_PASS, (b) => [
  ['50-doctor-queue', '/doctor'],
  ['51-consult-open', '/doctor', async () => { await b.eval(clickText('Continue')); await b.settle(2500); }],
  ['52-consult-pad', '/doctor', async () => {
    await b.eval(clickText('Continue')); await b.settle(2500);
    await b.eval(setVal('textarea[placeholder^="Diagnosis"], input[placeholder^="Diagnosis"]', 'Acute febrile illness, likely viral'));
    for (let i = 0; i < 6; i += 1) { await b.eval(setVal('textarea[placeholder^="Diagnosis"]', 'Acute febrile illness, likely viral')); const moved = await b.eval(`(() => { const n = [...document.querySelectorAll('button')].find((x) => /^(Next|Skip)/.test(x.innerText.trim())); if (!n || document.querySelector('.rx-pad')) return false; n.click(); return true; })()`); if (!moved) break; await wait(500); }
    for (const q of ['azithromycin 500', 'paracetamol 650', 'cetirizine 10']) { await b.eval(setVal('.rx-pad__search input', q)); await wait(600); await b.eval(`document.querySelector('.rx-pad__results button')?.click()`); await wait(400); }
    await wait(1500);
  }],
  ['55-doctor-queue-after', '/doctor', async () => { await b.eval(clickText('All')); }],
]);

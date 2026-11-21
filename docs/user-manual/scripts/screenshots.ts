/** Captures screenshots of the demo hospital for the user manual. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Browser, login } from './cdp.js';

const out = process.argv[2]; mkdirSync(out, { recursive: true });
const ADMIN = 'http://localhost:5274', DOCTOR = 'http://localhost:5275';
const W = 1366, H = 820;

async function session(base: string, user: string | null, pass: string, shots: Array<[string, string, ((b: Browser) => Promise<void>)?]>) {
  const b = new Browser();
  try {
    await b.start(W, H);
    await b.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1.5, mobile: false });
    if (user) await login(b, base, user, pass);
    const only = (process.env.SHOTS || '').split(',').filter(Boolean);
    for (const [name, path, act] of shots) {
      if (only.length && !only.some((o) => name.startsWith(o))) continue;
      await b.goto(base + path); await b.settle(4000); await new Promise((r) => setTimeout(r, Number(process.env.SHOT_WAIT || 0)));
      if (act) { await act(b); await b.settle(3000); }
      await new Promise((r) => setTimeout(r, 400));
      const r = await b.send('Page.captureScreenshot', { format: 'jpeg', quality: 82 });
      writeFileSync(join(out, `${name}.jpg`), Buffer.from(r.data, 'base64'));
      console.log(name);
    }
  } finally { await b.close(); }
}

const setVal = (sel: string, text: string, nth = 0) => `(() => { const el = document.querySelectorAll(${JSON.stringify(sel)})[${nth}]; if (!el) return false; const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(text)}); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true; })()`;
const clickText = (text: string, scope = 'body') => `(() => { const el = [...document.querySelectorAll(${JSON.stringify(scope)} + ' button, ' + ${JSON.stringify(scope)} + ' a')].find((x) => x.innerText.trim() === ${JSON.stringify(text)}); if (!el) return false; el.click(); return true; })()`;

// Login page (signed out)
await session(ADMIN, null, '', [['01-login', '/login']]);

// Administrator: every department screen
await session(ADMIN, 'superadmin', 'DemoAdmin!2026', [
  ['02-dashboard', '/'],
  ['03-patients', '/patients'],
  ['04-register-patient', '/patients/new'],
  ['05-patient-chart', '/patients/1'],
  ['06-appointments', '/appointments'],
  ['07-checkin-form', '/checkin/new', async (b) => {
    await b.eval(setVal('.checkin-vitals textarea', 'Fever with cough for 3 days'));
    for (const [i, v] of ['124', '80', '96', '100.4', '97', '', '64'].entries()) if (v) await b.eval(setVal('.vitals-fields__grid input', v, i));
  }],
  ['08-checkin-list', '/checkin'],
  ['09-doctor-queue-admin', '/op-queue?doctorId=1'],
  ['10-queue-console', '/queue-tokens'],
  ['11-inpatient', '/inpatient'],
  ['12-inpatient-billing', '/inpatient-billing', async (b) => { await b.eval(setVal('.ipb-card select', '1')); }],
  ['13-ip-bill-print', '/inpatient-billing', async (b) => { await b.eval(setVal('.ipb-card select', '1')); await b.settle(2500); await b.send('Emulation.setEmulatedMedia', { media: 'print' }); }],
  ['14-billing', '/billing'],
  ['15-pharmacy', '/pharmacy'],
  ['16-laboratory', '/laboratory'],
  ['17-radiology', '/radiology'],
  ['18-vaccination', '/vaccination'],
  ['19-emergency', '/emergency'],
  ['20-surgery', '/surgery'],
  ['21-blood-bank', '/blood-bank'],
  ['22-ambulance', '/ambulance'],
  ['23-stores', '/stores'],
  ['24-suppliers', '/suppliers'],
  ['25-cash-management', '/cash-management'],
  ['26-credit-companies', '/credit-companies'],
  ['27-supplier-payments', '/supplier-payments'],
  ['28-doctor-payments', '/doctor-payments'],
  ['29-channelling', '/channelling'],
  ['30-memberships', '/memberships'],
  ['31-medical-certificates', '/medical-certificates'],
  ['32-hr', '/hr'],
  ['33-payroll', '/payroll'],
  ['34-reports', '/reports'],
  ['35-expenses', '/expenses'],
  ['36-hospital-profile', '/hospital-profile'],
  ['37-users', '/users'],
  ['38-roles', '/roles'],
  ['39-referral-partners', '/referral-partners'],
  ['40-optician', '/optician'],
  ['41-ward-requests', '/ward-requests'],
  ['42-audit', '/audit-logs'],
  ['43-nursing', '/nursing'],
  ['44-account-security', '/account/security'],
]);

// Doctor: queue, consultation, prescription pad, saved prescription and its print
await session(DOCTOR, 'dr.anil', 'Demo!Pass2026', [
  ['50-doctor-queue', '/doctor'],
  ['51-consult-open', '/doctor/consult/5'],
  ['52-consult-pad', '/doctor/consult/5', async (b) => {
    await b.eval(setVal('input[placeholder^="Diagnosis"]', 'Acid peptic disease'));
    await b.eval(setVal('textarea[placeholder^="e.g. Throat"]', 'Mild epigastric tenderness. No guarding.'));
    for (const q of ['pantoprazole 40 tab', 'domperidone 10', 'sucralfate', 'antacid alum']) { await b.eval(setVal('.rx-pad__search input', q)); await b.settle(500); await b.eval(`document.querySelector('.rx-pad__results button')?.click()`); await b.settle(400); }
    await b.eval(`(() => { const l = document.querySelectorAll('.rx-line'); const pick = (line, t) => [...line.querySelectorAll('button')].find((x) => x.innerText.trim() === t)?.click(); pick(l[0], '1-0-0'); pick(l[0], 'Before food'); pick(l[0], '15'); pick(l[1], '1-1-1'); pick(l[1], 'Before food'); pick(l[3], 'SOS'); return l.length; })()`);
    await b.settle(300);
    for (const t of ['USG abdomen', 'Avoid oily and spicy food', '2 weeks']) await b.eval(clickText(t));
    await b.settle(300);
    await b.eval(`document.querySelector('.rx-pad').scrollIntoView({ block: 'start' })`);
  }],
  ['53-consult-saved', '/doctor/consult/5', async (b) => {
    await b.eval(setVal('input[placeholder^="Diagnosis"]', 'Acid peptic disease'));
    for (const q of ['pantoprazole 40 tab', 'domperidone 10', 'sucralfate', 'antacid alum']) { await b.eval(setVal('.rx-pad__search input', q)); await b.settle(500); await b.eval(`document.querySelector('.rx-pad__results button')?.click()`); await b.settle(400); }
    await b.eval(`(() => { const l = document.querySelectorAll('.rx-line'); const pick = (line, t) => [...line.querySelectorAll('button')].find((x) => x.innerText.trim() === t)?.click(); pick(l[0], '1-0-0'); pick(l[0], 'Before food'); pick(l[0], '15'); pick(l[1], '1-1-1'); pick(l[1], 'Before food'); pick(l[3], 'SOS'); return l.length; })()`);
    for (const t of ['USG abdomen', 'Avoid oily and spicy food', '2 weeks']) await b.eval(clickText(t));
    await b.settle(300);
    await b.eval(clickText('Save only'));
  }],
  ['54-rx-print', '/doctor/consult/5', async (b) => { await b.eval(clickText('Print')); await b.settle(1500); await b.send('Emulation.setEmulatedMedia', { media: 'print' }); }],
  ['55-doctor-queue-after', '/doctor', async (b) => { await b.send('Emulation.setEmulatedMedia', { media: '' }); await b.eval(clickText('All')); }],
]);

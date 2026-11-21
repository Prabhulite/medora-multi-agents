/**
 * Drives the doctor portal like a doctor: opens a waiting visit, writes a three-medicine prescription with the
 * pad's search and chips, saves and prints it, then screenshots each step.
 * Usage: tsx src/qa/doctor-flow.ts <outDir> <visitId>   Env: QA_DOCTOR_BASE (default http://localhost:5275), QA_USER, QA_PASS
 * Disposable QA database only: it really saves a prescription.
 */
import { Browser, login } from './cdp.js';
const base = process.env.QA_DOCTOR_BASE || 'http://localhost:5275';
const [out, visitId] = process.argv.slice(2);
if (!out || !visitId) throw new Error('Usage: doctor-flow.ts <outDir> <visitId>');
const b = new Browser();
try {
  await b.start(1280, 1100);
  await login(b, base, process.env.QA_USER || 'integration_doctor', process.env.QA_PASS || 'QaDoctor!Pass123');
  await b.goto(`${base}/doctor/consult/${visitId}`);
  await b.settle(3000);
  const type = async (selector: string, text: string) => b.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); const setter = Object.getOwnPropertyDescriptor(el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set; setter.call(el, ${JSON.stringify(text)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  const clickText = async (text: string, scope = 'body') => b.eval(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(scope)} + ' button')].find((x) => x.innerText.trim() === ${JSON.stringify(text)}); if (!el) return false; el.click(); return true; })()`);
  await type('input[placeholder^="Diagnosis"]', 'Acute febrile illness - ? viral fever');
  await type('textarea[placeholder^="e.g. Throat"]', 'Throat congested. Chest clear.');
  for (const q of ['para 650', 'pantop 40 tab', 'cetirizine 10']) {
    await type('.rx-pad__search input', q); await b.settle(400);
    await b.eval(`document.querySelector('.rx-pad__results button')?.click()`); await b.settle(300);
  }
  // Second medicine: 1-0-0 before food; third: 0-0-1 for 3 days
  await b.eval(`(() => { const lines = document.querySelectorAll('.rx-line'); const pick = (line, text) => [...line.querySelectorAll('button')].find((x) => x.innerText.trim() === text)?.click(); pick(lines[0], '1-1-1'); pick(lines[1], '1-0-0'); pick(lines[1], 'Before food'); pick(lines[2], '0-0-1'); pick(lines[2], '3'); return lines.length; })()`);
  await b.settle(300);
  await clickText('CBC'); await clickText('Dengue NS1'); await clickText('Plenty of oral fluids'); await clickText('Adequate rest'); await clickText('5 days');
  await b.settle(300);
  await b.screenshot(`${out}/consult-filled.png`);
  await b.eval(`[...document.querySelectorAll('button')].find((x) => x.innerText.trim() === 'Save & print').click()`);
  await b.settle(3000);
  console.log('after save:', await b.eval(`document.querySelector('.op-saved h2')?.innerText || document.querySelector('.ui-alert')?.innerText`));
  await b.screenshot(`${out}/consult-saved.png`);
  await b.send('Emulation.setEmulatedMedia', { media: 'print' });
  await b.screenshot(`${out}/rx-print.png`);
  await b.send('Emulation.setEmulatedMedia', { media: '' });
  await b.goto(`${base}/doctor`); await b.settle(2500);
  await b.screenshot(`${out}/queue-after.png`);
  console.log('events', b.events.filter((e) => e.kind === 'exception' || (e.kind === 'http' && (e.status ?? 0) >= 400)).map((e) => `${e.kind} ${e.status ?? ''} ${e.url ?? e.text}`));
} finally { await b.close(); }

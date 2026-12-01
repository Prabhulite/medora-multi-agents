/**
 * Drives the doctor portal like a doctor on a tablet: opens a waiting visit, presses Start consultation, then goes
 * through the step tabs (complaint & vitals, examination, diagnosis, medicines, investigations skipped, advice),
 * reviews and saves & prints. Screenshots each step and checks that locked tabs and the Skip button behave.
 * Usage: tsx src/qa/doctor-flow.ts <outDir> <visitId>   Env: QA_DOCTOR_BASE (default http://localhost:5275), QA_USER, QA_PASS
 * Disposable QA database only: it really saves a prescription.
 */
import assert from 'node:assert/strict';
import { Browser, login } from './cdp.js';
const base = process.env.QA_DOCTOR_BASE || 'http://localhost:5275';
const [out, visitId] = process.argv.slice(2);
if (!out || !visitId) throw new Error('Usage: doctor-flow.ts <outDir> <visitId>');
const b = new Browser();
try {
  await b.start(1180, 1000);
  await login(b, base, process.env.QA_USER || 'integration_doctor', process.env.QA_PASS || 'QaDoctor!Pass123');
  await b.goto(`${base}/doctor/consult/${visitId}`);
  await b.settle(3000);
  const type = async (selector: string, text: string) => b.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); const setter = Object.getOwnPropertyDescriptor(el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set; setter.call(el, ${JSON.stringify(text)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  const clickText = async (text: string) => b.eval(`(() => { const el = [...document.querySelectorAll('button')].find((x) => x.innerText.trim() === ${JSON.stringify(text)} && !x.disabled); if (!el) return false; el.click(); return true; })()`);
  const current = async () => b.eval(`document.querySelector('.op-steps__tab.is-current')?.innerText.replace(/\\s+/g, ' ').trim() || ''`);
  const alertText = async () => b.eval(`document.querySelector('.ui-alert')?.innerText || ''`);

  // Waiting patient: nothing starts until the doctor presses Start consultation.
  await b.screenshot(`${out}/0-waiting.png`);
  assert.equal(await clickText('Start consultation'), true, 'Start consultation button shown for a waiting patient');
  await b.settle(1500);
  assert.match(await current(), /Complaint & vitals/);
  assert.equal(await b.eval(`[...document.querySelectorAll('.op-steps__tab')].filter((t) => t.disabled).length`), 6, 'Later tabs are locked');

  // 1. Complaint & vitals
  await type('textarea[placeholder="Presenting complaints"]', 'Fever with body ache for 3 days');
  await b.screenshot(`${out}/1-complaint.png`);
  await clickText('Next →'); await b.settle(1200);
  assert.match(await current(), /Examination/);

  // 2. Examination: Next with nothing written is refused, then filled.
  await clickText('Next →'); await b.settle(300);
  assert.match(await alertText(), /tap Skip/, 'Empty step asks to fill or skip');
  await type('textarea[placeholder^="e.g. Throat"]', 'Throat congested. Chest clear.');
  await clickText('Next →'); await b.settle(500);

  // 3. Diagnosis has no Skip.
  assert.match(await current(), /Diagnosis/);
  assert.equal(await b.eval(`[...document.querySelectorAll('button')].some((x) => x.innerText.trim() === 'Skip')`), false, 'Diagnosis cannot be skipped');
  await type('input[placeholder^="Diagnosis"]', 'Acute febrile illness - ? viral fever');
  await b.screenshot(`${out}/3-diagnosis.png`);
  await clickText('Next →'); await b.settle(500);

  // 4. Medicines
  for (const q of ['para 650', 'cetirizine 10']) {
    await type('.rx-pad__search input', q); await b.settle(400);
    await b.eval(`document.querySelector('.rx-pad__results button')?.click()`); await b.settle(300);
  }
  await b.eval(`(() => { const lines = document.querySelectorAll('.rx-line'); const pick = (line, text) => [...line.querySelectorAll('button')].find((x) => x.innerText.trim() === text)?.click(); pick(lines[0], '1-1-1'); pick(lines[1], '0-0-1'); return lines.length; })()`);
  await b.settle(300);
  await b.screenshot(`${out}/4-medicines.png`);
  await clickText('Next →'); await b.settle(500);

  // 5. Investigations: skipped.
  assert.match(await current(), /Investigations/);
  await clickText('Skip'); await b.settle(500);

  // 6. Advice & review
  assert.match(await current(), /Advice/);
  await clickText('Plenty of oral fluids'); await clickText('5 days'); await b.settle(200);
  await clickText('Review →'); await b.settle(500);

  // 7. Review & save
  assert.match(await current(), /Review & save/);
  const summary = await b.eval(`document.querySelector('.op-summary')?.innerText || ''`);
  assert.match(summary, /Skipped/, 'Skipped step is shown on the review');
  assert.equal(await b.eval(`document.querySelectorAll('.op-steps__tab.is-skipped').length`), 1);
  await b.screenshot(`${out}/7-review.png`);
  await clickText('Save & print');
  await b.settle(3000);
  const saved = await b.eval(`document.querySelector('.op-saved h2')?.innerText || document.querySelector('.ui-alert')?.innerText`);
  console.log('after save:', saved);
  assert.match(String(saved), /Prescription RX\//);
  await b.screenshot(`${out}/8-saved.png`);
  const bad = b.events.filter((e) => e.kind === 'exception' || (e.kind === 'http' && (e.status ?? 0) >= 400));
  console.log('errors', bad.map((e) => `${e.kind} ${e.status ?? ''} ${e.url ?? e.text}`));
  console.log('DOCTOR FLOW PASSED');
} finally { await b.close(); }

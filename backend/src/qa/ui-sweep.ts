/**
 * UI sweep: visits every admin route, then clicks every visible button, tab and link on it one at a time
 * (reloading between clicks) and records crashes, failed API calls, unexpected logouts and error banners.
 *
 * Usage: tsx src/qa/ui-sweep.ts <out.json> [routeFilter]
 * Env: QA_BASE (default http://localhost:5274), QA_USER, QA_PASS, QA_MAX_CLICKS (default 40)
 * Run only against a disposable QA database: buttons such as Cancel/Delete/Approve really execute.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { Browser, login, type PageEvent } from './cdp.js';

const [outFile, filter] = process.argv.slice(2);
const base = process.env.QA_BASE || 'http://localhost:5274';
const user = process.env.QA_USER || 'superadmin';
const pass = process.env.QA_PASS || 'QaSuper!Pass123';
const maxClicks = Number(process.env.QA_MAX_CLICKS || 40);
const app = readFileSync(new URL('../../../admin-frontend/src/App.tsx', import.meta.url), 'utf8');
const ids: Record<string, string> = { ':id': '1', ':visitId': '1', ':code?': '' };
const routes = [...new Set([...app.matchAll(/path="([^"]+)"/g)].map((m) => m[1])
  .filter((p) => !['/login', 'doctor/*', '*', 'checkin-list'].includes(p))
  .map((p) => '/' + p.replace(/:[a-zA-Z]+\??/g, (k) => ids[k] ?? '1').replace(/\/$/, '')))]
  .filter((r) => !filter || r.includes(filter));
routes.unshift('/');

const SKIP = /log ?out|sign ?out|change password|^chat$|print|download|export/i;

interface Finding { route: string; action: string; severity: 'bug' | 'warning'; detail: string }
interface RouteResult { route: string; title: string; clicks: number; findings: Finding[]; loadMs: number }

const classify = (route: string, action: string, events: PageEvent[], finalUrl: string): Finding[] => {
  const out: Finding[] = [];
  for (const e of events) {
    if (e.kind === 'exception') out.push({ route, action, severity: 'bug', detail: `JavaScript error: ${e.text.split('\n')[0]}` });
    else if (e.kind === 'console' && !/Download the React DevTools|favicon/i.test(e.text)) out.push({ route, action, severity: /Warning:/.test(e.text) ? 'warning' : 'bug', detail: `Console error: ${e.text.split('\n')[0].slice(0, 220)}` });
    else if (e.kind === 'http') {
      const s = e.status!;
      if (s >= 500) out.push({ route, action, severity: 'bug', detail: `Server error ${s} on ${e.url}` });
      else if (s === 401 || s === 403 || s === 404) out.push({ route, action, severity: 'bug', detail: `HTTP ${s} on ${e.url}` });
      else if (s !== 422 && s !== 409 && s !== 400) out.push({ route, action, severity: 'warning', detail: `HTTP ${s} on ${e.url}` });
    }
  }
  if (finalUrl.includes('/login')) out.push({ route, action, severity: 'bug', detail: 'User was logged out / sent to the login page' });
  return out;
};

const snapshotJs = `(() => {
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const main = document.querySelector('main') || document.body;
  const els = [...main.querySelectorAll('button, [role="tab"], a[href]')].filter((el) => visible(el) && !el.disabled && !el.closest('nav, aside, header'));
  return { title: (document.querySelector('h1, h2')?.textContent || '').trim().slice(0, 80), text: (main.innerText || '').length,
    errors: [...document.querySelectorAll('.ui-alert--error')].map((e) => e.textContent.trim().slice(0, 200)),
    controls: els.map((el, i) => ({ i, label: (el.innerText || el.getAttribute('aria-label') || el.getAttribute('title') || el.tagName).trim().replace(/\\s+/g, ' ').slice(0, 60), tag: el.tagName, href: el.getAttribute('href') })) };
})()`;

const b = new Browser();
const results: RouteResult[] = [];
try {
  await b.start();
  await login(b, base, user, pass);
  for (const route of routes) {
    const started = Date.now();
    b.events = [];
    await b.goto(base + route);
    let url: string = await b.eval('location.href');
    if (url.includes('/login')) { await login(b, base, user, pass); b.events = []; await b.goto(base + route); url = await b.eval('location.href'); }
    const snap = await b.eval<{ title: string; text: number; errors: string[]; controls: { i: number; label: string; tag: string; href: string | null }[] }>(snapshotJs);
    const result: RouteResult = { route, title: snap.title, clicks: 0, findings: classify(route, 'page load', b.events, url), loadMs: Date.now() - started };
    for (const err of snap.errors) result.findings.push({ route, action: 'page load', severity: 'bug', detail: `Error banner shown: ${err}` });
    if (snap.text < 40) result.findings.push({ route, action: 'page load', severity: 'bug', detail: 'Page rendered (almost) empty' });
    const controls = snap.controls.filter((c) => !SKIP.test(c.label) && !(c.href && /^(https?:|mailto:|tel:)/.test(c.href))).slice(0, maxClicks);
    for (const control of controls) {
      b.events = [];
      await b.goto(base + route);
      if ((await b.eval<string>('location.href')).includes('/login')) { await login(b, base, user, pass); await b.goto(base + route); }
      b.events = [];
      const clicked = await b.eval<boolean>(`(() => { const s = ${snapshotJs}; const target = s.controls.find((c) => c.label === ${JSON.stringify(control.label)});
        if (!target) return false; const main = document.querySelector('main') || document.body;
        const visible = (el) => { const r = el.getBoundingClientRect(); const st = getComputedStyle(el); return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none'; };
        const els = [...main.querySelectorAll('button, [role="tab"], a[href]')].filter((el) => visible(el) && !el.disabled && !el.closest('nav, aside, header'));
        els[target.i].click(); return true; })()`).catch(() => false);
      if (!clicked) continue;
      result.clicks++;
      await b.settle(5000);
      const after = await b.eval<{ url: string; errors: string[] }>(`({ url: location.href, errors: [...document.querySelectorAll('.ui-alert--error')].map((e) => e.textContent.trim().slice(0, 200)) })`);
      const action = `click "${control.label}"`;
      result.findings.push(...classify(route, action, b.events, after.url));
      for (const err of after.errors) if (!/required|select|enter|choose|must|invalid|at least|cannot be empty|please/i.test(err)) result.findings.push({ route, action, severity: 'warning', detail: `Error banner after click: ${err}` });
      await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }).catch(() => undefined);
    }
    results.push(result);
    const bugs = result.findings.filter((f) => f.severity === 'bug').length;
    console.log(`${route.padEnd(34)} clicks=${String(result.clicks).padStart(3)} bugs=${bugs} warnings=${result.findings.length - bugs}`);
    writeFileSync(outFile, JSON.stringify(results, null, 2));
  }
} finally {
  await b.close();
}

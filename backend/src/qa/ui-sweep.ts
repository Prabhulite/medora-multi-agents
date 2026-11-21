/**
 * UI sweep: visits every admin route, opens every tab on the page, and clicks every distinct button, link and
 * control inside each tab one at a time (reloading between clicks). Records JavaScript errors, failed API calls,
 * unexpected logouts, empty pages and error banners.
 *
 * Usage: tsx src/qa/ui-sweep.ts <out.json> [routeFilter]
 * Env: QA_BASE (default http://localhost:5274), QA_USER, QA_PASS, QA_MAX_CLICKS per tab (default 40)
 * Run only against a disposable QA database: buttons such as Cancel/Delete/Approve really execute.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { Browser, login, type PageEvent } from './cdp.js';

const [outFile, filter] = process.argv.slice(2);
const base = process.env.QA_BASE || 'http://localhost:5274';
const user = process.env.QA_USER || 'superadmin';
const pass = process.env.QA_PASS || 'QaSuper!Pass123';
const maxClicks = Number(process.env.QA_MAX_CLICKS || 40);
const doctorApp = process.env.QA_APP === 'doctor';
const app = readFileSync(new URL(`../../../${doctorApp ? 'doctor' : 'admin'}-frontend/src/App.tsx`, import.meta.url), 'utf8');
const ids: Record<string, string> = { ':id': process.env.QA_ID || '1', ':visitId': process.env.QA_VISIT_ID || '1', ':code?': '' };
const toPath = (p: string) => p.replace(/:[a-zA-Z]+\??/g, (k) => ids[k] ?? '1').replace(/\/$/, '');
const declared = [...app.matchAll(/path="([^"]+)"/g)].map((m) => m[1]).filter((p) => !['/login', 'doctor/*', '*', 'checkin-list'].includes(p));
// Doctor portal pages are nested under /doctor; the queue display screen sits outside it.
const routes = (doctorApp
  ? ['/doctor', ...new Set(declared.filter((p) => p !== 'doctor' && !p.startsWith('queue-tokens/display')).map((p) => `/doctor/${toPath(p)}`))]
  : ['/', ...new Set(declared.map((p) => '/' + toPath(p)))])
  .filter((r) => !filter || r.includes(filter));

const SKIP = /log ?out|sign ?out|change password|print|download|export/i;
const BENIGN_BANNER = /required|select|enter|choose|must|invalid|at least|cannot be empty|please|no .* found/i;

interface Finding { route: string; action: string; severity: 'bug' | 'warning'; detail: string }
interface RouteResult { route: string; title: string; tabs: string[]; clicks: number; findings: Finding[] }

/** Browser-side helpers, installed once per page load. */
const HELPERS = `window.__qa = (() => {
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const label = (el) => (el.innerText || el.getAttribute('aria-label') || el.getAttribute('title') || el.value || el.tagName).trim().replace(/\\s+/g, ' ').slice(0, 60);
  const main = () => document.querySelector('main') || document.body;
  const isTab = (el) => el.getAttribute('role') === 'tab' || !!el.parentElement?.matches('[class$="-tabs"], [class*="-tabs "], [role="tablist"]');
  const tabs = () => [...main().querySelectorAll('button, a, [role="tab"]')].filter((el) => visible(el) && isTab(el));
  const controls = () => [...main().querySelectorAll('button, a[href], [role="tab"], summary, input[type="checkbox"], input[type="radio"]')].filter((el) => visible(el) && !el.disabled && !isTab(el));
  const unique = (els) => { const seen = new Set(); return els.map((el) => ({ el, label: label(el) })).filter(({ label }) => label && !seen.has(label) && seen.add(label)); };
  return {
    snapshot: () => ({ title: (main().querySelector('h1, h2')?.textContent || '').trim().slice(0, 80), text: (main().innerText || '').length,
      errors: [...document.querySelectorAll('.ui-alert--error')].map((e) => e.textContent.trim().slice(0, 200)),
      tabs: unique(tabs()).map((t) => t.label), controls: unique(controls()).map((c) => c.label) }),
    clickTab: (name) => { const t = unique(tabs()).find((x) => x.label === name); if (!t) return false; t.el.click(); return true; },
    click: (name) => { const c = unique(controls()).find((x) => x.label === name); if (!c) return false; c.el.click(); return true; },
    state: () => ({ url: location.href, errors: [...document.querySelectorAll('.ui-alert--error')].map((e) => e.textContent.trim().slice(0, 200)) }),
  };
})(); true`;

const classify = (route: string, action: string, events: PageEvent[], finalUrl: string): Finding[] => {
  const out: Finding[] = [];
  for (const e of events) {
    if (e.kind === 'exception') out.push({ route, action, severity: 'bug', detail: `JavaScript error: ${e.text.split('\n')[0].slice(0, 220)}` });
    else if (e.kind === 'console' && !/React DevTools|favicon|Download the/i.test(e.text)) out.push({ route, action, severity: /^Warning:/.test(e.text) ? 'warning' : 'bug', detail: `Console error: ${e.text.split('\n')[0].slice(0, 220)}` });
    else if (e.kind === 'http') {
      const s = e.status!;
      const url = (e.url || '').split('?')[0];
      if (s >= 500) out.push({ route, action, severity: 'bug', detail: `Server error ${s} on ${url}` });
      else if (s === 401 || s === 403 || s === 404 || s === 429) out.push({ route, action, severity: 'bug', detail: `HTTP ${s} on ${url}` });
    }
  }
  if (finalUrl.includes('/login')) out.push({ route, action, severity: 'bug', detail: 'User was logged out / sent to the login page' });
  return out;
};

const b = new Browser();
const results: RouteResult[] = [];

async function open(route: string, tab: string) {
  await b.goto(base + route);
  if ((await b.eval<string>('location.href')).includes('/login')) { await login(b, base, user, pass); await b.goto(base + route); }
  await b.eval(HELPERS);
  if (tab) { await b.eval(`__qa.clickTab(${JSON.stringify(tab)})`); await b.settle(4000); }
}

try {
  await b.start();
  await login(b, base, user, pass);
  for (const route of routes) {
    b.events = [];
    await open(route, '');
    const first = await b.eval<{ title: string; text: number; errors: string[]; tabs: string[] }>('__qa.snapshot()');
    const result: RouteResult = { route, title: first.title, tabs: first.tabs, clicks: 0, findings: classify(route, 'page load', b.events, await b.eval('location.href')) };
    for (const err of first.errors) result.findings.push({ route, action: 'page load', severity: 'bug', detail: `Error banner on load: ${err}` });
    if (first.text < 40) result.findings.push({ route, action: 'page load', severity: 'bug', detail: 'Page rendered (almost) empty' });

    for (const tab of ['', ...first.tabs]) {
      b.events = [];
      await open(route, tab);
      const where = tab ? `tab "${tab}"` : 'default view';
      const snap = await b.eval<{ errors: string[]; controls: string[] }>('__qa.snapshot()');
      if (tab) {
        result.findings.push(...classify(route, `open ${where}`, b.events, await b.eval('location.href')));
        for (const err of snap.errors) result.findings.push({ route, action: `open ${where}`, severity: 'bug', detail: `Error banner: ${err}` });
      }
      for (const control of snap.controls.filter((c) => !SKIP.test(c)).slice(0, maxClicks)) {
        await open(route, tab);
        b.events = [];
        const clicked = await b.eval<boolean>(`__qa.click(${JSON.stringify(control)})`).catch(() => false);
        if (!clicked) continue;
        result.clicks++;
        await b.settle(5000);
        const after = await b.eval<{ url: string; errors: string[] }>('window.__qa ? __qa.state() : ({ url: location.href, errors: [] })').catch(() => ({ url: '', errors: [] as string[] }));
        const action = `${where} > click "${control}"`;
        result.findings.push(...classify(route, action, b.events, after.url));
        for (const err of after.errors) if (!BENIGN_BANNER.test(err)) result.findings.push({ route, action, severity: 'warning', detail: `Error banner after click: ${err}` });
        await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }).catch(() => undefined);
      }
    }
    results.push(result);
    const bugs = result.findings.filter((f) => f.severity === 'bug').length;
    console.log(`${route.padEnd(34)} tabs=${String(first.tabs.length).padStart(2)} clicks=${String(result.clicks).padStart(4)} bugs=${bugs} warnings=${result.findings.length - bugs}`);
    writeFileSync(outFile, JSON.stringify(results, null, 2));
  }
} finally {
  await b.close();
}

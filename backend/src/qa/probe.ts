/** Usage: tsx src/qa/probe.ts <route> — prints API errors and the final URL for one page. */
import { Browser, login } from './cdp.js';
const base = process.env.QA_BASE || 'http://localhost:5274';
const b = new Browser();
try {
  await b.start();
  await login(b, base, process.env.QA_USER || 'superadmin', process.env.QA_PASS || 'QaSuper!Pass123');
  for (const route of process.argv.slice(2)) {
    b.events = [];
    await b.goto(base + route);
    console.log(route, '->', await b.eval('location.pathname'));
    for (const e of b.events) console.log('   ', e.kind, e.text.slice(0, 200));
  }
} finally { await b.close(); }

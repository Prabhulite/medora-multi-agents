/** Usage: tsx src/qa/screenshots.ts <outDir> <route> [route...]  (QA_BASE, QA_USER, QA_PASS env) */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { Browser, login } from './cdp.js';

const [outDir, ...routes] = process.argv.slice(2);
const base = process.env.QA_BASE || 'http://localhost:5274';
mkdirSync(outDir, { recursive: true });
const b = new Browser();
try {
  await b.start(Number(process.env.QA_WIDTH || 1440), Number(process.env.QA_HEIGHT || 900));
  await login(b, base, process.env.QA_USER || 'superadmin', process.env.QA_PASS || 'QaSuper!Pass123');
  for (const route of routes) {
    await b.goto(`${base}${route}`);
    await new Promise((r) => setTimeout(r, 600));
    const name = (route.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'dashboard') + '.png';
    await b.screenshot(join(outDir, name));
    console.log(name);
  }
} finally { await b.close(); }

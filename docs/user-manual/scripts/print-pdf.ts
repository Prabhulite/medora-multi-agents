import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { Browser } from './cdp.js';
const [htmlPath, out] = process.argv.slice(2);
const b = new Browser();
try {
  await b.start(1200, 1600);
  await b.goto(pathToFileURL(htmlPath).href);
  await b.eval(`Promise.all([...document.images].map(i => i.complete ? 1 : new Promise(r => { i.onload = i.onerror = r; })))`);
  await new Promise((r) => setTimeout(r, 800));
  const footer = `<div style="width:100%;font-family:Segoe UI,Arial;font-size:8px;color:#6b7d76;padding:0 15mm;display:flex;justify-content:space-between"><span>VRSI · Medora User Manual</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`;
  const r = await b.send('Page.printToPDF', { printBackground: true, preferCSSPageSize: true, displayHeaderFooter: true, headerTemplate: '<span></span>', footerTemplate: footer, generateDocumentOutline: true, generateTaggedPDF: true });
  writeFileSync(out, Buffer.from(r.data, 'base64'));
  console.log('pdf written');
} finally { await b.close(); }

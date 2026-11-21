import 'dotenv/config';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import WebSocket from 'ws';

const chromePath = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : 'google-chrome');
const profile = mkdtempSync(join(tmpdir(), 'medora-browser-smoke-'));
const chrome = spawn(chromePath, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });

async function waitForPort() {
  const file = join(profile, 'DevToolsActivePort');
  for (let attempt = 0; attempt < 100; attempt++) {
    if (existsSync(file)) return Number(readFileSync(file, 'utf8').split('\n')[0]);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Chrome debugging port did not start');
}

try {
  const port = await waitForPort();
  const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5164';
  const tab = await fetch(`http://127.0.0.1:${port}/json/new?${frontendUrl}/login`, { method: 'PUT' }).then((response) => response.json()) as { webSocketDebuggerUrl: string };
  const socket = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise<void>((resolve, reject) => { socket.onopen = () => resolve(); socket.onerror = () => reject(new Error('Chrome debugging socket failed')); });
  let sequence = 0;
  const pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();
  socket.onmessage = (event) => {
    const message = JSON.parse(String(event.data));
    if (!message.id || !pending.has(message.id)) return;
    const handler = pending.get(message.id)!; pending.delete(message.id);
    if (message.error) handler.reject(new Error(message.error.message)); else handler.resolve(message.result);
  };
  const send = (method: string, params: Record<string, unknown> = {}) => new Promise<any>((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression: string) => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
    return result.result.value;
  };
  await send('Page.enable');
  await send('Runtime.enable');
  for (let attempt = 0; attempt < 50; attempt++) {
    if (await evaluate('document.readyState === "complete" && Boolean(document.querySelector("input[type=password]"))')) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  const credentials = {username:process.env.SUPER_ADMIN_USERNAME,password:process.env.SUPER_ADMIN_PASSWORD};
  assert.ok(credentials.username && credentials.password,'Local browser credentials are required');
  const login=await evaluate(`fetch('/api/auth/login',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify(${JSON.stringify(credentials)})}).then(r=>r.status)`);
  assert.equal(login,200,'Local browser login failed');
  await send('Page.reload',{ignoreCache:true});
  await new Promise(r=>setTimeout(r,1000));
  const failures:string[]=[];
  const results:object[]=[];
  const runtimeErrors:string[]=[];
  const badResponses:string[]=[];
  socket.addEventListener('message',event=>{const message=JSON.parse(String(event.data));if(message.method==='Runtime.exceptionThrown')runtimeErrors.push(message.params.exceptionDetails.exception?.description||message.params.exceptionDetails.text);if(message.method==='Network.responseReceived'&&message.params.response.status>=400)badResponses.push(`${message.params.response.status} ${new URL(message.params.response.url).pathname}`);});
  await send('Network.enable');
  const routes=[['/hr','HR'],['/payroll','Payroll'],['/stores','General Stores'],['/credit-companies','Credit companies'],['/referral-partners','Referral partners'],['/memberships','Memberships'],['/supplier-payments','Supplier'],['/cash-management','Cash'],['/channelling','Channelling'],['/doctor-payments','Doctor'],['/queue-tokens','Queue tokens'],['/optician','Optician'],['/medical-certificates','Medical certificates'],['/inpatient-billing','Inpatient'],['/ward-requests','Ward medicine']];
  for(const [route,heading]of routes){
    runtimeErrors.length=0;badResponses.length=0;
    await evaluate(`history.pushState({},'',${JSON.stringify(route)});window.dispatchEvent(new PopStateEvent('popstate'));true`);
    let ready=false;for(let i=0;i<100;i++){ready=await evaluate(`location.pathname===${JSON.stringify(route)}&&Array.from(document.querySelectorAll('main h1')).some(e=>e.textContent.toLowerCase().includes(${JSON.stringify(heading.toLowerCase())}))`);if(ready)break;await new Promise(r=>setTimeout(r,100));}
    await new Promise(r=>setTimeout(r,700));
    const tabLabels=await evaluate(`Array.from(document.querySelectorAll('main nav button,main [class$="-tabs"] button')).map(b=>b.textContent)`);
    for(const label of tabLabels){await evaluate(`Array.from(document.querySelectorAll('main button')).find(b=>b.textContent===${JSON.stringify(label)})?.click();true`);await new Promise(r=>setTimeout(r,200));}
    await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await new Promise(r=>setTimeout(r,100));
    const mobileOverflow=await evaluate('document.documentElement.scrollWidth > window.innerWidth + 2');
    await send('Emulation.clearDeviceMetricsOverride');
    const alerts=await evaluate(`Array.from(document.querySelectorAll('main .ui-alert--error')).map(e=>e.textContent)`);
    const result={route,ready,tabs:tabLabels.length,mobileOverflow,alerts,networkErrors:[...badResponses],runtimeErrors:[...runtimeErrors]};results.push(result);console.log(JSON.stringify(result));
    if(!ready||mobileOverflow||alerts.length||badResponses.length||runtimeErrors.length)failures.push(route);
  }
  socket.close();
  assert.deepEqual(failures,[],'Integrated pages failed browser checks');
  console.log('All 15 integrated pages passed browser checks.');
} finally {
  chrome.kill();
  await new Promise(r=>setTimeout(r,500));
  const root=realpathSync(tmpdir());const target=realpathSync(profile);
  assert.equal(dirname(target),root,'Temporary profile escaped the temp directory');
  try{rmSync(target,{recursive:true,force:true});}catch{/* Chrome can briefly retain temporary profile locks. */}
}

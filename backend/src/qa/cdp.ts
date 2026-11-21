/** Minimal Chrome DevTools Protocol driver for QA sweeps (headless Chrome, no extra dependencies). */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';

export interface PageEvent { kind: 'exception' | 'console' | 'http' | 'dialog'; text: string; url?: string; status?: number }

export class Browser {
  private chrome!: ChildProcess;
  private profile = mkdtempSync(join(tmpdir(), 'medora-qa-'));
  private socket!: WebSocket;
  private seq = 0;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  private inflight = 0;
  events: PageEvent[] = [];

  async start(width = 1440, height = 900) {
    const chromePath = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : 'google-chrome');
    this.chrome = spawn(chromePath, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--window-size=${width},${height}`, `--user-data-dir=${this.profile}`, 'about:blank'], { stdio: 'ignore' });
    const file = join(this.profile, 'DevToolsActivePort');
    for (let i = 0; i < 150 && !existsSync(file); i++) await new Promise((r) => setTimeout(r, 100));
    const port = Number(readFileSync(file, 'utf8').split('\n')[0]);
    const tab = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' }).then((r) => r.json()) as { webSocketDebuggerUrl: string };
    this.socket = new WebSocket(tab.webSocketDebuggerUrl, { maxPayload: 256 * 1024 * 1024 });
    await new Promise<void>((resolve, reject) => { this.socket.onopen = () => resolve(); this.socket.onerror = () => reject(new Error('CDP socket failed')); });
    this.socket.onmessage = (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id && this.pending.has(msg.id)) { const h = this.pending.get(msg.id)!; this.pending.delete(msg.id); if (msg.error) h.reject(new Error(msg.error.message)); else h.resolve(msg.result); return; }
      this.onEvent(msg.method, msg.params);
    };
    await this.send('Page.enable'); await this.send('Runtime.enable'); await this.send('Network.enable');
    await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  }

  private onEvent(method: string, p: any) {
    if (method === 'Runtime.exceptionThrown') this.events.push({ kind: 'exception', text: p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || 'exception' });
    else if (method === 'Runtime.consoleAPICalled' && p.type === 'error') this.events.push({ kind: 'console', text: p.args.map((a: any) => a.value ?? a.description ?? '').join(' ').slice(0, 400) });
    else if (method === 'Network.requestWillBeSent') this.inflight++;
    else if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') this.inflight = Math.max(0, this.inflight - 1);
    else if (method === 'Network.responseReceived' && p.response.url.includes('/api/') && p.response.status >= 400) this.events.push({ kind: 'http', status: p.response.status, url: p.response.url.replace(/^https?:\/\/[^/]+/, ''), text: `${p.response.status} ${p.response.url}` });
    else if (method === 'Page.javascriptDialogOpening') { this.events.push({ kind: 'dialog', text: p.message }); void this.send('Page.handleJavaScriptDialog', { accept: true, promptText: 'QA automated reason' }).catch(() => undefined); }
  }

  send(method: string, params: Record<string, unknown> = {}) {
    return new Promise<any>((resolve, reject) => { const id = ++this.seq; this.pending.set(id, { resolve, reject }); this.socket.send(JSON.stringify({ id, method, params })); });
  }

  async eval<T = any>(expression: string): Promise<T> {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value as T;
  }

  async settle(maxMs = 6000) {
    const start = Date.now();
    await new Promise((r) => setTimeout(r, 250));
    let quiet = 0;
    while (Date.now() - start < maxMs) { if (this.inflight === 0) { if (++quiet >= 3) break; } else quiet = 0; await new Promise((r) => setTimeout(r, 100)); }
  }

  async goto(url: string) { this.inflight = 0; await this.send('Page.navigate', { url }); await this.settle(10000); }

  async screenshot(path: string, fullPage = false) {
    const { writeFileSync } = await import('node:fs');
    const r = await this.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: fullPage });
    writeFileSync(path, Buffer.from(r.data, 'base64'));
  }

  async close() { try { this.socket?.close(); } catch { /* ignore */ } this.chrome?.kill(); await new Promise((r) => setTimeout(r, 300)); try { rmSync(this.profile, { recursive: true, force: true }); } catch { /* locked */ } }
}

export async function login(browser: Browser, base: string, username: string, password: string) {
  await browser.goto(`${base}/login`);
  const status = await browser.eval<number>(`fetch('/api/auth/login',{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:JSON.stringify({username:${JSON.stringify(username)},password:${JSON.stringify(password)}})}).then(r=>r.status)`);
  if (status !== 200) throw new Error(`Login failed with ${status}`);
}

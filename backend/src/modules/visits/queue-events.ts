import { EventEmitter } from 'node:events';
import type { NextFunction, Request, Response } from 'express';

/**
 * Live OP queue updates. Any successful change to visits, check-ins, prescriptions or appointments bumps a
 * counter and tells every open doctor tablet / queue screen to re-fetch, so a patient checked in at reception
 * appears on the doctor's queue within a second instead of on the next poll.
 *
 * Single-process only (one backend instance). Screens still poll every 15 s as a fallback.
 */
const bus = new EventEmitter();
bus.setMaxListeners(0);
let version = 0;
let pending: NodeJS.Timeout | null = null;

/** Coalesces bursts (a check-in writes several rows) into one push. */
export function notifyQueueChanged() {
  if (pending) return;
  pending = setTimeout(() => { pending = null; version += 1; bus.emit('changed', version); }, 150);
  pending.unref?.();
}

/** Mount on routers whose writes change what the queue shows. Fires after a successful non-GET response. */
export function notifyQueueOnWrite(req: Request, res: Response, next: NextFunction) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.on('finish', () => { if (res.statusCode < 400) notifyQueueChanged(); });
  }
  next();
}

/** Server-Sent Events stream: `event: queue` whenever the queue changes, plus a heartbeat to keep proxies open. */
export function queueStream(req: Request, res: Response) {
  res.status(200).set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  res.write(`retry: 3000\nevent: hello\ndata: ${version}\n\n`);
  const onChange = (v: number) => { res.write(`event: queue\ndata: ${v}\n\n`); };
  bus.on('changed', onChange);
  const heartbeat = setInterval(() => res.write(': ping\n\n'), 25_000);
  req.on('close', () => { clearInterval(heartbeat); bus.off('changed', onChange); });
}

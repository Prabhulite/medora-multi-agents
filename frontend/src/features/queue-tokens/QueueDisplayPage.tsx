import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { getErrorMessage } from '../../lib/api';
import { queueTokensApi, type DisplayBoard, type ServicePoint } from './queue-tokens.api';
import './QueueTokens.css';

const REFRESH_MS = 5000;

export function QueueDisplayPage() {
  const { code } = useParams<{ code?: string }>();
  const navigate = useNavigate();
  const [board, setBoard] = useState<DisplayBoard | null>(null);
  const [points, setPoints] = useState<ServicePoint[] | null>(null);
  const [error, setError] = useState('');
  const [now, setNow] = useState(() => new Date());
  const [flash, setFlash] = useState(false);
  const lastCallKey = useRef('');

  useEffect(() => {
    if (code) return;
    void queueTokensApi.servicePoints().then(setPoints).catch((e) => setError(getErrorMessage(e, 'Unable to load service points')));
  }, [code]);

  useEffect(() => {
    if (!code) return;
    let cancelled = false;
    let inFlight = false;
    setBoard(null);
    lastCallKey.current = '';
    const load = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const data = await queueTokensApi.display(code);
        if (cancelled) return;
        setBoard(data); setError('');
        const key = data.latestCall ? `${data.latestCall.id}:${data.latestCall.callCount}:${data.latestCall.status}` : '';
        if (key && lastCallKey.current && key !== lastCallKey.current) { setFlash(true); window.setTimeout(() => setFlash(false), 4000); }
        lastCallKey.current = key;
      } catch (e) { if (!cancelled) setError(getErrorMessage(e, 'Display unavailable — retrying')); }
    };
    const refresh = () => { void load().finally(() => { inFlight = false; }); };
    refresh();
    const timer = window.setInterval(refresh, REFRESH_MS);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [code]);

  useEffect(() => { const t = window.setInterval(() => setNow(new Date()), 1000); return () => window.clearInterval(t); }, []);

  const fullscreen = () => { const el = document.documentElement; if (!document.fullscreenElement) void el.requestFullscreen?.().catch(() => undefined); else void document.exitFullscreen?.(); };

  if (!code) {
    return <div className="qtk-board qtk-board--picker">
      <h1>Select a display board</h1>
      {error && <p className="qtk-board__error">{error}</p>}
      {!points ? <p>Loading…</p> : points.length === 0 ? <p>No active service points.</p> : <div className="qtk-board__picker">{points.map((p) => <button key={p.id} type="button" onClick={() => navigate(`/queue-tokens/display/${encodeURIComponent(p.code)}`)}>{p.name}<small>{p.code}</small></button>)}</div>}
    </div>;
  }

  return <div className="qtk-board">
    <header className="qtk-board__head">
      <h1>{board?.servicePoint.name ?? 'Loading…'}</h1>
      <div className="qtk-board__clock">{now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}<small>{now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</small></div>
      <button type="button" className="qtk-board__fs" onClick={fullscreen} aria-label="Toggle full screen">⛶</button>
    </header>
    {error && <p className="qtk-board__error" role="status">{error}</p>}
    {board && !board.servicePoint.isActive && <p className="qtk-board__error">This service point is closed.</p>}
    {board && <main className="qtk-board__main">
      <section className={`qtk-board__latest${flash ? ' is-flash' : ''}`} aria-live="assertive">
        <p className="qtk-board__label">Now calling</p>
        {board.latestCall ? <><p className="qtk-board__big">{board.latestCall.tokenNumber}</p><p className="qtk-board__counter">→ {board.latestCall.counterName ?? 'Counter'}</p></> : <p className="qtk-board__idle">Please wait for your number</p>}
      </section>
      <section className="qtk-board__counters" aria-label="Now serving by counter">
        {board.nowServing.length === 0 ? <p className="qtk-board__idle">No counters open</p> : board.nowServing.map((c) => <div key={c.counterId} className={`qtk-board__cell${c.token ? '' : ' is-idle'}`}>
          <span className="qtk-board__cname">{c.counterName}</span>
          <span className="qtk-board__ctoken">{c.token?.tokenNumber ?? '—'}</span>
          {c.token && <span className="qtk-board__cstate">{c.token.status === 'serving' ? 'Serving' : 'Please proceed'}</span>}
        </div>)}
      </section>
      <section className="qtk-board__waiting" aria-label="Next in queue">
        <p className="qtk-board__label">Next ({board.waitingCount} waiting)</p>
        {board.waiting.length === 0 ? <p className="qtk-board__idle">Queue is empty</p> : <ol>{board.waiting.slice(0, 12).map((t) => <li key={t.id} className={t.priority === 'priority' ? 'is-priority' : ''}>{t.tokenNumber}</li>)}</ol>}
      </section>
    </main>}
  </div>;
}

export default QueueDisplayPage;

import { useCallback, useEffect, useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { api, getErrorMessage } from '../../lib/api';

type Status = { enabled: boolean; enabledAt: string | null; recoveryCodesLeft: number };
type Setup = { secret: string; otpauthUri: string; qrSvg: string };

const card: React.CSSProperties = { display: 'grid', gap: 16, padding: 24, background: '#fff', borderRadius: 12, marginTop: 24 };

/** Two-step sign-in with an authenticator app: turn on (scan + confirm), recovery codes, turn off. */
export function TwoStepSettings() {
  const [status, setStatus] = useState<Status | null>(null);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [mode, setMode] = useState<'idle' | 'disable' | 'regenerate'>('idle');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setStatus((await api.get<{ data: Status }>('/auth/two-step')).data.data); }
    catch (err) { setError(getErrorMessage(err, 'Could not load two-step sign-in')); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const run = async (action: () => Promise<void>) => {
    setError(''); setBusy(true);
    try { await action(); } catch (err) { setError(getErrorMessage(err, 'Something went wrong')); } finally { setBusy(false); }
  };

  const start = () => run(async () => { setRecoveryCodes(null); setSetup((await api.post<{ data: Setup }>('/auth/two-step/setup')).data.data); setCode(''); });
  const confirm = (event: React.FormEvent) => { event.preventDefault(); void run(async () => {
    const { data } = await api.post<{ data: { recoveryCodes: string[] } }>('/auth/two-step/enable', { code: code.replace(/\s/g, '') });
    setRecoveryCodes(data.data.recoveryCodes); setSetup(null); setCode(''); await load();
  }); };
  const disable = (event: React.FormEvent) => { event.preventDefault(); void run(async () => {
    await api.post('/auth/two-step/disable', { password, code: code.trim() });
    setMode('idle'); setPassword(''); setCode(''); setRecoveryCodes(null); await load();
  }); };
  const regenerate = (event: React.FormEvent) => { event.preventDefault(); void run(async () => {
    const { data } = await api.post<{ data: { recoveryCodes: string[] } }>('/auth/two-step/recovery-codes', { code: code.replace(/\s/g, '') });
    setRecoveryCodes(data.data.recoveryCodes); setMode('idle'); setCode(''); await load();
  }); };

  const copyCodes = () => { if (recoveryCodes) void navigator.clipboard?.writeText(recoveryCodes.join('\n')).catch(() => undefined); };
  const printCodes = () => {
    if (!recoveryCodes) return;
    const win = window.open('', '_blank', 'width=420,height=560');
    if (!win) return;
    win.document.title = 'Medora recovery codes';
    const pre = win.document.createElement('pre');
    pre.style.font = '16px/1.8 monospace';
    pre.textContent = `Medora HMS — two-step sign-in recovery codes\nEach code works once. Keep them somewhere safe.\n\n${recoveryCodes.join('\n')}`;
    win.document.body.appendChild(pre);
    win.print();
  };

  return (
    <section style={card} aria-labelledby="two-step-heading">
      <div>
        <h2 id="two-step-heading" style={{ margin: 0, fontSize: 18 }}>Two-step sign-in</h2>
        <p style={{ margin: '6px 0 0', color: '#4b5563' }}>
          After your password, Medora asks for a 6-digit code from an authenticator app on your phone (Google Authenticator, Microsoft Authenticator or Authy). Someone who learns your password still cannot sign in.
        </p>
      </div>
      {error ? <Alert tone="error">{error}</Alert> : null}

      {recoveryCodes ? (
        <div style={{ display: 'grid', gap: 12 }}>
          <Alert tone="success">Save these recovery codes now. Each works once if you lose your phone. They will not be shown again.</Alert>
          <ol style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '6px 24px', margin: 0, padding: '12px 16px 12px 36px', background: '#f6f8f7', borderRadius: 8, fontFamily: 'ui-monospace, monospace', fontSize: 16 }}>
            {recoveryCodes.map((c) => <li key={c}>{c}</li>)}
          </ol>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Button type="button" variant="secondary" onClick={copyCodes}>Copy</Button>
            <Button type="button" variant="secondary" onClick={printCodes}>Print</Button>
            <Button type="button" onClick={() => setRecoveryCodes(null)}>I have saved them</Button>
          </div>
        </div>
      ) : null}

      {!status ? null : status.enabled ? (
        <>
          <Alert tone="success">
            On since {status.enabledAt ? new Date(status.enabledAt).toLocaleDateString() : '—'}. Recovery codes left: <strong>{status.recoveryCodesLeft}</strong>
            {status.recoveryCodesLeft <= 3 ? ' — create new ones soon.' : '.'}
          </Alert>
          {mode === 'idle' ? (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Button type="button" variant="secondary" onClick={() => { setMode('regenerate'); setCode(''); setError(''); }}>New recovery codes</Button>
              <Button type="button" variant="danger" onClick={() => { setMode('disable'); setCode(''); setPassword(''); setError(''); }}>Turn off</Button>
            </div>
          ) : null}
          {mode === 'regenerate' ? (
            <form onSubmit={regenerate} style={{ display: 'grid', gap: 12 }}>
              <Input label="Code from your authenticator app" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required value={code} onChange={(e) => setCode(e.target.value.replace(/[^\d\s]/g, ''))} />
              <p style={{ margin: 0 }}>Your old recovery codes stop working.</p>
              <div style={{ display: 'flex', gap: 8 }}><Button type="submit" loading={busy}>Create new codes</Button><Button type="button" variant="ghost" onClick={() => setMode('idle')}>Cancel</Button></div>
            </form>
          ) : null}
          {mode === 'disable' ? (
            <form onSubmit={disable} style={{ display: 'grid', gap: 12 }}>
              <Input label="Password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
              <Input label="Code from the app (or a recovery code)" autoComplete="one-time-code" maxLength={12} required value={code} onChange={(e) => setCode(e.target.value)} />
              <div style={{ display: 'flex', gap: 8 }}><Button type="submit" variant="danger" loading={busy}>Turn off two-step sign-in</Button><Button type="button" variant="ghost" onClick={() => setMode('idle')}>Cancel</Button></div>
            </form>
          ) : null}
        </>
      ) : setup ? (
        <form onSubmit={confirm} style={{ display: 'grid', gap: 14 }}>
          <ol style={{ margin: 0, paddingLeft: 20, display: 'grid', gap: 6 }}>
            <li>Install an authenticator app on your phone.</li>
            <li>In the app, add an account and scan this code.</li>
            <li>Type the 6-digit code the app shows.</li>
          </ol>
          <div style={{ display: 'flex', gap: 20, alignItems: 'center', flexWrap: 'wrap' }}>
            {/* SVG generated by the Medora server from the otpauth link (no outside service). */}
            <div aria-label="QR code to scan" role="img" style={{ width: 220, height: 220, background: '#fff', border: '1px solid #d8dee4', borderRadius: 8, padding: 6 }} dangerouslySetInnerHTML={{ __html: setup.qrSvg }} />
            <div style={{ minWidth: 0, flex: '1 1 200px' }}>
              <p style={{ margin: '0 0 6px', color: '#4b5563' }}>Can't scan? Enter this key in the app:</p>
              <code style={{ display: 'block', wordBreak: 'break-all', fontSize: 15, letterSpacing: 1, padding: '8px 10px', background: '#f6f8f7', borderRadius: 6 }}>{setup.secret.replace(/(.{4})/g, '$1 ').trim()}</code>
            </div>
          </div>
          <Input label="6-digit code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required value={code} onChange={(e) => setCode(e.target.value.replace(/[^\d\s]/g, ''))} />
          <div style={{ display: 'flex', gap: 8 }}><Button type="submit" loading={busy}>Turn on</Button><Button type="button" variant="ghost" onClick={() => setSetup(null)}>Cancel</Button></div>
        </form>
      ) : (
        <div><Button type="button" loading={busy} onClick={() => void start()}>Set up two-step sign-in</Button></div>
      )}
    </section>
  );
}

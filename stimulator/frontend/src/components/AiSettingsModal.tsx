import { useState } from 'react';
import { api } from '../api';
import type { AiSettings, StaffRecord } from '../types';
import { ROLE_EMOJI } from './ui';

const MODEL_LABEL: Record<string, string> = {
  'claude-opus-5-5': 'Claude Opus 5.5 — smartest',
  'claude-sonnet-5-5': 'Claude Sonnet 5.5 — fast & capable',
  'claude-haiku-5-5': 'Claude Haiku 5.5 — fastest, cheapest',
};

export function AiSettingsModal({ ai, staff, onChange, onClose }: { ai: AiSettings; staff: StaffRecord[]; onChange: (a: AiSettings) => void; onClose: () => void }) {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const run = async (label: string, fn: () => Promise<AiSettings | void>, okText?: string) => {
    setBusy(label); setMsg(null);
    try { const r = await fn(); if (r) onChange(r); if (okText) setMsg({ ok: true, text: okText }); }
    catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
    setBusy(null);
  };
  const toggleAgent = (id: string) => {
    const disabled = ai.disabled_agents.includes(id) ? ai.disabled_agents.filter((x) => x !== id) : [...ai.disabled_agents, id];
    run('Saving…', () => api.updateAi({ disabled_agents: disabled }));
  };
  const everyone = [{ id: 'SA001', name: 'Super Admin', role: 'superadmin' }, ...staff];

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <div className="w-full max-w-2xl max-h-[90vh] overflow-auto rounded-2xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="bg-gradient-to-r from-violet-600 to-indigo-600 text-white px-5 py-4 rounded-t-2xl flex items-start">
          <div>
            <div className="text-lg font-semibold">🧠 AI agents</div>
            <div className="text-sm text-violet-100">Connect a Claude API key so hospital staff can think, talk and answer your questions.</div>
          </div>
          <button className="ml-auto text-white/80 hover:text-white text-xl" onClick={onClose}>✕</button>
        </div>
        <div className="p-5 space-y-5">
          <section className="space-y-2">
            <div className="flex items-center gap-2">
              <span className={`h-2.5 w-2.5 rounded-full ${ai.configured ? 'bg-green-500' : 'bg-slate-300'}`} />
              <b className="text-sm">{ai.configured ? `Connected (${ai.key_hint}${ai.key_source === 'environment' ? ', from environment' : ''})` : 'Not connected'}</b>
              {ai.configured && <button className="btn ml-auto" disabled={!!busy} onClick={() => run('Testing…', async () => { const r = await api.testAi(); setMsg({ ok: true, text: `Connection OK — ${r.model} replied "${r.reply}"` }); })}>Test connection</button>}
              {ai.key_source === 'settings' && <button className="btn btn-danger" disabled={!!busy} onClick={() => run('Removing…', () => api.updateAi({ clear_key: true }), 'Key removed.')}>Remove key</button>}
            </div>
            <label className="label">{ai.configured ? 'Replace API key' : 'Claude API key'}</label>
            <div className="flex gap-2">
              <input type="password" className="input mono" placeholder="sk-ant-…" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" />
              <button className="btn btn-primary" disabled={!key.trim() || !!busy}
                onClick={() => run('Checking key with Claude…', async () => { const r = await api.updateAi({ api_key: key.trim() }); setKey(''); return r; }, 'Key verified and saved. Your agents are now AI-powered.')}>
                Connect
              </button>
            </div>
            <p className="text-xs text-slate-500">The key is verified with a tiny test call, then stored only on this computer (<span className="mono">backend/ai_settings.json</span>, git-ignored). The browser never receives it back. Get a key at console.anthropic.com.</p>
          </section>

          <section className="grid grid-cols-2 gap-3">
            <label className="block"><span className="label">Model</span>
              <select className="input" value={ai.model} disabled={!!busy} onChange={(e) => run('Saving…', () => api.updateAi({ model: e.target.value }))}>
                {ai.models.map((m) => <option key={m} value={m}>{MODEL_LABEL[m] ?? m}</option>)}
              </select></label>
            <label className="flex items-center gap-2 mt-5 text-sm">
              <input type="checkbox" checked={ai.narration} disabled={!!busy} onChange={(e) => run('Saving…', () => api.updateAi({ narration: e.target.checked }))} />
              Agents talk during tests (AI speech bubbles)
            </label>
          </section>

          <section>
            <div className="label">Which agents have an AI brain</div>
            <div className="grid grid-cols-2 gap-1.5">
              {everyone.map((s) => {
                const on = !ai.disabled_agents.includes(s.id);
                return (
                  <button key={s.id} disabled={!!busy} onClick={() => toggleAgent(s.id)}
                    className={`flex items-center gap-2 rounded-lg border px-2 py-1.5 text-left text-sm transition ${on ? 'border-violet-300 bg-violet-50' : 'border-slate-200 bg-white opacity-60'}`}>
                    <span className="text-lg">{ROLE_EMOJI[s.role] ?? '🙂'}</span>
                    <span className="flex-1 truncate">{s.name}</span>
                    <span className={`text-[10px] font-bold rounded px-1.5 py-0.5 ${on ? 'bg-violet-600 text-white' : 'bg-slate-200 text-slate-500'}`}>{on ? 'AI ON' : 'OFF'}</span>
                  </button>
                );
              })}
            </div>
          </section>

          <p className="text-xs text-slate-500 bg-slate-50 rounded-lg p-2">
            AI only talks: agents chat with you, narrate what they're doing and explain failures. Every HMS operation and every PASS/FAIL
            is still executed and validated deterministically, never decided by the model.
          </p>
          {busy && <div className="text-sm text-indigo-700">{busy}</div>}
          {msg && <div className={`text-sm rounded-lg px-3 py-2 ${msg.ok ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-800'}`}>{msg.text}</div>}
        </div>
      </div>
    </div>
  );
}

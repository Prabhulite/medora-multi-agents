import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import type { AiSettings, AppConfig, ConversationLine, HospitalMapData } from '../types';
import type { WorldHook } from '../useWorld';
import { PhaserMap, type MapHandle } from '../game/PhaserMap';
import { useSceneBridge } from '../game/bridge';
import { ROOM_ICON } from '../game/IsoScene';
import { AgentDrawer } from '../components/AgentDrawer';
import { PatientFolder } from '../components/PatientFolder';
import { Badge, ROLE_EMOJI } from '../components/ui';

type Selection = { kind: 'agent'; id: string } | { kind: 'patient'; runId: string } | { kind: 'room'; id: string } | null;

function SendPatientForm({ onSent }: { onSent: (runId: string) => void }) {
  const [f, setF] = useState({ name: '', reason: '', age: '', mobile: '', address: '', gender: 'male' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof f, v: string) => setF((p) => ({ ...p, [k]: v }));
  const example = () => setF({ name: 'Ravi Kumar', reason: 'Fever and headache for 2 days', age: '45', mobile: '9876501234', address: '12, MG Road, Chennai', gender: 'male' });
  const send = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await api.sendPatient({ ...f, age: Number(f.age) });
      onSent(r.run_id);
      setF({ name: '', reason: '', age: '', mobile: '', address: '', gender: f.gender });
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };
  const valid = f.name.trim().length >= 2 && f.reason.trim().length >= 2 && f.age !== '' && f.mobile.trim().length >= 8 && f.address.trim().length >= 3;
  return (
    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (valid) send(); }}>
      <div className="flex items-center">
        <h2 className="font-bold text-base">🚑 Send a patient</h2>
        <button type="button" className="ml-auto text-xs text-blue-600 underline" onClick={example}>example</button>
      </div>
      <input className="input !text-base" placeholder="Patient name" value={f.name} onChange={(e) => set('name', e.target.value)} />
      <textarea className="input !text-base h-16" placeholder="Why did they come? e.g. fever and headache for 2 days" value={f.reason} onChange={(e) => set('reason', e.target.value)} />
      <div className="grid grid-cols-[80px_1fr] gap-2">
        <input className="input !text-base" type="number" min={0} max={150} placeholder="Age" value={f.age} onChange={(e) => set('age', e.target.value)} />
        <input className="input !text-base" placeholder="Mobile number" value={f.mobile} onChange={(e) => set('mobile', e.target.value)} />
      </div>
      <input className="input !text-base" placeholder="Address" value={f.address} onChange={(e) => set('address', e.target.value)} />
      <div className="flex items-center gap-1 text-sm">
        {(['male', 'female'] as const).map((g) => (
          <button type="button" key={g} onClick={() => set('gender', g)} className={`rounded-full px-3 py-1 border ${f.gender === g ? 'bg-slate-800 text-white border-slate-800' : 'border-slate-300'}`}>
            {g === 'male' ? '♂ Male' : '♀ Female'}
          </button>
        ))}
        <button className="btn btn-primary ml-auto !text-base !px-4" disabled={!valid || busy}>{busy ? 'Sending…' : 'Send in →'}</button>
      </div>
      {err && <div className="text-xs text-red-700 bg-red-50 rounded p-2">{err}</div>}
      <p className="text-[11px] text-slate-500">The hospital does the rest: reception registers them, the doctor examines and diagnoses, orders tests or medicines if needed, then pharmacy and billing.</p>
    </form>
  );
}

export function Hospital({ config, map, hook, ai, onAiChange }: { config: AppConfig; map: HospitalMapData; hook: WorldHook; ai: AiSettings; onAiChange: (a: AiSettings) => void }) {
  const { world, subscribe } = hook;
  const mapRef = useRef<MapHandle>(null);
  const { onReady } = useSceneBridge(mapRef, world, subscribe);
  const [sel, setSel] = useState<Selection>(null);
  const [following, setFollowing] = useState<string | null>(null);
  const [conversation, setConversation] = useState<ConversationLine[]>([]);
  const [busy, setBusy] = useState(false);
  const [autoCam, setAutoCam] = useState(true);
  const lastFocus = useRef<string | null>(null);

  // Auto camera: close-up on the patient currently being treated (or the Super Admin when the hospital is quiet).
  const camTarget = useMemo(() => {
    const running = [...(world?.journeys ?? [])].reverse().find((j) => j.status === 'running');
    const pendingHire = (world?.approvals ?? []).some((a) => a.status === 'pending');
    if (pendingHire) return 'SA001';
    return running?.patient_id ?? 'SA001';
  }, [world?.journeys, world?.approvals]);
  useEffect(() => {
    if (!autoCam || following) return;
    const scene = mapRef.current?.scene();
    if (!scene || !scene.hasSprite(camTarget)) { lastFocus.current = null; return; }
    if (lastFocus.current === camTarget) return;
    lastFocus.current = camTarget;
    scene.focus(camTarget);
  }, [autoCam, following, camTarget, world?.agents]);

  const journeys = useMemo(() => [...(world?.journeys ?? [])].reverse(), [world?.journeys]);
  const pending = (world?.approvals ?? []).filter((a) => a.status === 'pending');
  const selAgent = sel?.kind === 'agent' ? world?.agents.find((a) => a.id === sel.id) : undefined;
  const selJourney = sel?.kind === 'patient' ? world?.journeys.find((j) => j.run_id === sel.runId) : undefined;
  const staff = (world?.agents ?? []).filter((a) => !a.is_patient);

  useEffect(() => {
    if (sel?.kind !== 'patient') return;
    let alive = true;
    const load = () => api.run(sel.runId).then((r) => alive && setConversation(r.conversation)).catch(() => {});
    load();
    const t = setInterval(load, 2000);
    return () => { alive = false; clearInterval(t); };
  }, [sel]);

  const selectAgent = (id: string) => {
    const a = world?.agents.find((x) => x.id === id);
    if (a?.is_patient && a.run_id) setSel({ kind: 'patient', runId: a.run_id });
    else setSel({ kind: 'agent', id });
    mapRef.current?.scene()?.selectAgent(id);
  };
  const follow = (id: string | null) => {
    setFollowing(id);
    if (id) mapRef.current?.scene()?.follow(id);
    else { lastFocus.current = null; if (!autoCam) mapRef.current?.scene()?.follow(null); }
  };
  const close = () => { setSel(null); follow(null); mapRef.current?.scene()?.selectAgent(null); };

  if (!world) return <div className="p-8 text-slate-500">Connecting to the hospital…</div>;
  const feed = world.feed.filter((f) => f.kind !== 'api' && f.kind !== 'move').slice(-5);

  return (
    <div className="h-full grid grid-cols-[320px_1fr_420px] min-h-0">
      {/* ---------------- left: send patient + patients */}
      <aside className="flex flex-col min-h-0 border-r border-slate-200 bg-white/80 backdrop-blur">
        <div className="p-3 border-b border-slate-200"><SendPatientForm onSent={(runId) => setSel({ kind: 'patient', runId })} /></div>
        <div className="px-3 pt-3 pb-1 flex items-center"><h2 className="font-bold">🧑‍🤝‍🧑 Patients</h2><span className="ml-auto text-xs text-slate-500">{journeys.filter((j) => j.status === 'running').length} inside</span></div>
        <div className="flex-1 overflow-auto px-2 pb-2 space-y-1.5">
          {journeys.length === 0 && <div className="text-sm text-slate-500 p-3">No patients yet. Send one in — the Super Admin will ask you before hiring the staff they need.</div>}
          {journeys.map((j) => {
            const done = j.results.filter((r) => !['PENDING', 'RUNNING'].includes(r.status)).length;
            const active = sel?.kind === 'patient' && sel.runId === j.run_id;
            return (
              <button key={j.run_id} onClick={() => { setSel({ kind: 'patient', runId: j.run_id }); mapRef.current?.scene()?.selectAgent(j.patient_id); }}
                className={`w-full text-left rounded-xl border p-2.5 transition ${active ? 'border-rose-400 bg-rose-50 shadow' : 'border-slate-200 bg-white hover:shadow'}`}>
                <div className="flex items-center gap-2">
                  <span className="text-2xl">🤒</span>
                  <div className="flex-1 min-w-0"><div className="font-semibold truncate">{j.patient_name}</div><div className="text-xs text-slate-500 truncate">{j.symptoms}</div></div>
                  <Badge status={j.overall ?? j.status} />
                </div>
                <div className="mt-1.5 h-1.5 rounded bg-slate-100 overflow-hidden"><div className="h-full bg-gradient-to-r from-rose-400 to-pink-500" style={{ width: `${(done / Math.max(1, j.results.length)) * 100}%` }} /></div>
                <div className="flex text-[11px] text-slate-500 mt-1"><span>{j.results.find((r) => r.status === 'RUNNING')?.title ?? (j.status === 'running' ? 'waiting…' : 'finished')}</span><span className="ml-auto">📄 {j.documents.length}</span></div>
              </button>
            );
          })}
        </div>
      </aside>

      {/* ---------------- center: the hospital */}
      <section className="relative min-h-0 min-w-0">
        <PhaserMap ref={mapRef} map={map} onReady={() => { onReady(); lastFocus.current = null; setAutoCam((v) => v); }}
          onSelectAgent={selectAgent} onSelectRoom={(id) => setSel({ kind: 'room', id })}
          onUserPan={() => { setAutoCam(false); setFollowing(null); lastFocus.current = null; }} />
        {/* time controls */}
        <div className="absolute left-3 top-3 flex items-center gap-1 bg-white/95 rounded-xl shadow-lg px-2 py-1.5">
          <button className="btn !px-2" onClick={() => api.worldControl(world.paused ? 'resume' : 'pause')}>{world.paused ? '▶ Resume' : '⏸ Pause'}</button>
          {[1, 2, 5, 10].map((s) => <button key={s} className={`btn !px-2 ${world.speed === s ? '!bg-slate-800 !text-white' : ''}`} onClick={() => api.worldControl('speed', s)}>{s}×</button>)}
          <span className="mx-1 h-6 w-px bg-slate-200" />
          <button className={`btn !px-2 ${autoCam ? '!bg-blue-600 !text-white' : ''}`} title="Camera follows the patient being treated"
            onClick={() => { setAutoCam(true); setFollowing(null); lastFocus.current = null; }}>🎯 Auto camera</button>
          <button className="btn !px-2" title="See the whole hospital" onClick={() => { setAutoCam(false); setFollowing(null); mapRef.current?.scene()?.fitView(); }}>⤢ Whole hospital</button>
        </div>
        <div className="absolute right-3 top-3 flex gap-2 text-sm">
          <span className="bg-white/95 rounded-xl shadow px-3 py-1.5">👥 {staff.length} staff</span>
          <span className="bg-white/95 rounded-xl shadow px-3 py-1.5">🤒 {world.agents.filter((a) => a.is_patient).length} patients</span>
        </div>
        {/* approvals, front and centre */}
        {pending.length > 0 && (
          <div className="absolute left-1/2 -translate-x-1/2 top-16 w-[min(560px,90%)] space-y-2 z-10">
            {pending.slice(0, 3).map((a) => (
              <div key={a.id} className="rounded-2xl bg-white shadow-2xl border-2 border-amber-400 p-4 slide-in">
                <div className="flex items-start gap-3">
                  <span className="text-4xl">🛂</span>
                  <div className="flex-1">
                    <div className="text-xs font-bold text-amber-700 uppercase">Super Admin needs your approval</div>
                    <div className="text-lg font-bold">{a.title}</div>
                    {typeof a.details.why === 'string' && <div className="text-sm text-slate-600">{a.details.why}</div>}
                    {Array.isArray(a.details.hms_operations) && (
                      <div className="mono text-[11px] text-slate-500 mt-1">Will run in HMS: {(a.details.hms_operations as string[]).join(' → ')}</div>
                    )}
                    {Array.isArray(a.details.operations) && <div className="mono text-[11px] text-slate-500 mt-1">{(a.details.operations as string[]).join(' · ')}</div>}
                  </div>
                </div>
                <div className="flex justify-end gap-2 mt-3">
                  <button className="btn btn-danger !text-base" onClick={() => api.decide(a.id, false)}>✋ Deny</button>
                  <button className="btn btn-primary !text-base !px-5" onClick={() => api.decide(a.id, true)}>✅ Approve</button>
                </div>
              </div>
            ))}
          </div>
        )}
        {/* live ticker */}
        <div className="absolute left-3 right-3 bottom-3 bg-slate-900/85 text-white rounded-xl px-4 py-2 text-sm space-y-0.5 pointer-events-none">
          {feed.length === 0 ? <div className="text-slate-300">The hospital is quiet. Send a patient to begin.</div> : feed.map((f, i) => (
            <div key={i} className={`truncate ${f.kind === 'fail' ? 'text-red-300' : f.kind === 'pass' ? 'text-emerald-300' : f.kind === 'speech' ? 'text-violet-200' : f.kind === 'warn' ? 'text-amber-200' : ''}`}>
              <span className="text-slate-400 mr-2">{f.sim_clock}</span>{f.message}
            </div>
          ))}
        </div>
      </section>

      {/* ---------------- right: details */}
      <aside className="min-h-0 border-l border-slate-200 bg-white flex flex-col">
        {selAgent ? (
          <div className="h-full min-h-0 slide-in" key={selAgent.id}>
            <AgentDrawer agent={selAgent} ai={ai} onAiChange={onAiChange} following={following === selAgent.id} frame={hook.screens[selAgent.id]}
              onFollow={() => follow(following === selAgent.id ? null : selAgent.id)} onClose={close} />
          </div>
        ) : selJourney ? (
          <div className="h-full min-h-0 slide-in" key={selJourney.run_id}>
            <PatientFolder journey={selJourney} conversation={conversation} onClose={close} />
            {selJourney.status === 'running' && (
              <div className="p-2 border-t border-slate-200 flex gap-2 bg-white">
                <button className="btn flex-1" onClick={() => follow(following === selJourney.patient_id ? null : selJourney.patient_id)}>🎥 {following === selJourney.patient_id ? 'Stop following' : 'Follow patient'}</button>
                <button className="btn btn-danger" onClick={() => api.stopJourney(selJourney.run_id)}>⏹ Stop</button>
              </div>
            )}
          </div>
        ) : sel?.kind === 'room' ? (
          <div className="p-4 slide-in space-y-2">
            <div className="flex items-center"><h2 className="text-lg font-bold">{ROOM_ICON[sel.id]} {map.rooms.find((r) => r.id === sel.id)?.name}</h2><button className="ml-auto text-xl text-slate-400" onClick={close}>✕</button></div>
            {world.agents.filter((a) => a.room === sel.id).map((a) => (
              <button key={a.id} onClick={() => selectAgent(a.id)} className="w-full flex items-center gap-2 rounded-lg border border-slate-200 p-2 hover:bg-slate-50">
                <span className="text-2xl">{a.is_patient ? '🤒' : ROLE_EMOJI[a.role] ?? '🛡️'}</span><span className="flex-1 text-left">{a.name}</span><Badge status={a.status} />
              </button>
            ))}
            {!world.agents.some((a) => a.room === sel.id) && <div className="text-sm text-slate-500">Nobody here right now.</div>}
          </div>
        ) : (
          <div className="flex flex-col min-h-0 h-full">
            <div className="p-3 border-b border-slate-200">
              <h2 className="font-bold text-base">👥 Staff on shift</h2>
              <div className="text-xs text-slate-500">The hospital started empty. The Super Admin hires staff in the HMS — with your approval.</div>
            </div>
            <div className="flex-1 overflow-auto p-2 space-y-1.5">
              {staff.map((a) => (
                <button key={a.id} onClick={() => selectAgent(a.id)} className="w-full flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-2 text-left hover:shadow transition">
                  <span className={`h-12 w-12 rounded-2xl flex items-center justify-center text-2xl ${a.status === 'WORKING' ? 'animate-pulse' : ''}`}
                    style={{ background: a.color + '26', boxShadow: `inset 0 0 0 3px ${a.color}` }}>{a.role === 'superadmin' ? '🛡️' : ROLE_EMOJI[a.role] ?? '🙂'}</span>
                  <span className="flex-1 min-w-0">
                    <span className="block font-semibold truncate">{a.name}</span>
                    <span className="block text-xs text-slate-500 truncate">{a.current_task ?? (a.last_said ? `“${a.last_said}”` : a.department)}</span>
                  </span>
                  <span className="flex flex-col items-end gap-1"><Badge status={a.status} />{a.brain === 'ai' && <span className="text-[10px] font-bold text-violet-600">🧠 AI</span>}</span>
                </button>
              ))}
            </div>
            <div className="p-3 border-t border-slate-200 space-y-2 text-sm">
              <div className="font-semibold">Ask the Super Admin to hire</div>
              <div className="flex flex-wrap gap-1">
                {Object.entries(config.roles).map(([role, r]) => (
                  <button key={role} className="rounded-full border border-slate-300 px-2 py-0.5 text-xs hover:bg-slate-50" onClick={() => api.hire(role)}>{ROLE_EMOJI[role]} {r.label}</button>
                ))}
              </div>
              <label className="flex items-center gap-2"><input type="checkbox" checked={world.settings.auto_approve_hiring}
                onChange={(e) => api.worldSettings({ auto_approve_hiring: e.target.checked })} /> Auto-approve hiring (don't ask me)</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={world.settings.approve_hms_writes}
                onChange={(e) => api.worldSettings({ approve_hms_writes: e.target.checked })} /> Ask me before every HMS write</label>
              <button className="btn btn-danger w-full justify-center" disabled={busy} onClick={async () => {
                if (!confirm('Start from scratch? All staff are let go and only the Super Admin remains.' + (world.hms_mode === 'mock' ? ' The mock HMS data is wiped.' : ''))) return;
                setBusy(true); await api.resetWorld(); setSel(null); setBusy(false);
              }}>↺ Reset hospital (start from scratch)</button>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}

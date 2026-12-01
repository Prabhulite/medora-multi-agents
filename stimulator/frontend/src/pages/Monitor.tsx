import { useState } from 'react';
import type { Incident } from '../types';
import type { WorldHook } from '../useWorld';
import { ComputerMonitor } from '../components/ComputerMonitor';
import { navigate } from '../components/ui';

/** Control room: every staff member's live Medora screen, and every error they hit with a freeze-frame — so you can fix it. */
export function Monitor({ hook }: { hook: WorldHook }) {
  const { world, screens } = hook;
  const [big, setBig] = useState<string | null>(null);
  const [shot, setShot] = useState<Incident | null>(null);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const staff = (world?.agents ?? []).filter((a) => !a.is_patient);
  const incidents = [...(world?.incidents ?? [])].reverse();
  const openError = (agentId: string) => incidents.find((i) => i.agent_id === agentId && !dismissed.has(i.id));
  const bigAgent = staff.find((a) => a.id === big);

  return (
    <div className="h-full grid grid-cols-[1fr_400px] min-h-0 bg-gradient-to-b from-slate-800 to-slate-950">
      {/* ---------------- the computers */}
      <section className="flex flex-col min-h-0">
        <div className="px-5 py-3 text-white">
          <div className="font-bold text-lg">🖥️ Staff computers — live Medora screens</div>
          <div className="text-xs text-slate-400">
            {world?.ui_mode ? `Each agent signs in to Medora (${world.hms_ui_url}) with their own account and works on its real screens. Click a screen to enlarge.`
              : 'Screen mode is off — set HMS_UI_MODE=true in backend/.env to watch agents use Medora\'s screens.'}
          </div>
        </div>
        <div className="flex-1 overflow-auto px-5 pb-5">
          {staff.length <= 1 && <div className="text-slate-400 text-sm mb-4">Only the Super Admin is on site. Send a patient from the Hospital page — each new staff member gets their own computer.</div>}
          <div className="grid gap-6" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(460px, 1fr))' }}>
            {staff.map((a) => {
              const err = openError(a.id);
              return (
                <div key={a.id} className="relative">
                  <ComputerMonitor agent={a} frame={screens[a.id]} onOpen={() => setBig(a.id)} />
                  {err && (
                    <div className="absolute left-3 right-3 top-12 rounded-lg bg-red-600/95 text-white text-sm p-2 shadow-xl">
                      <div className="flex items-start gap-2">
                        <span className="text-lg">⚠️</span>
                        <div className="flex-1 min-w-0">
                          <div className="font-bold truncate">{err.step}</div>
                          <div className="text-xs line-clamp-3">{err.error}</div>
                        </div>
                        <button className="text-xs underline whitespace-nowrap" onClick={() => setShot(err)}>freeze-frame</button>
                        <button className="text-white/80" onClick={() => setDismissed((d) => new Set(d).add(err.id))}>✕</button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ---------------- errors to fix */}
      <aside className="min-h-0 flex flex-col bg-white">
        <div className="p-3 border-b border-slate-200">
          <div className="font-bold text-lg">⚠️ Errors to fix <span className="text-sm font-normal text-slate-500">({incidents.length})</span></div>
          <div className="text-xs text-slate-500">Every error an agent hit, with Medora's exact message and a freeze-frame of their screen at that moment.</div>
        </div>
        <div className="flex-1 overflow-auto p-2 space-y-2">
          {incidents.length === 0 && <div className="text-sm text-slate-500 p-4 text-center">No errors yet. 🎉</div>}
          {incidents.map((i) => (
            <div key={i.id} className="rounded-xl border border-red-200 bg-red-50/40 overflow-hidden">
              {i.image && (
                <button className="block w-full" onClick={() => setShot(i)}>
                  <img src={`data:image/jpeg;base64,${i.image}`} alt="screen at the error" className="w-full max-h-44 object-cover object-top border-b border-red-200" />
                </button>
              )}
              <div className="p-2.5 text-sm">
                <div className="flex items-center gap-2 text-xs text-slate-500"><span>{i.sim_clock}</span><b className="text-slate-800">{i.agent_name}</b>{i.patient && <span>· {i.patient}</span>}</div>
                <div className="font-semibold mt-0.5">{i.step}</div>
                <div className="text-red-800 text-[13px] mt-0.5 break-words">{i.error}</div>
                {i.url && <div className="mono text-[11px] text-slate-500 mt-1 truncate">{i.url.replace(/^https?:\/\//, '')}</div>}
                {i.run_id && <button className="text-xs text-blue-700 underline mt-1" onClick={() => navigate(`#/report/${i.run_id}`)}>Open test report →</button>}
              </div>
            </div>
          ))}
        </div>
      </aside>

      {bigAgent && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-6" onClick={() => setBig(null)}>
          <div className="w-full max-w-6xl" onClick={(e) => e.stopPropagation()}>
            <ComputerMonitor agent={bigAgent} frame={screens[bigAgent.id]} big />
            <div className="text-center mt-3"><button className="btn" onClick={() => setBig(null)}>Close</button></div>
          </div>
        </div>
      )}
      {shot && (
        <div className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-6" onClick={() => setShot(null)}>
          <div className="w-full max-w-6xl bg-white rounded-xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="bg-red-600 text-white p-3">
              <div className="font-bold">{shot.agent_name} — {shot.step}</div>
              <div className="text-sm">{shot.error}</div>
            </div>
            {shot.image ? <img src={`data:image/jpeg;base64,${shot.image}`} alt="freeze-frame" className="w-full" /> : <div className="p-6 text-slate-500">No screen captured (this step ran through the API).</div>}
            <div className="p-2 text-right"><button className="btn" onClick={() => setShot(null)}>Close</button></div>
          </div>
        </div>
      )}
    </div>
  );
}

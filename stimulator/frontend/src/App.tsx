import { useEffect, useState } from 'react';
import { api } from './api';
import type { AiSettings, AppConfig, HospitalMapData } from './types';
import { Library } from './pages/Library';
import { ScenarioEditor } from './pages/ScenarioEditor';
import { ReportView } from './pages/ReportView';
import { Compare } from './pages/Compare';
import { Hospital } from './pages/Hospital';
import { Monitor } from './pages/Monitor';
import { navigate } from './components/ui';
import { AiSettingsModal } from './components/AiSettingsModal';
import { useWorld } from './useWorld';

function useHash() {
  const [hash, setHash] = useState(location.hash || '#/');
  useEffect(() => {
    const on = () => setHash(location.hash || '#/');
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash;
}

export function App() {
  const hash = useHash();
  const hook = useWorld();
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [map, setMap] = useState<HospitalMapData | null>(null);
  const [ai, setAi] = useState<AiSettings | null>(null);
  const [showAi, setShowAi] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api.config(), api.map()]).then(([c, m]) => { setConfig(c); setMap(m); setAi(c.ai); }).catch((e) => setError(String(e)));
  }, []);
  // keep the role/staff list fresh as the Super Admin hires
  useEffect(() => { if (hook.world) api.config().then(setConfig).catch(() => {}); }, [hook.world?.staff.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const parts = hash.replace(/^#\/?/, '').split('/');
  const page0 = parts[0] || '';
  const pending = (hook.world?.approvals ?? []).filter((a) => a.status === 'pending').length;

  let page;
  if (!config || !map || !ai) {
    page = <div className="p-8 text-slate-500">{error ? `Cannot reach the simulator backend: ${error}` : 'Opening the hospital…'}</div>;
  } else if (page0 === 'monitor') {
    page = <Monitor hook={hook} />;
  } else if (page0 === 'scenarios') {
    page = <Library config={config} />;
  } else if (page0 === 'scenario') {
    page = <ScenarioEditor key={parts[1]} id={parts[1] === 'new' ? null : parts[1]} config={config} />;
  } else if (page0 === 'report') {
    page = <ReportView key={parts[1]} runId={parts[1]} />;
  } else if (page0 === 'compare') {
    page = <Compare a={parts[1]} b={parts[2]} />;
  } else {
    page = <Hospital config={config} map={map} hook={hook} ai={ai} onAiChange={setAi} />;
  }

  const tab = (label: string, target: string, active: boolean) => (
    <button className={`rounded-lg px-3 py-1.5 transition ${active ? 'bg-white/15 text-white' : 'text-slate-300 hover:text-white hover:bg-white/10'}`} onClick={() => navigate(target)}>{label}</button>
  );

  return (
    <div className="h-full flex flex-col">
      <header className="flex items-center gap-3 px-4 h-14 shrink-0 bg-gradient-to-r from-slate-950 via-indigo-950 to-slate-900 text-white shadow-lg">
        <button className="flex items-center gap-2" onClick={() => navigate('#/')}>
          <span className="h-9 w-9 rounded-xl bg-gradient-to-br from-sky-400 to-indigo-500 flex items-center justify-center text-lg shadow">🏥</span>
          <span className="text-left leading-tight"><span className="block font-semibold">Hospital Simulator</span><span className="block text-[11px] text-slate-400">live HMS test bench</span></span>
        </button>
        <nav className="flex gap-1 text-sm ml-4">
          {tab('🏥 Hospital', '#/', page0 === '')}
          {tab('📺 Monitor', '#/monitor', page0 === 'monitor')}
          {tab('📚 Scenarios & reports', '#/scenarios', ['scenarios', 'scenario', 'report', 'compare'].includes(page0))}
        </nav>
        <div className="ml-auto flex items-center gap-2 text-xs">
          {pending > 0 && (
            <button onClick={() => navigate('#/')} className="rounded-full bg-amber-500 px-3 py-1.5 font-bold animate-pulse">🛂 {pending} approval{pending > 1 ? 's' : ''} waiting</button>
          )}
          <span className={`h-2 w-2 rounded-full ${hook.connected ? 'bg-emerald-400' : 'bg-red-500'}`} title={hook.connected ? 'live' : 'reconnecting'} />
          {ai && (
            <button onClick={() => setShowAi(true)} className={`rounded-full px-3 py-1.5 font-semibold transition ${ai.configured ? 'bg-violet-500/90 hover:bg-violet-500' : 'bg-white/10 hover:bg-white/20 ring-1 ring-violet-400'}`}>
              🧠 {ai.configured ? 'AI key connected' : 'Shared AI key'}
            </button>
          )}
          {config && <span className={`rounded-full px-3 py-1.5 font-semibold ${config.hms_mode === 'mock' ? 'bg-emerald-600' : 'bg-orange-600'}`} title={config.hms_target}>
            {config.hms_mode === 'mock' ? '🧪 MOCK HMS' : '🔌 MEDORA HMS'}</span>}
        </div>
      </header>
      {config?.target_problem && <div className="bg-red-600 text-white text-sm px-4 py-1.5">HMS target not usable — patients cannot be sent: {config.target_problem}</div>}
      <main className="flex-1 min-h-0">{page}</main>
      {showAi && ai && config && <AiSettingsModal ai={ai} staff={config.staff} onChange={setAi} onClose={() => setShowAi(false)} />}
    </div>
  );
}

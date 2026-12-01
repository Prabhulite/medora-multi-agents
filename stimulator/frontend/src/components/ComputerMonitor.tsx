import type { AgentState, ScreenFrame } from '../types';
import { Badge, ROLE_EMOJI } from './ui';

/** A desktop monitor showing the agent's live Medora screen (streamed from their own browser). */
export function ComputerMonitor({ agent, frame, big = false, onOpen }: { agent: AgentState; frame?: ScreenFrame; big?: boolean; onOpen?: () => void }) {
  const path = frame?.url ? frame.url.replace(/^https?:\/\/[^/]+/, '') || '/' : '';
  const host = frame?.url ? (frame.url.match(/^https?:\/\/([^/]+)/)?.[1] ?? '') : '';
  const live = !!frame;
  return (
    <div className={`flex flex-col items-center ${onOpen ? 'cursor-pointer group' : ''}`} onClick={onOpen}>
      {/* bezel */}
      <div className={`w-full rounded-2xl bg-gradient-to-b from-slate-700 to-slate-900 p-2 shadow-2xl ring-1 ring-black/40 ${onOpen ? 'group-hover:ring-4 group-hover:ring-sky-400 transition' : ''}`}>
        <div className="flex items-center justify-center pb-1"><span className="h-1.5 w-1.5 rounded-full bg-slate-500" /></div>
        <div className="rounded-md overflow-hidden bg-white">
          {/* browser chrome */}
          <div className="flex items-center gap-2 bg-slate-100 border-b border-slate-200 px-2 py-1">
            <span className="flex gap-1"><i className="h-2 w-2 rounded-full bg-red-400" /><i className="h-2 w-2 rounded-full bg-amber-400" /><i className="h-2 w-2 rounded-full bg-green-400" /></span>
            <span className={`flex-1 truncate rounded bg-white border border-slate-200 px-2 ${big ? 'text-sm py-0.5' : 'text-[10px]'} text-slate-600 mono`}>
              🔒 {host || 'medora'}<b className="text-slate-900">{path}</b>
            </span>
            {live && <span className={`${big ? 'text-xs' : 'text-[9px]'} font-bold text-red-600 flex items-center gap-1`}><i className="h-1.5 w-1.5 rounded-full bg-red-600 animate-pulse" />LIVE</span>}
          </div>
          <div className="relative bg-slate-50" style={{ aspectRatio: '16 / 10' }}>
            {frame ? (
              <img src={`data:image/jpeg;base64,${frame.data}`} alt={`${agent.name}'s screen`} className="absolute inset-0 h-full w-full object-cover object-top" />
            ) : (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-br from-slate-800 to-slate-900 text-slate-300 text-center p-3">
                <div className={big ? 'text-6xl' : 'text-3xl'}>🖥️</div>
                <div className={`${big ? 'text-base' : 'text-xs'} mt-1`}>{agent.role === 'patient' ? 'Patients have no computer' : 'Screen off — waiting for work in Medora'}</div>
              </div>
            )}
          </div>
        </div>
      </div>
      {/* stand */}
      <div className="h-4 w-10 bg-gradient-to-b from-slate-600 to-slate-800" />
      <div className="h-2 w-32 rounded-t-lg bg-slate-700 shadow-lg" />
      {/* nameplate */}
      <div className="mt-2 w-full flex items-center gap-2 rounded-xl bg-white/95 border border-slate-200 px-3 py-1.5 shadow">
        <span className={big ? 'text-3xl' : 'text-xl'}>{agent.role === 'superadmin' ? '🛡️' : ROLE_EMOJI[agent.role] ?? '🙂'}</span>
        <div className="flex-1 min-w-0">
          <div className={`font-bold truncate ${big ? 'text-lg' : 'text-sm'}`}>{agent.name}</div>
          <div className={`truncate text-slate-500 ${big ? 'text-sm' : 'text-[11px]'}`}>{frame?.banner?.replace(/^[^—]+—\s*/, '') || agent.current_task || agent.department}</div>
        </div>
        <Badge status={agent.status} />
      </div>
    </div>
  );
}

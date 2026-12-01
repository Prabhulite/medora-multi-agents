import { useState } from 'react';
import type { ConversationLine, HmsDocument, JourneySummary } from '../types';
import { Badge, navigate } from './ui';

const PAPER: Record<string, string> = {
  invoice: 'from-amber-50 to-white border-amber-300', receipt: 'from-emerald-50 to-white border-emerald-300',
  prescription: 'from-sky-50 to-white border-sky-300', lab_report: 'from-teal-50 to-white border-teal-300',
  registration: 'from-indigo-50 to-white border-indigo-300', token: 'from-violet-50 to-white border-violet-300',
};

export function DocumentPaper({ doc, big = false }: { doc: HmsDocument; big?: boolean }) {
  const isBill = doc.type === 'invoice' || doc.type === 'receipt' || doc.type === 'dispense';
  const total = doc.fields['Total'] ?? doc.fields['Paid'] ?? doc.fields['Amount'];
  return (
    <div className={`rounded-xl border-2 bg-gradient-to-b ${PAPER[doc.type] ?? 'from-slate-50 to-white border-slate-300'} shadow-md ${big ? 'p-5' : 'p-3'}`}>
      <div className="flex items-start gap-2 border-b border-dashed border-slate-300 pb-2 mb-2">
        <span className={big ? 'text-4xl' : 'text-2xl'}>{doc.icon}</span>
        <div className="flex-1 min-w-0">
          <div className={`font-bold ${big ? 'text-xl' : 'text-sm'}`}>{doc.title}</div>
          <div className="text-[11px] text-slate-500">VRSI Hospital · issued by {doc.issued_by_name} · {new Date(doc.issued_at).toLocaleTimeString()}</div>
        </div>
        {doc.hms_ref && <span className="mono text-[11px] bg-white border border-slate-200 rounded px-1.5 py-0.5">{doc.hms_ref}</span>}
      </div>
      {Object.keys(doc.fields).length > 0 && (
        <dl className={`grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 ${big ? 'text-base' : 'text-xs'}`}>
          {Object.entries(doc.fields).filter(([k]) => !(isBill && (k === 'Total' || k === 'Paid'))).map(([k, v]) => (
            <div key={k} className="contents"><dt className="text-slate-500">{k}</dt><dd className="font-medium break-words">{v}</dd></div>
          ))}
        </dl>
      )}
      {doc.lines.length > 0 && (
        <ul className={`mt-2 space-y-0.5 ${big ? 'text-base' : 'text-xs'} ${isBill ? 'mono' : ''}`}>
          {doc.lines.map((l, i) => <li key={i} className="flex gap-2 border-b border-slate-100 py-0.5"><span className="text-slate-400">{i + 1}.</span><span className="flex-1">{l}</span></li>)}
        </ul>
      )}
      {isBill && total && (
        <div className={`mt-2 flex justify-between items-center rounded-lg px-3 py-1.5 ${doc.type === 'receipt' ? 'bg-emerald-600' : 'bg-amber-500'} text-white font-bold ${big ? 'text-xl' : 'text-sm'}`}>
          <span>{doc.type === 'receipt' ? 'PAID' : 'TOTAL'}</span><span>{total}</span>
        </div>
      )}
      <div className="mt-2 text-[10px] text-slate-400">Built from the HMS response — {doc.type === 'receipt' ? 'payment recorded in HMS' : 'synthetic test data'}</div>
    </div>
  );
}

export function PatientFolder({ journey, conversation, onClose }: { journey: JourneySummary; conversation: ConversationLine[]; onClose?: () => void }) {
  const [tab, setTab] = useState<'docs' | 'journey' | 'talk'>('docs');
  const [open, setOpen] = useState<HmsDocument | null>(null);
  const p = journey.profile;
  const bills = journey.documents.filter((d) => ['invoice', 'receipt', 'dispense'].includes(d.type));
  const done = journey.results.filter((r) => r.status !== 'PENDING' && r.status !== 'RUNNING').length;
  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="p-3 bg-gradient-to-r from-rose-500 to-pink-600 text-white">
        <div className="flex items-start gap-3">
          <div className="h-14 w-14 rounded-2xl bg-white/20 flex items-center justify-center text-3xl">🤒</div>
          <div className="flex-1 min-w-0">
            <div className="text-lg font-bold leading-tight">{journey.patient_name}</div>
            <div className="text-sm text-rose-100">{p.age}y · {p.gender} · {journey.patient_type}</div>
            <div className="text-sm mt-0.5">“{journey.symptoms}”</div>
          </div>
          {onClose && <button className="text-white/80 hover:text-white text-xl" onClick={onClose}>✕</button>}
        </div>
        <div className="grid grid-cols-2 gap-x-3 text-xs mt-2 text-rose-50">
          <div>📱 {String(p.phone)}</div><div className="truncate">🏠 {String(p.address)}</div>
          {journey.context.mrd && <div>🪪 UHID {journey.context.mrd}</div>}
          {journey.context.token && <div>🎫 Token {journey.context.token}</div>}
        </div>
        <div className="flex items-center gap-2 mt-2">
          <Badge status={journey.status} /> {journey.overall && <Badge status={journey.overall} />}
          <span className="text-xs">{done}/{journey.results.length} steps</span>
          <button className="ml-auto text-xs underline" onClick={() => navigate(`#/report/${journey.run_id}`)}>Full test report →</button>
        </div>
      </div>
      <div className="flex text-sm border-b border-slate-200">
        {([['docs', `📁 Documents (${journey.documents.length})`], ['journey', '🧭 Journey'], ['talk', '💬 Conversation']] as const).map(([k, l]) => (
          <button key={k} className={`flex-1 py-2 font-medium ${tab === k ? 'border-b-2 border-rose-600 text-rose-700' : 'text-slate-500'}`} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>
      <div className="flex-1 overflow-auto p-3 min-h-0 bg-slate-50/70">
        {tab === 'docs' && (journey.documents.length === 0 ? (
          <div className="text-center text-sm text-slate-500 py-8">No documents yet — the patient receives each paper as staff complete their work.</div>
        ) : (
          <div className="space-y-3">
            {bills.length > 0 && <div className="text-xs font-bold text-amber-700 uppercase tracking-wide">💰 Bills & payments</div>}
            {bills.map((d) => <button key={d.id} className="block w-full text-left" onClick={() => setOpen(d)}><DocumentPaper doc={d} /></button>)}
            <div className="text-xs font-bold text-slate-600 uppercase tracking-wide pt-1">📄 Medical documents</div>
            {journey.documents.filter((d) => !bills.includes(d)).map((d) => (
              <button key={d.id} className="block w-full text-left" onClick={() => setOpen(d)}><DocumentPaper doc={d} /></button>
            ))}
          </div>
        ))}
        {tab === 'journey' && (
          <ol className="space-y-1.5">
            {journey.results.map((r) => (
              <li key={r.step_id} className={`flex items-center gap-2 rounded-lg px-2 py-1.5 bg-white border ${journey.current_step === r.step_id ? 'border-blue-400 shadow' : 'border-slate-200'}`}>
                <span className="mono text-xs text-slate-400 w-8">{r.step_id}</span>
                <span className="flex-1 text-sm">{r.title}</span>
                <span className="text-xs text-slate-500">{r.agent_id.startsWith('@') ? '' : r.agent_id}</span>
                <Badge status={r.status} />
              </li>
            ))}
          </ol>
        )}
        {tab === 'talk' && (
          <div className="space-y-1.5">
            {conversation.length === 0 && <div className="text-center text-sm text-slate-500 py-8">Nothing said yet.</div>}
            {conversation.map((c, i) => {
              const mine = c.speaker_id === journey.patient_id;
              return (
                <div key={i} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                  <div className={`max-w-[85%] rounded-2xl px-3 py-1.5 text-sm shadow-sm ${mine ? 'bg-rose-500 text-white rounded-br-sm' : 'bg-white border border-slate-200 rounded-bl-sm'}`}>
                    <div className={`text-[10px] font-bold ${mine ? 'text-rose-100' : 'text-slate-500'}`}>{c.speaker_name} · {c.sim_clock}{c.ai ? ' · ✨AI' : ''}</div>
                    {c.text}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
      {open && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-6" onClick={() => setOpen(null)}>
          <div className="w-full max-w-lg" onClick={(e) => e.stopPropagation()}>
            <DocumentPaper doc={open} big />
            <div className="text-center mt-3 flex justify-center gap-2">
              <button className="btn" onClick={() => window.print()}>🖨 Print</button>
              <button className="btn btn-primary" onClick={() => setOpen(null)}>Close</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

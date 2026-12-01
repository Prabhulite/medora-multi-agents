import type { ReactNode } from 'react';

const STATUS_STYLE: Record<string, string> = {
  PASS: 'bg-green-100 text-green-800 border-green-300',
  FAIL: 'bg-red-100 text-red-800 border-red-300',
  BLOCKED: 'bg-amber-100 text-amber-800 border-amber-300',
  SKIPPED: 'bg-slate-100 text-slate-600 border-slate-300',
  PENDING: 'bg-slate-50 text-slate-500 border-slate-200',
  RUNNING: 'bg-blue-100 text-blue-800 border-blue-300 animate-pulse',
  'PARTIAL PASS': 'bg-amber-100 text-amber-800 border-amber-300',
  INCOMPLETE: 'bg-slate-100 text-slate-600 border-slate-300',
  AVAILABLE: 'bg-green-50 text-green-700 border-green-200',
  BUSY: 'bg-amber-50 text-amber-700 border-amber-200',
  WALKING: 'bg-blue-50 text-blue-700 border-blue-200',
  WORKING: 'bg-purple-50 text-purple-700 border-purple-200',
  WAITING: 'bg-slate-50 text-slate-600 border-slate-200',
  COMPLETED: 'bg-teal-50 text-teal-700 border-teal-200',
  ERROR: 'bg-red-50 text-red-700 border-red-200',
  OFFLINE: 'bg-slate-50 text-slate-400 border-slate-200',
  running: 'bg-blue-100 text-blue-800 border-blue-300',
  paused: 'bg-amber-100 text-amber-800 border-amber-300',
  completed: 'bg-green-100 text-green-800 border-green-300',
  stopped: 'bg-slate-100 text-slate-700 border-slate-300',
  error: 'bg-red-100 text-red-800 border-red-300',
};

export const ROLE_EMOJI: Record<string, string> = {
  receptionist: '💁', doctor: '🩺', emergency: '🚑', nurse: '💉', lab: '🧪', radiology: '☢️', pharmacist: '💊', billing: '💳', ward: '🛏️', patient: '🤒',
};

export function Badge({ status, className = '' }: { status: string | null | undefined; className?: string }) {
  if (!status) return null;
  return <span className={`inline-block rounded border px-1.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${STATUS_STYLE[status] ?? 'bg-slate-100 border-slate-300'} ${className}`}>{status}</span>;
}

export function Panel({ title, right, children, className = '' }: { title: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card flex flex-col min-h-0 ${className}`}>
      <header className="flex items-center justify-between px-3 py-2 border-b border-slate-200">
        <h2 className="text-sm font-semibold text-slate-700">{title}</h2>
        {right}
      </header>
      <div className="min-h-0 flex-1 overflow-auto">{children}</div>
    </section>
  );
}

export function navigate(hash: string) { location.hash = hash; }

export function fmtTime(iso: string | null | undefined) {
  if (!iso) return '—';
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleString();
}

export function JsonBlock({ value }: { value: unknown }) {
  return <pre className="mono text-[11px] bg-slate-900 text-slate-100 rounded p-2 overflow-auto max-h-64 whitespace-pre-wrap break-all">{JSON.stringify(value, null, 2)}</pre>;
}

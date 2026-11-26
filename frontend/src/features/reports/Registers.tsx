import { useEffect, useState } from 'react';
import { PrintDocument, PrintLetterhead, formatPrintDate, printThen } from '../../components/print/PrintDocument';
import { getErrorMessage } from '../../lib/api';
import { useLetterhead } from '../../lib/hospital';
import { inpatientApi, type Admission } from '../inpatient/inpatient.api';
import { surgeryApi, type SurgeryCase } from '../surgery/surgery.api';
import './Registers.css';

const dt = (v?: string | null) => (v ? formatPrintDate(v, true) : '—');
const day = (v?: string | null) => (v ? String(v).slice(0, 10) : '');
const inPeriod = (v: string | null | undefined, from: string, to: string) => { const d = day(v); return Boolean(d) && d >= from && d <= to; };
const patientOf = (c: SurgeryCase) => [c.patient.firstName, c.patient.middleName, c.patient.lastName].filter(Boolean).join(' ');

/** Prints the register on the hospital letterhead, then takes it off the page when the print dialog closes. */
function usePrint() {
  const [printing, setPrinting] = useState(false);
  const letterhead = useLetterhead();
  useEffect(() => {
    if (!printing) return;
    const timer = window.setTimeout(() => printThen(() => setPrinting(false)), letterhead ? 150 : 2500);
    return () => window.clearTimeout(timer);
  }, [printing, letterhead]);
  return { printing, start: () => setPrinting(true), letterhead };
}

/** OT register: every surgery in the period with theatre, surgeon, anaesthesia, times, outcome and implants. */
export function OtRegister({ from, to }: { from: string; to: string }) {
  const [rows, setRows] = useState<SurgeryCase[] | null>(null);
  const [error, setError] = useState('');
  const { printing, start, letterhead } = usePrint();
  useEffect(() => { surgeryApi.cases().then(setRows).catch((e) => setError(getErrorMessage(e, 'Unable to load surgeries'))); }, []);
  const list = (rows ?? []).filter((c) => inPeriod(c.startedAt || c.plannedStart, from, to)).sort((a, b) => String(a.startedAt || a.plannedStart).localeCompare(String(b.startedAt || b.plannedStart)));
  const table = <table className="register-table"><thead><tr><th>#</th><th>Case</th><th>Patient</th><th>Procedure</th><th>Theatre</th><th>Surgeon</th><th>Anaesthesia</th><th>Start</th><th>End</th><th>Status / outcome</th><th>Implants</th></tr></thead>
    <tbody>{list.map((c, i) => <tr key={c.id}><td>{i + 1}</td><td>{c.caseNumber}</td><td>{patientOf(c)}<br /><small>UHID {c.patient.mrdNumber}</small></td><td>{c.procedure}</td><td>{c.room?.name ?? '—'}</td><td>{c.surgeon?.name ?? '—'}</td><td>{c.anaesthesiaType || '—'}</td><td>{dt(c.startedAt)}</td><td>{dt(c.completedAt)}</td><td>{c.status === 'cancelled' ? `Cancelled: ${c.cancelReason ?? ''}` : c.status === 'completed' ? (c.outcomeNote || 'Completed') : c.status.replace('_', ' ')}</td><td>{c.implants || '—'}</td></tr>)}
      {!list.length ? <tr><td colSpan={11}>No surgeries in this period.</td></tr> : null}</tbody></table>;
  return <section>
    <div className="reports-section-head"><h2>OT register</h2><span>{from === to ? from : `${from} to ${to}`} · {list.length} case{list.length === 1 ? '' : 's'}</span><button type="button" className="reports-btn is-primary" disabled={!rows} onClick={start}>Print register</button></div>
    {error ? <p className="reports-error">{error}</p> : rows === null ? <p>Loading…</p> : table}
    {printing ? <PrintDocument><article className="print-sheet register-print"><PrintLetterhead letterhead={letterhead} title="Operation Theatre Register" /><p className="register-period">Period: {from === to ? formatPrintDate(from) : `${formatPrintDate(from)} to ${formatPrintDate(to)}`} · {list.length} case(s)</p>{table}<footer className="print-footer"><span>{letterhead?.hospitalName}</span><span>Printed {formatPrintDate(new Date(), true)}</span></footer></article></PrintDocument> : null}
  </section>;
}

/** Admission & discharge register: admissions and discharges in the period, with ward, doctor, diagnosis and stay. */
export function AdmissionRegister({ from, to }: { from: string; to: string }) {
  const [rows, setRows] = useState<Admission[] | null>(null);
  const [error, setError] = useState('');
  const { printing, start, letterhead } = usePrint();
  useEffect(() => { inpatientApi.listAdmissions().then(setRows).catch((e) => setError(getErrorMessage(e, 'Unable to load admissions'))); }, []);
  const list = (rows ?? []).filter((a) => inPeriod(a.admittedAt, from, to) || inPeriod(a.dischargedAt, from, to)).sort((a, b) => String(a.admittedAt).localeCompare(String(b.admittedAt)));
  const admitted = list.filter((a) => inPeriod(a.admittedAt, from, to)).length;
  const discharged = list.filter((a) => inPeriod(a.dischargedAt, from, to)).length;
  const stay = (a: Admission) => { const end = a.dischargedAt ? new Date(a.dischargedAt) : new Date(); const d = Math.max(1, Math.ceil((end.getTime() - new Date(a.admittedAt).getTime()) / 86400000)); return `${d} day${d === 1 ? '' : 's'}${a.dischargedAt ? '' : ' (in ward)'}`; };
  const table = <table className="register-table"><thead><tr><th>#</th><th>IP no</th><th>Patient</th><th>Ward / bed</th><th>Doctor</th><th>Type</th><th>Admitted</th><th>Discharged</th><th>Stay</th><th>Diagnosis</th></tr></thead>
    <tbody>{list.map((a, i) => <tr key={a.id}><td>{i + 1}</td><td>{a.admissionNumber}</td><td>{a.patientName}<br /><small>UHID {a.patientMrdNumber}</small></td><td>{a.wardName} / {a.bedNumber}</td><td>{a.attendingDoctor || '—'}</td><td>{a.admissionType.replace('_', ' ')}</td><td>{dt(a.admittedAt)}</td><td>{dt(a.dischargedAt)}</td><td>{stay(a)}</td><td>{a.dischargeDiagnosis || a.diagnosis || '—'}</td></tr>)}
      {!list.length ? <tr><td colSpan={10}>No admissions or discharges in this period.</td></tr> : null}</tbody></table>;
  return <section>
    <div className="reports-section-head"><h2>Admission &amp; discharge register</h2><span>{admitted} admitted · {discharged} discharged</span><button type="button" className="reports-btn is-primary" disabled={!rows} onClick={start}>Print register</button></div>
    {error ? <p className="reports-error">{error}</p> : rows === null ? <p>Loading…</p> : table}
    {printing ? <PrintDocument><article className="print-sheet register-print"><PrintLetterhead letterhead={letterhead} title="Admission & Discharge Register" /><p className="register-period">Period: {from === to ? formatPrintDate(from) : `${formatPrintDate(from)} to ${formatPrintDate(to)}`} · {admitted} admitted, {discharged} discharged</p>{table}<footer className="print-footer"><span>{letterhead?.hospitalName}</span><span>Printed {formatPrintDate(new Date(), true)}</span></footer></article></PrintDocument> : null}
  </section>;
}

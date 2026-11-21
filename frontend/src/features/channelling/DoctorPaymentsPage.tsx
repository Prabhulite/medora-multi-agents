import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { PageHeader } from '../../components/ui/PageHeader';
import { getErrorMessage } from '../../lib/api';
import { hasPermission } from '../../lib/permissions';
import { useAuth } from '../auth/AuthContext';
import { channellingApi, inr, PAYMENT_METHODS, todayIso, type ChannelDoctor, type FeeEntry, type FeeReport, type Payout } from './channelling.api';
import './Channelling.css';

export function DoctorPaymentsPage() {
  const { user } = useAuth();
  const canPay = hasPermission(user, 'doctor_payments.pay');
  const [doctors, setDoctors] = useState<ChannelDoctor[]>([]);
  const [entries, setEntries] = useState<FeeEntry[]>([]);
  const [payouts, setPayouts] = useState<Payout[]>([]);
  const [report, setReport] = useState<FeeReport | null>(null);
  const [doctorId, setDoctorId] = useState('');
  const [selected, setSelected] = useState<number[]>([]);
  const [method, setMethod] = useState('bank_transfer');
  const [reference, setReference] = useState('');
  const [from, setFrom] = useState(todayIso().slice(0, 8) + '01');
  const [to, setTo] = useState(todayIso());
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const total = useMemo(() => entries.filter(e => selected.includes(e.id)).reduce((sum, e) => sum + e.amount, 0), [entries, selected]);
  const load = async () => {
    setError('');
    try {
      const filter = doctorId ? { doctorId: Number(doctorId) } : {};
      const [d, e, p, r] = await Promise.all([channellingApi.doctors(), channellingApi.feeEntries({ status: 'due', ...filter }), channellingApi.payouts({ from, to, ...filter }), channellingApi.feeReport({ from, to, ...filter })]);
      setDoctors(d); setEntries(e); setPayouts(p); setReport(r);
      setSelected(previous => previous.filter(id => e.some(row => row.id === id)));
    } catch (e) { setError(getErrorMessage(e, 'Unable to load doctor payments')); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);
  const run = async (work: () => Promise<unknown>, message: string) => {
    setBusy(true); setError(''); setNotice('');
    try { await work(); setNotice(message); await load(); }
    catch (e) { setError(getErrorMessage(e, 'Action failed')); }
    finally { setBusy(false); }
  };
  const createPayout = (event: FormEvent) => {
    event.preventDefault();
    if (!doctorId || !selected.length) { setError('Select one doctor and at least one due fee.'); return; }
    if (!window.confirm(`Pay ${inr.format(total)} for ${selected.length} fee entries?`)) return;
    void run(async () => { await channellingApi.createPayout({ doctorId: Number(doctorId), entryIds: selected, payoutDate: todayIso(), paymentMethod: method, paymentReference: reference || null }); setSelected([]); setReference(''); }, 'Payout recorded.');
  };
  const toggle = (id: number) => setSelected(previous => previous.includes(id) ? previous.filter(v => v !== id) : [...previous, id]);
  const cancel = (payout: Payout) => {
    const reason = window.prompt(`Reason for cancelling ${payout.payoutNumber}`)?.trim();
    if (reason && reason.length >= 3 && window.confirm(`Cancel ${payout.payoutNumber} and return its entries to due?`)) void run(() => channellingApi.cancelPayout(payout.id, reason), 'Payout cancelled; fee entries are due again.');
  };
  return <div className="chn-page"><PageHeader title="Doctor payments" subtitle="Settle professional fees and review payouts." actions={<Button onClick={() => window.print()}>Print report</Button>} />
    {error && <Alert tone="error">{error}</Alert>}{notice && <Alert tone="success">{notice}</Alert>}
    <div className="chn-card chn-noprint"><label>Doctor <select value={doctorId} onChange={e => { setDoctorId(e.target.value); setSelected([]); }}><option value="">All doctors</option>{doctors.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label> <label>From <input type="date" value={from} onChange={e => setFrom(e.target.value)} /></label> <label>To <input type="date" min={from} value={to} onChange={e => setTo(e.target.value)} /></label> <Button size="sm" onClick={() => void load()}>Refresh</Button></div>
    {loading ? <p>Loading doctor payments…</p> : <div className="chn-layout">
      <section className="chn-card"><h2>Fees due</h2>{entries.length === 0 ? <p>No fees currently due.</p> : <table><thead><tr>{canPay && <th>Select</th>}<th>Doctor</th><th>Source</th><th>Service date</th><th>Reference</th><th>Amount</th></tr></thead><tbody>{entries.map(e => <tr key={e.id}>{canPay && <td><input type="checkbox" aria-label={`Select fee ${e.reference}`} checked={selected.includes(e.id)} disabled={!doctorId || e.doctorId !== Number(doctorId)} onChange={() => toggle(e.id)} /></td>}<td>{e.doctorName || e.doctorId}</td><td>{e.source}</td><td>{e.serviceDate}</td><td>{e.reference}</td><td>{inr.format(e.amount)}</td></tr>)}</tbody></table>}
        {canPay && <form onSubmit={createPayout} className="chn-payment-form"><h3>Create payout</h3><p>{selected.length} selected · {inr.format(total)}</p><label>Method <select value={method} onChange={e => setMethod(e.target.value)}>{PAYMENT_METHODS.map(m => <option key={m} value={m}>{m.replace('_', ' ')}</option>)}</select></label><label> Reference <input value={reference} maxLength={80} onChange={e => setReference(e.target.value)} /></label> <Button type="submit" disabled={busy || !doctorId || selected.length === 0}>Record payout</Button></form>}</section>
      <section className="chn-card"><h2>Period report</h2>{report ? <><p>{report.from} to {report.to}</p><p>Accrued: <strong>{inr.format(report.totals.accrued)}</strong></p><p>Paid in period: <strong>{inr.format(report.totals.paidInPeriod)}</strong></p><p>Outstanding: <strong>{inr.format(report.totals.outstandingNow)}</strong></p><table><thead><tr><th>Doctor</th><th>Due</th><th>Paid</th></tr></thead><tbody>{report.doctors.map(d => <tr key={d.doctorId}><td>{d.doctorName || d.doctorId}</td><td>{inr.format(d.outstandingNow)}</td><td>{inr.format(d.paidInPeriod)}</td></tr>)}</tbody></table></> : <p>No report data.</p>}
        <h2>Payouts</h2>{payouts.length === 0 ? <p>No payouts in this period.</p> : <table><thead><tr><th>Number</th><th>Doctor</th><th>Date</th><th>Amount</th><th>Status</th><th className="chn-noprint"></th></tr></thead><tbody>{payouts.map(p => <tr key={p.id}><td>{p.payoutNumber}</td><td>{p.doctorName || p.doctorId}</td><td>{p.payoutDate}</td><td>{inr.format(p.totalAmount)}</td><td>{p.status}</td><td className="chn-noprint">{canPay && p.status === 'paid' && <Button size="sm" variant="danger" disabled={busy} onClick={() => cancel(p)}>Cancel</Button>}</td></tr>)}</tbody></table>}</section>
    </div>}</div>;
}
export default DoctorPaymentsPage;

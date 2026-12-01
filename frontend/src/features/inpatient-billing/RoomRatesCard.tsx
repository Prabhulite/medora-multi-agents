import { useEffect, useState, type FormEvent } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { getErrorMessage } from '../../lib/api';
import { inpatientApi, type RoomTariff } from './inpatient-billing.api';

const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const yearStart = () => `${new Date().getFullYear()}-01-01`;

/**
 * Daily room rent per ward (e.g. ICU, General ward) or per bed. "Post room charges" on a patient's bill then
 * adds one line per day of stay at the rate of the bed they were in that day, including after bed transfers.
 */
export function RoomRatesCard({ canManage }: { canManage: boolean }) {
  const [wards, setWards] = useState<Array<{ id: number; name: string; beds: Array<{ id: number; number: string }> }>>([]);
  const [tariffs, setTariffs] = useState<RoomTariff[]>([]);
  const [form, setForm] = useState({ wardId: '', bedId: '', dailyRate: '', effectiveFrom: yearStart() });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const [w, t] = await Promise.all([inpatientApi.wards(), inpatientApi.tariffs()]);
    setWards(w); setTariffs(t);
  };
  useEffect(() => { void load().catch((e) => setError(getErrorMessage(e, 'Unable to load room rates'))); }, []);

  const ward = wards.find((w) => String(w.id) === form.wardId);
  const save = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      await inpatientApi.createTariff({ wardId: Number(form.wardId), bedId: form.bedId ? Number(form.bedId) : null, dailyRate: Number(form.dailyRate), effectiveFrom: form.effectiveFrom });
      setNotice(`Daily rate saved for ${ward?.name ?? 'ward'}${form.bedId ? ` bed ${ward?.beds.find((b) => String(b.id) === form.bedId)?.number}` : ''}. Use "Post room charges" on each bill to apply it.`);
      setForm({ wardId: '', bedId: '', dailyRate: '', effectiveFrom: yearStart() });
      await load();
    } catch (e) { setError(getErrorMessage(e, 'Unable to save the rate')); } finally { setBusy(false); }
  };
  const stop = async (tariff: RoomTariff) => {
    if (!window.confirm(`Stop the ${money.format(tariff.dailyRate)}/day rate for ${tariff.wardName}${tariff.bedNumber ? ` bed ${tariff.bedNumber}` : ''}?`)) return;
    setError('');
    try { await inpatientApi.updateTariff(tariff.id, { isActive: false }); await load(); } catch (e) { setError(getErrorMessage(e, 'Unable to stop the rate')); }
  };

  return <section className="ipb-card ipb-rates">
    <h2>Room rates (per day)</h2>
    <p className="ipb-muted">Set the daily rent for each ward, for example ICU ₹5,000 and General ward ₹1,500. A rate for a single bed overrides its ward's rate.</p>
    {error ? <Alert tone="error">{error}</Alert> : null}
    {notice ? <Alert tone="success">{notice}</Alert> : null}
    {canManage ? <form className="ipb-form" onSubmit={(e) => void save(e)}>
      <label>Ward<select required value={form.wardId} onChange={(e) => setForm({ ...form, wardId: e.target.value, bedId: '' })}><option value="">Select ward</option>{wards.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
      <label>Bed<select value={form.bedId} onChange={(e) => setForm({ ...form, bedId: e.target.value })} disabled={!ward}><option value="">All beds in this ward</option>{ward?.beds.map((b) => <option key={b.id} value={b.id}>Bed {b.number}</option>)}</select></label>
      <label>Rate per day (₹)<input required type="number" min="1" step="0.01" value={form.dailyRate} onChange={(e) => setForm({ ...form, dailyRate: e.target.value })} /></label>
      <label>Applies from<input required type="date" value={form.effectiveFrom} onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })} /></label>
      <Button type="submit" disabled={busy}>Save rate</Button>
    </form> : null}
    {tariffs.length === 0 ? <p className="ipb-muted">No room rates yet. Room rent cannot be charged until a rate is set.</p> : <table>
      <thead><tr><th>Ward</th><th>Bed</th><th>Per day</th><th>From</th><th /></tr></thead>
      <tbody>{tariffs.map((t) => <tr key={t.id}><td>{t.wardName}</td><td>{t.bedNumber ?? 'All beds'}</td><td>{money.format(t.dailyRate)}</td><td>{t.effectiveFrom}</td><td>{canManage ? <Button size="sm" variant="ghost" onClick={() => void stop(t)}>Stop</Button> : null}</td></tr>)}</tbody>
    </table>}
  </section>;
}

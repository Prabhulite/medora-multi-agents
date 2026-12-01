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
  const blank = { wardId: '', bedId: '', dailyRate: '', gstRate: '0', effectiveFrom: yearStart(), nursingRate: '', housekeepingRate: '', admissionFee: '' };
  const [form, setForm] = useState(blank);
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
      await inpatientApi.createTariff({ wardId: Number(form.wardId), bedId: form.bedId ? Number(form.bedId) : null, dailyRate: Number(form.dailyRate), gstRate: Number(form.gstRate) || null, effectiveFrom: form.effectiveFrom, nursingRate: Number(form.nursingRate) || null, housekeepingRate: Number(form.housekeepingRate) || null, admissionFee: Number(form.admissionFee) || null });
      setNotice(`Daily rate saved for ${ward?.name ?? 'ward'}${form.bedId ? ` bed ${ward?.beds.find((b) => String(b.id) === form.bedId)?.number}` : ''}. Use "Post room charges" on each bill to apply it.`);
      setForm(blank);
      await load();
    } catch (e) { setError(getErrorMessage(e, 'Unable to save the rate')); } finally { setBusy(false); }
  };
  const stop = async (tariff: RoomTariff) => {
    if (!window.confirm(`Stop the ${money.format(tariff.dailyRate)}/day rate for ${tariff.wardName}${tariff.bedNumber ? ` bed ${tariff.bedNumber}` : ''}?`)) return;
    setError('');
    try { await inpatientApi.updateTariff(tariff.id, { isActive: false }); await load(); } catch (e) { setError(getErrorMessage(e, 'Unable to stop the rate')); }
  };

  return <section className="ipb-card ipb-rates">
    <h2>Ward rates (per day)</h2>
    <p className="ipb-muted">Set the daily rent for each ward, for example ICU ₹5,000 and General ward ₹1,500. A rate for a single bed overrides its ward's rate. Room rent is GST-exempt, except non-ICU rooms above ₹5,000 a day (5%). Nursing and housekeeping per day and the one-time admission charge are optional; when set, they are added with room rent on every bill.</p>
    {error ? <Alert tone="error">{error}</Alert> : null}
    {notice ? <Alert tone="success">{notice}</Alert> : null}
    {canManage ? <form className="ipb-form" onSubmit={(e) => void save(e)}>
      <label>Ward<select required value={form.wardId} onChange={(e) => setForm({ ...form, wardId: e.target.value, bedId: '' })}><option value="">Select ward</option>{wards.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
      <label>Bed<select value={form.bedId} onChange={(e) => setForm({ ...form, bedId: e.target.value })} disabled={!ward}><option value="">All beds in this ward</option>{ward?.beds.map((b) => <option key={b.id} value={b.id}>Bed {b.number}</option>)}</select></label>
      <label>Rate per day (₹)<input required type="number" min="1" step="0.01" value={form.dailyRate} onChange={(e) => setForm({ ...form, dailyRate: e.target.value })} /></label>
      <label>GST %<select value={form.gstRate} onChange={(e) => setForm({ ...form, gstRate: e.target.value })}><option value="0">0% (exempt)</option><option value="5">5% (non-ICU room above ₹5,000/day)</option></select></label>
      <label>Nursing per day (₹)<input type="number" min="0" step="0.01" placeholder="Optional" value={form.nursingRate} onChange={(e) => setForm({ ...form, nursingRate: e.target.value })} /></label>
      <label>Housekeeping per day (₹)<input type="number" min="0" step="0.01" placeholder="Optional" value={form.housekeepingRate} onChange={(e) => setForm({ ...form, housekeepingRate: e.target.value })} /></label>
      <label>Admission charge, once (₹)<input type="number" min="0" step="0.01" placeholder="Optional" value={form.admissionFee} onChange={(e) => setForm({ ...form, admissionFee: e.target.value })} /></label>
      <label>Applies from<input required type="date" value={form.effectiveFrom} onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })} /></label>
      <Button type="submit" disabled={busy}>Save rate</Button>
    </form> : null}
    {tariffs.length === 0 ? <p className="ipb-muted">No room rates yet. Room rent cannot be charged until a rate is set.</p> : <table>
      <thead><tr><th>Ward</th><th>Bed</th><th>Room / day</th><th>Nursing / day</th><th>Housekeeping / day</th><th>Admission</th><th>GST</th><th>From</th><th /></tr></thead>
      <tbody>{tariffs.map((t) => <tr key={t.id}><td>{t.wardName}</td><td>{t.bedNumber ?? 'All beds'}</td><td>{money.format(t.dailyRate)}</td><td>{Number(t.nursingRate) ? money.format(Number(t.nursingRate)) : '—'}</td><td>{Number(t.housekeepingRate) ? money.format(Number(t.housekeepingRate)) : '—'}</td><td>{Number(t.admissionFee) ? money.format(Number(t.admissionFee)) : '—'}</td><td>{Number(t.gstRate) ? `${Number(t.gstRate)}%` : 'Exempt'}</td><td>{t.effectiveFrom}</td><td>{canManage ? <Button size="sm" variant="ghost" onClick={() => void stop(t)}>Stop</Button> : null}</td></tr>)}</tbody>
    </table>}
  </section>;
}

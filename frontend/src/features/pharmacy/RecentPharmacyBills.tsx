import { useEffect, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { getErrorMessage } from '../../lib/api';
import { hasPermission } from '../../lib/permissions';
import { useAuth } from '../auth/AuthContext';
import { ReturnRefundPanel } from '../billing/ReturnRefundPanel';
import { DashboardPanel } from '../dashboard/DashboardPage';
import { pharmacyApi, type PharmacyBill, type RecentPharmacyBill } from './pharmacy.api';

export function RecentPharmacyBills({ refresh }: { refresh: number }) {
  const { user } = useAuth();
  const [bills, setBills] = useState<RecentPharmacyBill[]>([]);
  const [showAll, setShowAll] = useState(false);
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<PharmacyBill | null>(null);
  const [correcting, setCorrecting] = useState<number | null>(null);
  const [version, setVersion] = useState(0);
  const [viewing, setViewing] = useState<number | null>(null);
  useEffect(() => {
    let active = true; setLoading(true); setError('');
    pharmacyApi.recentBills(page).then((rows) => { if (active) setBills(rows); }).catch((err) => { if (active) setError(getErrorMessage(err, 'Unable to load recent bills')); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [refresh, version, page]);
  const open = async (id: number) => { setViewing(id); setError(''); try { setSelected(await pharmacyApi.pharmacyBill(id)); } catch (err) { setError(getErrorMessage(err, 'Unable to open bill')); } finally { setViewing(null); } };
  const canCorrect = hasPermission(user, 'billing.update') || hasPermission(user, 'pharmacy.inventory.create');
  const money = (value: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(value);
  return <div id="pharmacy-bills"><DashboardPanel title="Recent pharmacy bills" action={<button type="button" className="pd-text-button" onClick={() => { setShowAll((value) => !value); setPage(1); }}>{showAll ? 'Show recent' : 'View all bills'}</button>}>
    {error && <p className="dash-error" role="alert">{error}</p>}
    {loading ? <p className="dash-muted" role="status">Loading bills…</p> : !error && !bills.length ? <p className="dash-empty">No pharmacy bills yet.</p> : <div className="dash-table-wrap"><table className="dash-table"><thead><tr><th>Bill</th><th>Patient</th><th>Date</th><th>Total</th><th>Balance</th><th>Status</th><th>Actions</th></tr></thead><tbody>{(showAll ? bills : bills.slice(0, 5)).map((bill) => <tr key={bill.id}><td>{bill.invoiceNumber}</td><td>{bill.patientName}</td><td>{new Date(bill.createdAt).toLocaleDateString('en-IN')}</td><td>{money(bill.total)}</td><td>{money(bill.balance)}</td><td>{bill.status.replace(/_/g, ' ')}</td><td><Button size="sm" variant="secondary" disabled={viewing !== null} onClick={() => void open(bill.id)}>View</Button>{canCorrect && bill.status !== 'cancelled' && <> <Button size="sm" variant="secondary" onClick={() => setCorrecting(bill.id)}>Return / refund</Button></>}</td></tr>)}</tbody></table></div>}
    <div className="pd-bill-footer">{showAll ? <><button type="button" disabled={page === 1 || loading} onClick={() => setPage((n) => n - 1)}>Previous</button><span>Page {page}</span><button type="button" disabled={bills.length < 20 || loading} onClick={() => setPage((n) => n + 1)}>Next</button></> : <span>Latest pharmacy bills</span>}</div>
  </DashboardPanel>
  {selected && <Modal open title={`Pharmacy bill · ${selected.invoiceNumber}`} onClose={() => setSelected(null)}><p>{selected.patientName} · {new Date(selected.billedAt).toLocaleString('en-IN')}</p><div className="dash-table-wrap"><table className="dash-table"><thead><tr><th>Medicine</th><th>Batch</th><th>Qty</th><th>Amount</th></tr></thead><tbody>{selected.lines.map((line, index) => <tr key={index}><td>{line.medicineName}</td><td>{line.batchNumber}</td><td>{line.quantity}</td><td>{money(line.amount)}</td></tr>)}</tbody></table></div><p>Total: <strong>{money(selected.total)}</strong> · Paid: {money(selected.paidAmount)} · Balance: {money(selected.balanceAmount)}</p></Modal>}
  {correcting !== null && <ReturnRefundPanel invoiceId={correcting} onClose={() => { setCorrecting(null); setVersion((n) => n + 1); }} />}
  </div>;
}

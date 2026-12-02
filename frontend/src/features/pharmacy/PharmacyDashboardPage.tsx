import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { getErrorMessage } from '../../lib/api';
import { DashboardIcon } from '../dashboard/DashboardPage';
import { pharmacyApi, type InventorySummary } from './pharmacy.api';
import { PharmacyQuickActions } from './PharmacyQuickActions';
import { RecentPharmacyBills } from './RecentPharmacyBills';
import { PharmacyStockAlerts } from './PharmacyStockAlerts';
import './PharmacyDashboardPage.css';

export function PharmacyDashboardPage() {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [summary, setSummary] = useState<InventorySummary | null>(null);
  const [billing, setBilling] = useState<{ bills: number; sales: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let active = true; setLoading(true); setError('');
    Promise.all([pharmacyApi.inventoryWorklist(1, 10, '', null), pharmacyApi.dailyBillSummary()]).then(([stock, bills]) => {
      if (active) { setSummary(stock.summary); setBilling(bills); }
    }).catch((err) => { if (active) { setSummary(null); setBilling(null); setError(getErrorMessage(err, 'Unable to load daily summary')); } }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [refresh]);
  const findMedicine = (event: FormEvent) => { event.preventDefault(); const term = search.trim().slice(0, 80); navigate(term ? `/pharmacy?search=${encodeURIComponent(term)}` : '/pharmacy'); };
  const currency = (value: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(value);
  const stats = summary && billing ? [
    { label: 'Bills today', value: billing.bills.toLocaleString('en-IN'), hint: 'Non-cancelled pharmacy bills', icon: 'invoice', tone: 'mint' },
    { label: 'Sales today', value: currency(billing.sales), hint: 'Bill totals, after returns', icon: 'rupee', tone: 'mint' },
    { label: 'Low stock', value: summary.lowStock.toLocaleString('en-IN'), hint: 'Batches at reorder level', icon: 'activity', tone: 'amber' },
    { label: 'Expiring soon', value: summary.expiring.toLocaleString('en-IN'), hint: 'Batches within 90 days', icon: 'calendar', tone: 'rose' },
  ] as const : [];
  return <main className="pd-dashboard">
    <form className="pd-search" onSubmit={findMedicine}><label className="sr-only" htmlFor="pharmacy-dashboard-search">Search medicine name or barcode</label><DashboardIcon name="search" /><input id="pharmacy-dashboard-search" type="search" maxLength={80} placeholder="Search medicine name or barcode" value={search} onChange={(event) => setSearch(event.target.value)} /></form>
    <PharmacyQuickActions onCreateBill={() => navigate('/pharmacy-billing')} />
    <section className="pd-section" aria-labelledby="pd-summary"><div className="pd-section__heading"><div><h2 id="pd-summary">Daily summary</h2><p>Today follows the database server’s date. Sales are bill totals, not payments collected.</p></div></div>{loading ? <p className="pd-empty" role="status">Loading daily summary…</p> : error ? <p className="pd-empty" role="alert">{error} <button type="button" onClick={() => setRefresh((value) => value + 1)}>Try again</button></p> : <div className="pd-summary">{stats.map((stat) => <article key={stat.label}><span className={`pd-summary__icon pd-summary__icon--${stat.tone}`}><DashboardIcon name={stat.icon} /></span><div><span>{stat.label}</span><strong>{stat.value}</strong><small>{stat.hint}</small></div></article>)}</div>}</section>
    <div className="pd-bottom"><RecentPharmacyBills refresh={refresh} /><PharmacyStockAlerts refresh={refresh} /></div>
  </main>;
}

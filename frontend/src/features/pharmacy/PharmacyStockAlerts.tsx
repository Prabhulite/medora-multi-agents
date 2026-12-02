import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getErrorMessage } from '../../lib/api';
import { pharmacyApi, type InventoryBatch } from './pharmacy.api';

export function PharmacyStockAlerts({ refresh }: { refresh: number }) {
  const [filter, setFilter] = useState<'low-stock' | 'expiring-stock'>('low-stock');
  const [items, setItems] = useState<InventoryBatch[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true; setLoading(true); setError('');
    pharmacyApi.inventoryWorklist(1, 10, '', filter).then((result) => { if (active) { setItems(result.items); setTotal(result.total); } }).catch((err) => { if (active) setError(getErrorMessage(err, 'Unable to load stock alerts')); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [filter, refresh]);
  return <section className="pd-panel" aria-labelledby="pd-stock-title"><header><div><h2 id="pd-stock-title">Stock alerts</h2><p>Review batches that need attention</p></div><Link to={`/pharmacy?alert=${filter}`}>View all</Link></header>
    <div className="pd-tabs" role="group" aria-label="Stock alert filter"><button type="button" aria-pressed={filter === 'low-stock'} onClick={() => setFilter('low-stock')}>Low stock</button><button type="button" aria-pressed={filter === 'expiring-stock'} onClick={() => setFilter('expiring-stock')}>Expiring in 90 days</button></div>
    {loading ? <p className="pd-empty" role="status">Loading stock alerts…</p> : error ? <p className="pd-empty" role="alert">{error}</p> : !items.length ? <p className="pd-empty">No {filter === 'low-stock' ? 'low-stock' : 'expiring'} batches.</p> : <><ul className="pd-alert-list">{items.slice(0, 5).map((item) => <li key={item.id}><div><strong>{item.medicationName}</strong><small>Batch {item.batchNumber}</small></div><span>{filter === 'low-stock' ? `${item.quantity} units` : item.expiryDate?.slice(0, 10)}</span></li>)}</ul>{total > 5 && <Link className="pd-panel__more" to={`/pharmacy?alert=${filter}`}>View all {total} batches</Link>}</>}
  </section>;
}

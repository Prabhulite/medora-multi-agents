import { useEffect, useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { api, getErrorMessage } from '../../lib/api';
import './ReturnRefundPanel.css';

type Item = { id: number; description: string; quantity: number; unitPrice: number; total: number; returnedQuantity: number; returnableQuantity: number };
type Returnable = {
  invoice: { id: number; invoiceNumber: string; status: string; total: number; paidAmount: number; balanceAmount: number };
  items: Item[];
  returns: Array<{ id: number; returnNumber: string; amount: number; refundedAmount: number; method: string | null; reason: string; createdAt: string; createdByName: string | null }>;
};
type ReturnResult = { returnNumber: string; returnedAmount: number; refundedAmount: number; method: string | null; invoice: { total: number; paidAmount: number; balanceAmount: number; status: string } };
type Method = 'cash' | 'card' | 'upi' | 'bank_transfer';

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const METHOD_LABEL: Record<string, string> = { cash: 'Cash', card: 'Card', upi: 'UPI', bank_transfer: 'Bank transfer' };

/**
 * Return / refund on a bill: tick the lines the patient gave back (or did not use) and how many.
 * The bill goes down by those lines; whatever was already paid beyond the new total is paid back.
 * Pharmacy medicines go back into stock automatically.
 * Open it with a bill id, or without one to search by bill number (pharmacy counter).
 */
export function ReturnRefundPanel({ invoiceId, onClose, onDone }: { invoiceId?: number; onClose: () => void; onDone?: (message: string) => void }) {
  const [id, setId] = useState<number | null>(invoiceId ?? null);
  const [billNumber, setBillNumber] = useState('');
  const [finding, setFinding] = useState(false);
  const [data, setData] = useState<Returnable | null>(null);
  const [qty, setQty] = useState<Record<number, string>>({});
  const [reason, setReason] = useState('');
  const [method, setMethod] = useState<Method>('cash');
  const [reference, setReference] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<ReturnResult | null>(null);

  const load = async (billId: number) => {
    setError('');
    try { const res = await api.get<{ data: Returnable }>(`/billing/invoices/${billId}/returns`); setData(res.data.data); setQty({}); }
    catch (e) { setError(getErrorMessage(e, 'Unable to load the bill')); }
  };
  useEffect(() => { if (id) void load(id); }, [id]);

  const find = async () => {
    setFinding(true); setError('');
    try { const res = await api.get<{ data: { id: number } }>('/billing/returns/find-bill', { params: { number: billNumber.trim() } }); setId(res.data.data.id); }
    catch (e) { setError(getErrorMessage(e, 'Bill not found')); } finally { setFinding(false); }
  };

  const lines = (data?.items ?? []).map((item) => ({ item, n: Number(qty[item.id] || 0) })).filter((l) => l.n > 0);
  const badLine = lines.find((l) => l.n > l.item.returnableQuantity);
  const returnAmount = Math.round(lines.reduce((t, l) => t + l.item.unitPrice * l.n, 0) * 100) / 100;
  const newTotal = data ? Math.max(0, Math.round((data.invoice.total - returnAmount) * 100) / 100) : 0;
  const refund = data ? Math.max(0, Math.round((data.invoice.paidAmount - newTotal) * 100) / 100) : 0;
  const ready = Boolean(data) && lines.length > 0 && !badLine && reason.trim().length >= 3 && !saving;

  const submit = async () => {
    if (!data || !ready) return;
    setSaving(true); setError('');
    try {
      const res = await api.post<{ data: ReturnResult }>(`/billing/invoices/${data.invoice.id}/returns`, {
        lines: lines.map((l) => ({ invoiceItemId: l.item.id, quantity: l.n })), reason: reason.trim(), method, referenceNumber: reference.trim() || null,
      });
      setResult(res.data.data);
      await load(data.invoice.id);
      setReason(''); setReference('');
      onDone?.(`${res.data.data.returnNumber}: returned ${inr.format(res.data.data.returnedAmount)}${res.data.data.refundedAmount ? `, refunded ${inr.format(res.data.data.refundedAmount)}` : ''}.`);
    } catch (e) { setError(getErrorMessage(e, 'Unable to save the return. Nothing was changed.')); } finally { setSaving(false); }
  };

  const footer = data && !result
    ? <><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!ready} loading={saving} onClick={() => void submit()}>{refund > 0 ? `Return & refund ${inr.format(refund)}` : 'Save return'}</Button></>
    : <Button variant="secondary" onClick={onClose}>Close</Button>;

  return <Modal open title={data ? `Return / refund · ${data.invoice.invoiceNumber}` : 'Return / refund'} onClose={onClose} footer={footer}>
    {!id ? <div className="rr-find">
      <label>Bill number<input value={billNumber} onChange={(e) => setBillNumber(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && billNumber.trim().length >= 3) void find(); }} placeholder="e.g. INV/26/000012" autoFocus /></label>
      <Button disabled={billNumber.trim().length < 3} loading={finding} onClick={() => void find()}>Find bill</Button>
    </div> : null}
    {error ? <Alert tone="error">{error}</Alert> : null}
    {result ? <Alert tone="success">
      <strong>{result.returnNumber}</strong>: returned {inr.format(result.returnedAmount)}.
      {result.refundedAmount > 0 ? <> Pay back <strong>{inr.format(result.refundedAmount)}</strong> by {METHOD_LABEL[result.method ?? ''] ?? result.method}.</> : ' No money to pay back.'}
      {' '}Bill now {inr.format(result.invoice.total)}{result.invoice.balanceAmount > 0 ? `, still due ${inr.format(result.invoice.balanceAmount)}` : ''}.
    </Alert> : null}
    {data && !result ? <>
      <p className="rr-summary">Bill total <strong>{inr.format(data.invoice.total)}</strong> · paid <strong>{inr.format(data.invoice.paidAmount)}</strong>{data.invoice.balanceAmount > 0 ? <> · due <strong>{inr.format(data.invoice.balanceAmount)}</strong></> : null}</p>
      <div className="rr-table"><table>
        <thead><tr><th>Item</th><th>Billed</th><th>Rate</th><th>Return qty</th><th>Amount</th></tr></thead>
        <tbody>{data.items.map((item) => {
          const n = Number(qty[item.id] || 0);
          return <tr key={item.id} className={item.returnableQuantity === 0 ? 'is-done' : n > 0 ? 'is-picked' : ''}>
            <td>{item.description}{item.returnedQuantity > 0 ? <small>{item.returnedQuantity} already returned</small> : null}</td>
            <td>{item.quantity}</td>
            <td>{inr.format(item.unitPrice)}</td>
            <td>{item.returnableQuantity > 0
              ? <span className="rr-qty"><input type="number" min="0" max={item.returnableQuantity} step="1" value={qty[item.id] ?? ''} placeholder="0" onChange={(e) => setQty((q) => ({ ...q, [item.id]: e.target.value }))} aria-label={`Return quantity for ${item.description}`} /><button type="button" onClick={() => setQty((q) => ({ ...q, [item.id]: String(item.returnableQuantity) }))}>All {item.returnableQuantity}</button></span>
              : <small>Fully returned</small>}</td>
            <td>{n > 0 ? inr.format(item.unitPrice * n) : '—'}</td>
          </tr>;
        })}</tbody>
      </table></div>
      {badLine ? <Alert tone="warning">{badLine.item.description}: only {badLine.item.returnableQuantity} can be returned.</Alert> : null}
      <div className="rr-form">
        <label className="rr-reason">Reason *<input value={reason} maxLength={400} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Not used during stay / patient returned unopened strips" /></label>
        {refund > 0 ? <>
          <label>Pay back by<select value={method} onChange={(e) => setMethod(e.target.value as Method)}><option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option><option value="bank_transfer">Bank transfer</option></select></label>
          {method !== 'cash' ? <label>Reference<input value={reference} maxLength={120} onChange={(e) => setReference(e.target.value)} placeholder="UPI / card ref" /></label> : null}
        </> : null}
      </div>
      {lines.length ? <div className="rr-totals">
        <span>Return <strong>{inr.format(returnAmount)}</strong></span>
        <span>New bill total <strong>{inr.format(newTotal)}</strong></span>
        <span className={refund > 0 ? 'is-refund' : ''}>{refund > 0 ? <>Refund to patient <strong>{inr.format(refund)}</strong></> : <>Nothing to pay back{data.invoice.balanceAmount > 0 ? ' (reduces what is due)' : ''}</>}</span>
      </div> : <p className="rr-hint">Enter how many of each item came back or were not used. Medicines go back into pharmacy stock.</p>}
    </> : null}
    {data && data.returns.length ? <div className="rr-history"><h4>Earlier returns on this bill</h4><ul>{data.returns.map((r) => <li key={r.id}><strong>{r.returnNumber}</strong> · {new Date(r.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })} · returned {inr.format(r.amount)}{r.refundedAmount ? ` · refunded ${inr.format(r.refundedAmount)} (${METHOD_LABEL[r.method ?? ''] ?? r.method})` : ''} · {r.reason}{r.createdByName ? ` · ${r.createdByName}` : ''}</li>)}</ul></div> : null}
  </Modal>;
}

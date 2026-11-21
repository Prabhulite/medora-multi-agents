import type { VoucherDetail } from './supplier-payments.api';

const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const plain = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
function belowHundred(n: number) { return n < 20 ? ones[n] : `${tens[Math.floor(n / 10)]}${n % 10 ? ` ${ones[n % 10]}` : ''}`; }
function belowThousand(n: number) { const h = Math.floor(n / 100); const r = n % 100; return [h ? `${ones[h]} Hundred` : '', r ? belowHundred(r) : ''].filter(Boolean).join(' '); }
/** Indian numbering (crore / lakh / thousand) for cheque and voucher amounts. */
export function amountInWords(value: number): string {
  const totalPaise = Math.round(value * 100);
  let rupees = Math.floor(totalPaise / 100);
  const paise = totalPaise % 100;
  const parts: string[] = [];
  const crore = Math.floor(rupees / 10000000); rupees %= 10000000;
  const lakh = Math.floor(rupees / 100000); rupees %= 100000;
  const thousand = Math.floor(rupees / 1000); rupees %= 1000;
  if (crore) parts.push(`${crore < 1000 ? belowThousand(crore) : new Intl.NumberFormat('en-IN').format(crore)} Crore`);
  if (lakh) parts.push(`${belowHundred(lakh)} Lakh`);
  if (thousand) parts.push(`${belowHundred(thousand)} Thousand`);
  if (rupees) parts.push(belowThousand(rupees));
  const words = parts.join(' ') || 'Zero';
  return `Rupees ${words}${paise ? ` and ${belowHundred(paise)} Paise` : ''} Only`;
}
const methodLabel = (m: string) => m === 'bank_transfer' ? 'Bank transfer' : m === 'cheque' ? 'Cheque' : m === 'cash' ? 'Cash' : m;
const when = (v: string | null) => (v ? new Date(v).toLocaleString('en-IN') : '—');

export function VoucherSheet({ voucher, active }: { voucher: VoucherDetail; active: boolean }) {
  return <div className={`spay-sheet spay-printable${active ? ' spay-printable--on' : ''}`}>
    <header className="spay-sheet__head"><div><h2>Supplier Payment Voucher</h2><p>{voucher.voucherNumber} · {voucher.status.toUpperCase()}</p></div><div><strong>Date:</strong> {voucher.voucherDate}</div></header>
    <dl className="spay-sheet__grid">
      <div><dt>Pay to</dt><dd>{voucher.payeeName || voucher.supplierName} ({voucher.supplierCode})</dd></div>
      <div><dt>Payment method</dt><dd>{methodLabel(voucher.paymentMethod)}{voucher.chequeNumber ? ` · Cheque ${voucher.chequeNumber} dated ${voucher.chequeDate}` : ''}{voucher.bankName ? ` · ${voucher.bankName}` : ''}{voucher.bankReference ? ` · Ref ${voucher.bankReference}` : ''}</dd></div>
      {voucher.paidOn && <div><dt>Paid on</dt><dd>{voucher.paidOn}</dd></div>}
      {voucher.notes && <div><dt>Narration</dt><dd>{voucher.notes}</dd></div>}
    </dl>
    <table><thead><tr><th>#</th><th>Invoice</th><th>Invoice date</th><th>PO</th><th className="spay-num">Invoice amount</th><th className="spay-num">Paying</th></tr></thead>
      <tbody>{voucher.lines.map((l, i) => <tr key={l.id}><td>{i + 1}</td><td>{l.invoiceNumber}</td><td>{l.invoiceDate}</td><td>{l.orderNumber || '—'}</td><td className="spay-num">{money.format(l.invoiceAmount)}</td><td className="spay-num">{money.format(l.amount)}</td></tr>)}</tbody>
      <tfoot><tr><td colSpan={5}>Total</td><td className="spay-num">{money.format(voucher.totalAmount)}</td></tr></tfoot></table>
    <p className="spay-sheet__words">{amountInWords(voucher.totalAmount)}</p>
    <div className="spay-sheet__signs">
      <div><span>Prepared by</span><strong>{voucher.preparedByName || '—'}</strong><small>{when(voucher.preparedAt)}</small></div>
      <div><span>Approved by</span><strong>{voucher.approvedByName || '—'}</strong><small>{when(voucher.approvedAt)}</small></div>
      <div><span>Paid by</span><strong>{voucher.settledByName || '—'}</strong><small>{when(voucher.settledAt)}</small></div>
      <div><span>Receiver's signature</span><strong>&nbsp;</strong><small>&nbsp;</small></div>
    </div>
  </div>;
}

/** Cheque face layout (payee, date, amount in words / figures, A/C payee crossing). */
export function ChequeSheet({ voucher, active }: { voucher: VoucherDetail; active: boolean }) {
  const date = (voucher.chequeDate || voucher.voucherDate).split('-').reverse().join('');
  return <div className={`spay-cheque spay-printable${active ? ' spay-printable--on' : ''}`}>
    {voucher.acPayeeOnly && <div className="spay-cheque__crossing">A/C PAYEE ONLY</div>}
    <div className="spay-cheque__date">{date.split('').map((c, i) => <span key={i}>{c}</span>)}</div>
    <div className="spay-cheque__payee">Pay <strong>{voucher.payeeName || voucher.supplierName}</strong> or bearer</div>
    <div className="spay-cheque__words">{amountInWords(voucher.totalAmount)}</div>
    <div className="spay-cheque__figure">₹ {plain.format(voucher.totalAmount)}/-</div>
    <div className="spay-cheque__meta">{voucher.bankName} · Cheque {voucher.chequeNumber} · Voucher {voucher.voucherNumber}</div>
    <div className="spay-cheque__sign">Authorised signatory</div>
  </div>;
}

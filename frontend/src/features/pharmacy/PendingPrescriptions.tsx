import { printThen } from '../../components/print/PrintDocument';
import { useEffect, useMemo, useState } from 'react'
import { Alert } from '../../components/ui/Alert'
import { Button } from '../../components/ui/Button'
import { getErrorMessage } from '../../lib/api'
import { prescriptionsApi } from '../clinical/prescriptions.api'
import { PrintDocument } from '../../components/print/PrintDocument'
import { useLetterhead } from '../../lib/hospital'
import { pharmacyApi, type DispensePrescriptionsResult, type PharmacyBill, type PharmacyPaymentMethod } from './pharmacy.api'
import { groupInstructions } from '../../lib/rxInstructions'
import { PharmacyBillSheet } from './PharmacyBillSheet'

type Pending = Awaited<ReturnType<typeof prescriptionsApi.pendingDispense>>[number]
type PatientGroup = { patientId: number; patientName: string; patientNumber: string; doctors: string[]; rxNumbers: string[]; items: Pending[]; latest: string; admissionNumber: string | null }

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 })
const when = (value: string) => new Date(value).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })

/** Prescriptions waiting at the pharmacy, one row per patient. Open a patient to see every medicine and dispense the ticked ones together. */
export function PendingPrescriptions({ refreshKey, canDispense, onDispensed }: { refreshKey: number; canDispense: boolean; onDispensed: (message: string) => void }) {
  const [rows, setRows] = useState<Pending[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [openPatient, setOpenPatient] = useState<number | null>(null)

  useEffect(() => {
    let active = true
    setLoading(true)
    prescriptionsApi.pendingDispense().then((result) => { if (active) { setRows(result); setError('') } })
      .catch((err) => { if (active) setError(getErrorMessage(err, 'Unable to load pending prescriptions')) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [refreshKey])

  const groups = useMemo(() => {
    const map = new Map<number, PatientGroup>()
    for (const row of rows) {
      const group = map.get(row.patientId) ?? { patientId: row.patientId, patientName: row.patientName, patientNumber: row.patientNumber, doctors: [], rxNumbers: [], items: [], latest: row.createdAt, admissionNumber: row.admissionNumber ?? null }
      group.items.push(row)
      if (row.doctorName && !group.doctors.includes(row.doctorName)) group.doctors.push(row.doctorName)
      if (row.rxNumber && !group.rxNumbers.includes(row.rxNumber)) group.rxNumbers.push(row.rxNumber)
      if (row.createdAt > group.latest) group.latest = row.createdAt
      map.set(row.patientId, group)
    }
    return [...map.values()].sort((a, b) => b.latest.localeCompare(a.latest))
  }, [rows])
  const open = groups.find((g) => g.patientId === openPatient) ?? null

  return <section className="pharmacy-section pharmacy-prescription-queue" aria-label="Prescriptions to dispense">
    <div className="pharmacy-section__heading"><h2>Prescriptions to dispense</h2></div>
    <p className="pharmacy-prescription-queue__empty">Select a patient below, choose medicines, then select Dispense &amp; bill.</p>
    {error ? <Alert tone="error">{error}</Alert> : null}
    {loading ? <p className="pharmacy-prescription-queue__empty" role="status">Loading prescriptions…</p> : error ? null : groups.length ? <div className="pharmacy-prescription-queue__rows">{groups.map((group) => {
      const short = group.items.filter((i) => i.inStock < i.remainingQuantity).length
      return <button type="button" key={group.patientId} className="pharmacy-rx-patient" onClick={() => setOpenPatient(group.patientId)}>
        <span className="pharmacy-rx-patient__who"><strong>{group.patientName}{group.admissionNumber ? <small className="pharmacy-rx-admitted">Admitted · {group.admissionNumber}</small> : null}</strong><span>UHID {group.patientNumber}{group.doctors.length ? ` · ${group.doctors.join(', ')}` : ''}{group.rxNumbers.length ? ` · ${group.rxNumbers.join(', ')}` : ''}</span></span>
        <span className="pharmacy-rx-patient__meds">{group.items.length} medicine{group.items.length === 1 ? '' : 's'}{short ? <em> · {short} short of stock</em> : null}<small>{when(group.latest)}</small></span>
        <span className="pharmacy-rx-patient__open" aria-hidden="true">›</span>
      </button>
    })}</div> : <p className="pharmacy-prescription-queue__empty">No prescriptions are waiting. A doctor must add a prescription before it can be billed here.</p>}
    {open ? <PatientDispensePanel group={open} canDispense={canDispense} onClose={() => setOpenPatient(null)} onDone={(message) => { setOpenPatient(null); onDispensed(message) }} /> : null}
  </section>
}

function PatientDispensePanel({ group, canDispense, onClose, onDone }: { group: PatientGroup; canDispense: boolean; onClose: () => void; onDone: (message: string) => void }) {
  // Diagnosis and the doctor's general advice are saved on every line; show them once above the medicines.
  const rxText = useMemo(() => groupInstructions(group.items.map((i) => i.instructions)), [group.items])
  const [picked, setPicked] = useState<Record<number, boolean>>(() => Object.fromEntries(group.items.map((i) => [i.id, i.inStock > 0])))
  const [qty, setQty] = useState<Record<number, string>>(() => Object.fromEntries(group.items.map((i) => [i.id, String(Math.min(i.remainingQuantity, i.inStock) || i.remainingQuantity)])))
  // Out of stock in the system but on the shelf: ticked anyway, billed at this rate, stock not touched.
  const [rate, setRate] = useState<Record<number, string>>(() => Object.fromEntries(group.items.map((i) => [i.id, i.lastPrice != null ? String(i.lastPrice) : ''])))
  const fromShelf = (i: (typeof group.items)[number]) => i.inStock === 0
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState<DispensePrescriptionsResult | null>(null)
  // An admitted patient's medicines go on the inpatient bill by default (paid at discharge).
  const [method, setMethod] = useState<PharmacyPaymentMethod>(group.admissionNumber ? 'inpatient' : 'cash')
  const [received, setReceived] = useState('')
  const [reference, setReference] = useState('')
  const [bill, setBill] = useState<PharmacyBill | null>(null)
  const [printing, setPrinting] = useState(false)
  const letterhead = useLetterhead()
  useEffect(() => { if (!printing || !bill) return; const t = window.setTimeout(() => { printThen(() => setPrinting(false)) }, letterhead ? 150 : 2500); return () => window.clearTimeout(t) }, [printing, bill, letterhead])

  const problems = group.items.filter((i) => picked[i.id]).map((i) => {
    const n = Number(qty[i.id])
    if (!Number.isInteger(n) || n < 1) return `${i.medicineName}: enter a quantity`
    if (n > i.remainingQuantity) return `${i.medicineName}: only ${i.remainingQuantity} left on the prescription`
    if (fromShelf(i)) { const r = Number(rate[i.id]); return rate[i.id] && r > 0 ? '' : `${i.medicineName}: enter the rate (not in system stock)` }
    if (n > i.inStock) return `${i.medicineName}: only ${i.inStock} in stock — give ${i.inStock} now`
    return ''
  }).filter(Boolean)
  const selected = group.items.filter((i) => picked[i.id])
  const priceOf = (i: (typeof group.items)[number]) => fromShelf(i) ? Number(rate[i.id]) || 0 : i.unitPrice ?? 0
  const estimate = selected.reduce((t, i) => t + priceOf(i) * (Number(qty[i.id]) || 0), 0)
  const shelfCount = selected.filter(fromShelf).length
  const allPicked = group.items.every((i) => picked[i.id])

  const dispense = async () => {
    setBusy(true); setError('')
    try {
      const amount = received.trim() === '' ? Math.round(estimate * 100) / 100 : Number(received)
      const result = await pharmacyApi.dispensePrescriptions(group.patientId, selected.map((i) => fromShelf(i) ? { prescriptionId: i.id, quantity: Number(qty[i.id]), withoutStock: true, unitPrice: Number(rate[i.id]) } : { prescriptionId: i.id, quantity: Number(qty[i.id]) }), { method, amountReceived: method === 'credit' || method === 'inpatient' ? 0 : amount, reference: reference.trim() || null })
      setDone(result)
      if (result.invoice) { try { setBill(await pharmacyApi.pharmacyBill(result.invoice.id)) } catch { /* bill still saved; reprint from Billing */ } }
    } catch (err) { setError(getErrorMessage(err, 'Unable to dispense. Nothing was given out.')) } finally { setBusy(false) }
  }

  return <div className="pharmacy-modal-backdrop" role="presentation" onClick={done ? undefined : onClose}><section className="pharmacy-modal pharmacy-rx-panel" role="dialog" aria-modal="true" aria-labelledby="rx-panel-title" onClick={(e) => e.stopPropagation()}>
    <div className="pharmacy-modal__header"><div><span className="pharmacy-eyebrow">DISPENSE PRESCRIPTION</span><h2 id="rx-panel-title">{group.patientName}</h2><p className="pharmacy-rx-panel__sub">UHID {group.patientNumber}{group.doctors.length ? ` · ${group.doctors.join(', ')}` : ''}{group.rxNumbers.length ? ` · ${group.rxNumbers.join(', ')}` : ''}</p></div><button type="button" onClick={done ? () => onDone(`Medicines given to ${group.patientName}.`) : onClose} aria-label="Close">×</button></div>
    <div className="pharmacy-form">
      {done ? <>
        <Alert tone="success">Given to {group.patientName}. {done.lines.some((l) => l.withoutStock) ? 'Stock reduced for medicines in stock; shelf medicines are listed under "Sold without stock" for correction.' : 'Stock has been reduced.'}{done.inpatient ? <> Added <strong>{inr.format(done.inpatient.amount)}</strong> to inpatient bill <strong>{done.inpatient.admissionNumber}</strong> (paid at discharge).</> : null}{done.invoice ? <> Bill <strong>{done.invoice.invoiceNumber}</strong>: paid {inr.format(done.invoice.paidAmount)}{done.invoice.balanceAmount > 0 ? <>, balance due {inr.format(done.invoice.balanceAmount)}</> : null}.</> : null}</Alert>
        <div className="pharmacy-import__table"><table>
          <thead><tr><th>Medicine</th><th>Batch</th><th>Expiry</th><th>Qty</th><th>Rate</th><th>Amount</th></tr></thead>
          <tbody>{done.lines.map((l, n) => <tr key={n}><td>{l.medicineName}</td><td>{l.withoutStock ? 'From shelf' : l.batchNumber}</td><td>{l.expiryDate ? new Date(`${l.expiryDate}T00:00:00`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }) : '—'}</td><td>{l.quantity}</td><td>{inr.format(l.unitPrice)}</td><td>{inr.format(l.amount)}</td></tr>)}</tbody>
          <tfoot><tr><td colSpan={5}><strong>Total (MRP)</strong></td><td><strong>{inr.format(done.total)}</strong></td></tr></tfoot>
        </table></div>
        <div className="pharmacy-modal__footer">{bill ? <Button variant="secondary" onClick={() => setPrinting(true)}>Print bill</Button> : null}<Button onClick={() => onDone(`Medicines given to ${group.patientName}: ${done.lines.length} line(s), ${inr.format(done.total)}${done.invoice ? ` · bill ${done.invoice.invoiceNumber}` : ''}.`)}>Done</Button></div>
        {printing && bill ? <PrintDocument><PharmacyBillSheet bill={bill} letterhead={letterhead} /></PrintDocument> : null}
      </> : <>
        {rxText.diagnosis || rxText.notes ? <div className="pharmacy-rx-shared">{rxText.diagnosis ? <p><strong>Diagnosis:</strong> {rxText.diagnosis}</p> : null}{rxText.notes ? <p><strong>Doctor’s advice:</strong> {rxText.notes}</p> : null}</div> : null}
        <div className="pharmacy-import__table"><table className="pharmacy-rx-table">
          <thead><tr>
            <th><input type="checkbox" aria-label="Select all" checked={allPicked} onChange={(e) => setPicked(Object.fromEntries(group.items.map((i) => [i.id, e.target.checked])))} /></th>
            <th>Medicine</th><th>How to take</th><th>Left to give</th><th>In stock</th><th>Give now</th><th>Rate</th>
          </tr></thead>
          <tbody>{group.items.map((i) => <tr key={i.id} className={i.inStock === 0 ? (picked[i.id] ? 'is-shelf' : 'is-bad') : ''}>
            <td><input type="checkbox" aria-label={`Give ${i.medicineName}`} title={i.inStock === 0 ? 'Not in system stock — tick if the shelf has it' : undefined} checked={!!picked[i.id]} onChange={(e) => setPicked((p) => ({ ...p, [i.id]: e.target.checked }))} /></td>
            <td><strong>{i.medicineName}</strong>{rxText.perLine[group.items.indexOf(i)] ? <small className="pharmacy-rx-table__note">{rxText.perLine[group.items.indexOf(i)]}</small> : null}</td>
            <td>{[i.dosage, i.frequency, i.durationDays ? `${i.durationDays} days` : ''].filter(Boolean).join(' · ') || '—'}</td>
            <td>{i.remainingQuantity}{i.remainingQuantity < i.quantityPrescribed ? <small className="pharmacy-rx-table__note">of {i.quantityPrescribed}</small> : null}</td>
            <td>{i.inStock === 0 ? (picked[i.id] ? <small className="pharmacy-rx-table__shelf">From shelf</small> : 'Out of stock') : i.inStock}</td>
            <td><input className="pharmacy-rx-table__qty" type="number" min={1} max={fromShelf(i) ? i.remainingQuantity : Math.min(i.remainingQuantity, i.inStock) || undefined} disabled={!picked[i.id]} value={qty[i.id] ?? ''} onChange={(e) => setQty((q) => ({ ...q, [i.id]: e.target.value }))} aria-label={`Quantity of ${i.medicineName}`} /></td>
            <td>{fromShelf(i)
              ? (picked[i.id] ? <input className="pharmacy-rx-table__qty" type="number" min="0.01" step="0.01" placeholder="Rate ₹" value={rate[i.id] ?? ''} onChange={(e) => setRate((r) => ({ ...r, [i.id]: e.target.value }))} aria-label={`Rate of ${i.medicineName}`} /> : '—')
              : i.unitPrice == null ? '—' : inr.format(i.unitPrice)}</td>
          </tr>)}</tbody>
        </table></div>
        {problems.length ? <Alert tone="warning">{problems.join('. ')}.</Alert> : null}
        {error ? <Alert tone="error">{error}</Alert> : null}
        <p className="pharmacy-rx-panel__hint">Stock is taken from the batch that expires soonest. Medicines not ticked stay in this list for later.{shelfCount ? ` ${shelfCount} medicine(s) are given from the shelf at the rate you entered; they are listed under "Sold without stock" so the stock can be corrected.` : ' Out of stock but on the shelf? Tick it and enter the rate.'}</p>
        <div className="pharmacy-rx-pay" role="group" aria-label="Payment">
          <label>Payment<select value={method} onChange={(e) => setMethod(e.target.value as PharmacyPaymentMethod)}>{group.admissionNumber ? <option value="inpatient">Add to inpatient bill ({group.admissionNumber}) — pay at discharge</option> : null}<option value="cash">Cash</option><option value="card">Card</option><option value="upi">UPI</option><option value="bank_transfer">Bank transfer</option><option value="credit">Credit (collect later)</option></select></label>
          {method !== 'credit' && method !== 'inpatient' ? <label>Amount received (₹)<input type="number" min="0" step="0.01" placeholder={estimate ? estimate.toFixed(2) : '0.00'} value={received} onChange={(e) => setReceived(e.target.value)} /></label> : null}
          {method !== 'credit' && method !== 'cash' && method !== 'inpatient' ? <label>Reference<input maxLength={120} placeholder="Card last 4 / UPI ref" value={reference} onChange={(e) => setReference(e.target.value)} /></label> : null}
        </div>
        <div className="pharmacy-modal__footer pharmacy-rx-panel__footer">
          <span>{selected.length} of {group.items.length} selected{estimate ? <> · about <strong>{inr.format(estimate)}</strong></> : null}</span>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          {canDispense ? <Button loading={busy} disabled={!selected.length || problems.length > 0} onClick={() => void dispense()}>Dispense & bill</Button> : null}
        </div>
      </>}
    </div>
  </section></div>
}

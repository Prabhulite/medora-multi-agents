import { useEffect } from 'react';
import { PrintDocument, PrintLetterhead, printThen } from '../../components/print/PrintDocument';
import { useLetterhead } from '../../lib/hospital';
import type { LaboratoryOrder } from './laboratory.api';
import { rangeOf } from './labParameters';
import './LabReportSheet.css';

type Addendum = { id: number; createdAt: string; addendum: string; reason: string };

/** "19/Jun/2026 04:04 PM", as on standard Indian lab reports. */
const stamp = (value?: string | null) => {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  const mon = d.toLocaleString('en-GB', { month: 'short' });
  const time = d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase();
  return `${String(d.getDate()).padStart(2, '0')}/${mon}/${d.getFullYear()} ${time}`;
};
const genderLabel = (g?: string | null) => (g ? g[0].toUpperCase() + g.slice(1) : '');

/**
 * Printed laboratory report in the standard lab-report layout (patient box, department heading, boxed test name,
 * Test Name / Result / Unit / Bio. Ref. Interval, abnormal values in bold, signatures, End of Report), on the
 * hospital's own letterhead. Opens the print dialog, where "Save as PDF" is offered, then closes.
 */
export function LabReportPrint({ order, addenda = [], onDone }: { order: LaboratoryOrder; addenda?: Addendum[]; onDone: () => void }) {
  const letterhead = useLetterhead();
  useEffect(() => { const timer = window.setTimeout(() => { printThen(onDone); }, letterhead ? 150 : 2500); return () => window.clearTimeout(timer); }, [letterhead]);

  const final = order.status === 'completed';
  const department = (order.testCategory || 'Laboratory').toUpperCase();
  const ageGender = [order.patientAgeYears != null ? `${order.patientAgeYears} Y` : '', genderLabel(order.patientGender)].filter(Boolean).join('/');
  const rows = order.resultValues?.length
    ? order.resultValues.map((v) => ({ name: v.name, value: v.value, unit: v.unit || '', range: rangeOf(v) || '', flag: v.flag as 'H' | 'L' | null }))
    : [{ name: order.testName, value: order.result || '', unit: order.resultUnit || '', range: order.referenceRange || '', flag: null as 'H' | 'L' | null }];

  return <PrintDocument><article className="print-sheet lr">
    <PrintLetterhead letterhead={letterhead} />

    <section className="lr-patient">
      <dl>
        <div><dt>Name</dt><dd><strong>{order.patientName || `Patient #${order.patientId}`}</strong></dd></div>
        <div><dt>Age/Gender</dt><dd>{ageGender || '—'}</dd></div>
        <div><dt>Patient ID</dt><dd>{order.patientMrdNumber || '—'}</dd></div>
        <div><dt>Sample ID</dt><dd>{order.specimenLabel || '—'}</dd></div>
        <div><dt>Referred By</dt><dd>{order.doctorName || 'Self'}</dd></div>
      </dl>
      <dl>
        <div><dt>Lab No.</dt><dd>{order.orderNumber}</dd></div>
        <div><dt>Registration Date</dt><dd>{stamp(order.orderedAt)}</dd></div>
        <div><dt>Collection Date</dt><dd>{stamp(order.collectedAt)}</dd></div>
        <div><dt>Report Status</dt><dd>{final ? 'Final' : 'Provisional'}</dd></div>
        <div><dt>Report Date</dt><dd>{stamp(order.completedAt || new Date().toISOString())}</dd></div>
      </dl>
    </section>

    <h2 className="lr-dept">{department}</h2>
    <div className="lr-testbox">{order.testName}</div>

    <table className="lr-table">
      <thead><tr><th>Test Name</th><th>Result</th><th>Unit</th><th>Bio. Ref. Interval</th></tr></thead>
      <tbody>
        {(order.resultValues?.length ?? 0) > 1 ? <tr className="lr-group"><td colSpan={4}>{order.testName}</td></tr> : null}
        {rows.map((r) => <tr key={r.name} className={r.flag ? 'is-abnormal' : ''}>
          <td>{r.name}</td>
          <td className="lr-value">{r.value || '—'}{r.flag ? <span className="lr-flag">{r.flag}</span> : null}</td>
          <td>{r.unit}</td>
          <td>{r.range}</td>
        </tr>)}
      </tbody>
    </table>

    {order.remarks ? <p className="lr-note"><strong>Interpretation: </strong>{order.remarks}</p> : null}
    {order.criticalResult ? <p className="lr-note lr-critical"><strong>Critical result: </strong>{order.criticalReason || 'Communicated directly to the treating doctor.'}</p> : null}
    {addenda.length ? <div className="lr-addenda"><strong>Addendum</strong>{addenda.map((a) => <p key={a.id}>{stamp(a.createdAt)}: {a.addendum} <em>(Reason: {a.reason})</em></p>)}</div> : null}
    {!final ? <p className="lr-note"><strong>Provisional report:</strong> not yet released; results may change.</p> : null}

    <p className="lr-end">*** End Of Report ***</p>

    <footer className="lr-foot">
      <span className="lr-correlate">▌ Kindly correlate clinically</span>
      <div className="lr-sign"><span className="lr-sign__line" /><strong>{order.resultedByName || 'Lab Technologist'}</strong><span>Lab Technologist</span></div>
      <div className="lr-sign"><span className="lr-sign__line" /><strong>{order.verifiedByName && order.verifiedByName !== order.resultedByName ? order.verifiedByName : ' '}</strong><span>Consultant Pathologist</span></div>
    </footer>
  </article></PrintDocument>;
}

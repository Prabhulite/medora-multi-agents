import { PrintLetterhead, formatPrintDate } from '../../components/print/PrintDocument';
import type { Letterhead } from '../../lib/hospital';
import type { Patient, Prescription } from '../../types';
import { groupInstructions } from '../../lib/rxInstructions';
import '../op-consult/PrescriptionSheet.css';

/**
 * One letterhead prescription listing every medicine the doctor saved together
 * (for example the take-home medicines written at discharge).
 */
export function PrescriptionListSheet({ patient, items, letterhead }: { patient: Patient; items: Prescription[]; letterhead: Letterhead | null }) {
  const first = items[0];
  const { diagnosis, notes, perLine } = groupInstructions(items.map((item) => item.instructions));
  const lineText = (i: number) => perLine[i];
  const ageSex = [patient.ageYears == null ? null : `${patient.ageYears} Y`, patient.gender ? patient.gender[0].toUpperCase() : null].filter(Boolean).join(' / ');
  return <article className="print-sheet rx-list-print opx">
    <PrintLetterhead letterhead={letterhead} />
    <div className="opx__band"><h2 className="opx__title">Prescription</h2><div className="opx__ref">{formatPrintDate(first?.createdAt, true)}</div></div>
    <section className="print-info">
      <div><span>UHID: </span><strong>{patient.mrdNumber}</strong></div>
      <div><span>Name: </span><strong>{patient.fullName}</strong></div>
      {ageSex ? <div><span>Age / Sex: </span><strong>{ageSex}</strong></div> : null}
      <div><span>Date: </span><strong>{formatPrintDate(first?.createdAt, true)}</strong></div>
      <div><span>Doctor: </span><strong>{first?.prescriberName || '—'}</strong></div>
      {first?.prescriberRegistration ? <div><span>Reg. No: </span><strong>{first.prescriberRegistration}</strong></div> : null}
      {patient.mobileNumber ? <div><span>Mobile: </span><strong>{patient.mobileNumber}</strong></div> : null}
    </section>
    {diagnosis ? <p><strong>Diagnosis:</strong> {diagnosis}</p> : null}
    <h2>Medicines</h2>
    <table>
      <thead><tr><th style={{ width: 24 }}>#</th><th>Medicine</th><th>Dose</th><th>When</th><th>Route</th><th>Days</th><th className="num">Qty</th></tr></thead>
      <tbody>{items.map((item, index) => <tr key={item.id}>
        <td>{index + 1}</td>
        <td><strong>{item.medicineName}</strong>{!item.medicationId ? <span className="opx__outside">Buy outside</span> : null}{lineText(index) ? <><br /><small>{lineText(index)}</small></> : null}{item.status !== 'active' ? <><br /><small>({item.status})</small></> : null}</td>
        <td>{item.dosage || '—'}</td>
        <td>{item.frequency || '—'}</td>
        <td>{item.route || '—'}</td>
        <td>{item.durationDays ?? '—'}</td>
        <td className="num">{item.quantityPrescribed ?? '—'}</td>
      </tr>)}</tbody>
    </table>
    {notes ? <><h2>Advice</h2><p>{notes}</p></> : null}
    <div className="print-signature"><div /><div>{first?.prescriberName || 'Doctor'}<br /><small>Signature</small></div></div>
    <footer className="print-footer"><span>{letterhead?.hospitalName || 'Medora'} · {patient.mrdNumber}</span><span>Printed {formatPrintDate(new Date(), true)}</span></footer>
  </article>;
}

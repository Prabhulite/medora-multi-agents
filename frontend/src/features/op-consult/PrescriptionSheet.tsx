import { PrintLetterhead, formatPrintDate } from '../../components/print/PrintDocument';
import type { RxDetail } from './opConsult.api';
import { frequencyHint } from './rx-rules';

const ageSex = (age: number | null, gender: string | null | undefined) => [age === null ? null : `${age} Y`, gender ? gender[0].toUpperCase() : null].filter(Boolean).join(' / ');

function vitalsLine(v: NonNullable<RxDetail['visit']>['vitals']) {
  return [
    v.bpSystolic && v.bpDiastolic ? `BP ${v.bpSystolic}/${v.bpDiastolic} mmHg` : null,
    v.pulseRate ? `Pulse ${v.pulseRate}/min` : null,
    v.temperatureF ? `Temp ${v.temperatureF} °F` : null,
    v.spo2 ? `SpO2 ${v.spo2}%` : null,
    v.respiratoryRate ? `RR ${v.respiratoryRate}/min` : null,
    v.weightKg ? `Wt ${v.weightKg} kg` : null,
    v.heightCm ? `Ht ${v.heightCm} cm` : null,
    v.bloodSugarMgDl ? `RBS ${v.bloodSugarMgDl} mg/dL` : null,
  ].filter(Boolean).join('   ');
}

/** Out-patient prescription as handed to the patient and the pharmacy. */
export function PrescriptionSheet({ rx }: { rx: RxDetail }) {
  const vitals = rx.visit ? vitalsLine(rx.visit.vitals) : '';
  return <article className="print-sheet rx-print">
    <PrintLetterhead letterhead={rx.hospital} title="OP Prescription" />
    {rx.status === 'cancelled' ? <p className="rx-print__void">CANCELLED — NOT VALID FOR DISPENSING</p> : null}
    <section className="print-info">
      <div><span>UHID: </span><strong>{rx.patient.uhid}</strong></div>
      <div><span>Name: </span><strong>{rx.patient.name}</strong></div>
      <div><span>Age / Sex: </span><strong>{ageSex(rx.patient.ageYears, rx.patient.gender)}</strong></div>
      <div><span>Date: </span><strong>{formatPrintDate(rx.createdAt, true)}</strong></div>
      <div><span>OP No: </span><strong>{rx.visit?.opNumber || rx.visit?.visitNumber || '—'}</strong></div>
      <div><span>Token: </span><strong>{rx.visit?.tokenNumber ?? '—'}</strong></div>
      <div><span>Doctor: </span><strong>{rx.doctor?.name || rx.writtenBy || '—'}</strong></div>
      <div><span>Department: </span><strong>{rx.doctor?.department || rx.visit?.department || '—'}</strong></div>
      <div><span>Rx No: </span><strong>{rx.rxNumber}</strong></div>
      {rx.patient.mobile ? <div><span>Mobile: </span><strong>{rx.patient.mobile}</strong></div> : null}
      {rx.patient.bloodGroup ? <div><span>Blood group: </span><strong>{rx.patient.bloodGroup}</strong></div> : null}
    </section>
    {rx.patient.allergies.length ? <p className="rx-print__allergy"><strong>ALLERGIES:</strong> {rx.patient.allergies.map((a) => a.allergen + (a.reaction ? ` (${a.reaction})` : '')).join(', ')}</p> : null}
    {vitals ? <p className="rx-print__vitals"><strong>Vitals:</strong> {vitals}</p> : null}
    {rx.chiefComplaint ? <p><strong>Complaints:</strong> {rx.chiefComplaint}</p> : null}
    {rx.examinationNotes ? <p><strong>Examination:</strong> {rx.examinationNotes}</p> : null}
    <p><strong>Diagnosis:</strong> {rx.diagnosis}</p>

    <h2>℞ Medicines</h2>
    <table>
      <thead><tr><th style={{ width: 24 }}>#</th><th>Medicine</th><th>Dose</th><th>When <small>(M-A-N)</small></th><th>Days</th><th className="num">Qty</th></tr></thead>
      <tbody>
        {rx.items.map((item, index) => <tr key={item.id}>
          <td>{index + 1}</td>
          <td><strong>{item.medicineName}</strong>{item.genericName && !item.medicineName.startsWith(item.genericName) ? <><br /><small>{item.genericName}</small></> : null}{item.instructions ? <><br /><small>{item.instructions}</small></> : null}</td>
          <td>{item.dosage}{item.route && item.route !== 'oral' ? <><br /><small>{item.route}</small></> : null}</td>
          <td><strong>{item.frequency}</strong>{frequencyHint(item.frequency) ? <><br /><small>{frequencyHint(item.frequency)}</small></> : null}</td>
          <td>{item.durationDays}</td>
          <td className="num">{item.quantity}</td>
        </tr>)}
      </tbody>
    </table>

    {rx.investigations ? <><h2>Investigations advised</h2><p>{rx.investigations}</p></> : null}
    {rx.advice ? <><h2>Advice</h2><p className="rx-print__advice">{rx.advice}</p></> : null}
    {rx.followUpDate ? <p className="rx-print__followup"><strong>Review on:</strong> {formatPrintDate(rx.followUpDate)}</p> : null}

    <div className="print-signature">
      <div><small>M-A-N = Morning - Afternoon - Night. 1-0-1 means one in the morning and one at night.</small></div>
      <div><strong>{rx.doctor?.name || rx.writtenBy || 'Doctor'}</strong>{rx.doctor?.qualification ? <><br />{rx.doctor.qualification}</> : null}{rx.doctor?.registrationNumber ? <><br />Reg. No. {rx.doctor.registrationNumber}</> : null}</div>
    </div>
    <footer className="print-footer"><span>{rx.hospital.hospitalName} · {rx.rxNumber}</span><span>Printed {formatPrintDate(new Date(), true)}</span></footer>
  </article>;
}

import { PrintLetterhead, formatPrintDate } from '../../components/print/PrintDocument';
import type { RxDetail } from './opConsult.api';
import { frequencyHint } from './rx-rules';
import './PrescriptionSheet.css';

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
  ].filter(Boolean);
}

/** Out-patient prescription as handed to the patient and the pharmacy. The letterhead stays clean at the top; the
 * document title, number and date sit in their own band below it. */
export function PrescriptionSheet({ rx }: { rx: RxDetail }) {
  const vitals = rx.visit ? vitalsLine(rx.visit.vitals) : [];
  const doctorName = rx.doctor?.name || rx.writtenBy || 'Doctor';
  const department = rx.doctor?.department || rx.visit?.department || null;
  const outside = rx.items.filter((item) => !item.medicationId).length;
  return <article className="print-sheet opx">
    <PrintLetterhead letterhead={rx.hospital} />

    <div className="opx__band">
      <h2 className="opx__title">Outpatient Prescription</h2>
      <div className="opx__ref"><span>No.</span> <strong>{rx.rxNumber}</strong><span className="opx__dot">·</span>{formatPrintDate(rx.createdAt, true)}</div>
    </div>
    {rx.status === 'cancelled' ? <p className="opx__void">CANCELLED — NOT VALID FOR DISPENSING</p> : null}

    <section className="opx__patient">
      <dl>
        <div><dt>Patient</dt><dd><strong>{rx.patient.name}</strong>{ageSex(rx.patient.ageYears, rx.patient.gender) ? <span className="opx__muted"> · {ageSex(rx.patient.ageYears, rx.patient.gender)}</span> : null}</dd></div>
        <div><dt>UHID</dt><dd><strong>{rx.patient.uhid}</strong></dd></div>
        {rx.patient.mobile ? <div><dt>Mobile</dt><dd>{rx.patient.mobile}</dd></div> : null}
        <div><dt>OP No.</dt><dd>{rx.visit?.opNumber || rx.visit?.visitNumber || '—'}{rx.visit?.tokenNumber ? <span className="opx__muted"> · Token {rx.visit.tokenNumber}</span> : null}</dd></div>
        <div><dt>Consultant</dt><dd><strong>{doctorName}</strong>{department ? <span className="opx__muted"> · {department}</span> : null}</dd></div>
        {rx.patient.bloodGroup ? <div><dt>Blood group</dt><dd>{rx.patient.bloodGroup}</dd></div> : null}
      </dl>
    </section>

    {rx.patient.allergies.length ? <p className="opx__allergy"><strong>Allergies:</strong> {rx.patient.allergies.map((a) => a.allergen + (a.reaction ? ` (${a.reaction})` : '')).join(', ')}</p> : null}

    <section className="opx__clinical">
      {vitals.length ? <div className="opx__row"><span>Vitals</span><p>{vitals.join('  ·  ')}</p></div> : null}
      {rx.chiefComplaint ? <div className="opx__row"><span>Complaints</span><p>{rx.chiefComplaint}</p></div> : null}
      {rx.examinationNotes ? <div className="opx__row"><span>Examination</span><p>{rx.examinationNotes}</p></div> : null}
      <div className="opx__row opx__row--dx"><span>Diagnosis</span><p><strong>{rx.diagnosis}</strong></p></div>
    </section>

    {rx.items.length ? <>
      <h3 className="opx__section">Medicines</h3>
      <table className="opx__meds">
        <thead><tr><th className="opx__n">#</th><th>Medicine</th><th>Dose</th><th>When <small>(M-A-N)</small></th><th>Duration</th><th className="num">Qty</th></tr></thead>
        <tbody>
          {rx.items.map((item, index) => <tr key={item.id}>
            <td className="opx__n">{index + 1}</td>
            <td>
              <strong>{item.medicineName}</strong>{!item.medicationId ? <span className="opx__outside">Buy outside</span> : null}
              {item.genericName && !item.medicineName.startsWith(item.genericName) ? <small>{item.genericName}</small> : null}
              {item.instructions ? <small className="opx__instr">{item.instructions}</small> : null}
            </td>
            <td>{item.dosage}{item.route && item.route !== 'oral' ? <small>{item.route}</small> : null}</td>
            <td><strong>{item.frequency}</strong>{frequencyHint(item.frequency) ? <small>{frequencyHint(item.frequency)}</small> : null}</td>
            <td>{item.durationDays ? `${item.durationDays} day${item.durationDays === 1 ? '' : 's'}` : '—'}</td>
            <td className="num">{item.quantity}</td>
          </tr>)}
        </tbody>
      </table>
      {outside ? <p className="opx__note">Medicines marked “Buy outside” are not stocked by the hospital pharmacy.</p> : null}
    </> : null}

    {rx.investigations ? <><h3 className="opx__section">Investigations advised</h3><p className="opx__text">{rx.investigations}</p></> : null}
    {rx.advice ? <><h3 className="opx__section">Advice</h3><p className="opx__text opx__advice">{rx.advice}</p></> : null}
    {rx.followUpDate ? <p className="opx__review">Review on <strong>{formatPrintDate(rx.followUpDate)}</strong></p> : null}

    <div className="opx__sign">
      <p className="opx__legend">M-A-N = Morning · Afternoon · Night. “1-0-1” means one in the morning and one at night.</p>
      <div className="opx__doctor">
        <strong>{doctorName}</strong>
        {rx.doctor?.qualification ? <span>{rx.doctor.qualification}</span> : null}
        {rx.doctor?.registrationNumber ? <span>Reg. No. {rx.doctor.registrationNumber}</span> : null}
      </div>
    </div>

    <footer className="opx__footer">
      <span>{rx.hospital.hospitalName} · Prescription No. {rx.rxNumber}</span>
      <span>Printed {formatPrintDate(new Date(), true)}</span>
    </footer>
  </article>;
}

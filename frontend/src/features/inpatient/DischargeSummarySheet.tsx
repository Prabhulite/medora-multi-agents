import type { ReactNode } from 'react';
import { PrintLetterhead, formatPrintDate } from '../../components/print/PrintDocument';
import type { Letterhead } from '../../lib/hospital';
import type { DischargeMedicationReview, DischargeReport } from './inpatient.api';

const ageSex = (a: DischargeReport['admission']) => [a.ageYears == null ? null : `${a.ageYears} Y`, a.gender ? a.gender[0].toUpperCase() + a.gender.slice(1) : null].filter(Boolean).join(' / ');
const vitalsText = (v: DischargeReport['vitals']['first']) => v ? [
  v.systolicBp && v.diastolicBp ? `BP ${v.systolicBp}/${v.diastolicBp} mmHg` : null,
  v.pulseBpm ? `Pulse ${v.pulseBpm}/min` : null,
  v.temperatureC ? `Temp ${v.temperatureC} °C` : null,
  v.spo2Percent != null ? `SpO2 ${v.spo2Percent}%` : null,
].filter(Boolean).join('   ') : '';

/** A titled block that is left out of the printout when it has nothing to say. */
function Block({ title, children, show = true }: { title: string; children: ReactNode; show?: boolean }) {
  if (!show) return null;
  return <section className="ds-block"><h2>{title}</h2>{children}</section>;
}
const Text = ({ value }: { value: string | null | undefined }) => <p className="ds-text">{value}</p>;

/** Printed discharge summary on the hospital letterhead, built from the doctor's notes and the whole stay's records. */
export function DischargeSummarySheet({ report, review, letterhead }: { report: DischargeReport; review: DischargeMedicationReview | null; letterhead: Letterhead | null }) {
  const a = report.admission;
  const d = a.details ?? {};
  const takeHome = Array.isArray(d.medications) ? d.medications : [];
  const continued = review?.items.filter((i) => i.decision === 'continue') ?? [];
  const stopped = review?.items.filter((i) => i.decision === 'stop') ?? [];
  const homeContinued = review?.homeItems?.filter((i) => i.decision === 'continue') ?? [];
  return <article className="print-sheet ds-sheet">
    <PrintLetterhead letterhead={letterhead} title="Discharge Summary" />
    <section className="print-info">
      <div><span>Patient: </span><strong>{a.patientName}</strong></div>
      <div><span>UHID: </span><strong>{a.uhid}</strong></div>
      <div><span>Age / Sex: </span><strong>{ageSex(a) || '—'}</strong></div>
      <div><span>IP No: </span><strong>{a.admissionNumber}</strong></div>
      <div><span>Admitted: </span><strong>{formatPrintDate(a.admittedAt, true)}</strong></div>
      <div><span>Discharged: </span><strong>{a.dischargedAt ? formatPrintDate(a.dischargedAt, true) : 'Not yet'}</strong></div>
      <div><span>Stay: </span><strong>{a.lengthOfStayDays} day{a.lengthOfStayDays > 1 ? 's' : ''}</strong></div>
      <div><span>Ward / Bed: </span><strong>{a.wardName} / {a.bedNumber}</strong></div>
      <div><span>Consultant: </span><strong>{a.doctorName || '—'}</strong></div>
      {a.departmentName ? <div><span>Department: </span><strong>{a.departmentName}</strong></div> : null}
      {report.patient.mobile ? <div><span>Mobile: </span><strong>{report.patient.mobile}</strong></div> : null}
      {a.bloodGroup ? <div><span>Blood group: </span><strong>{a.bloodGroup}</strong></div> : null}
    </section>
    {report.patient.address ? <p className="ds-address"><span>Address: </span>{report.patient.address}</p> : null}
    <p className="ds-allergy"><strong>Allergies: </strong>{report.patient.allergies.length ? report.patient.allergies.map((x) => `${x.allergen}${x.reaction ? ` (${x.reaction})` : ''}`).join(', ') : 'No known allergies recorded'}</p>

    <Block title="Final diagnosis"><Text value={a.dischargeDiagnosis || 'Not recorded'} /></Block>
    <Block title="Presenting complaints / reason for admission" show={Boolean(d.presentingComplaints || a.reason)}><Text value={d.presentingComplaints || a.reason} /></Block>
    <Block title="History of present illness" show={Boolean(d.historyAndExamination)}><Text value={d.historyAndExamination} /></Block>
    <Block title="Past history" show={Boolean(d.pastHistory)}><Text value={d.pastHistory} /></Block>
    <Block title="General examination" show={Boolean(d.generalExamination)}><Text value={d.generalExamination} /></Block>
    <Block title="Vitals" show={Boolean(report.vitals.first)}>
      <p className="ds-text">On admission: {vitalsText(report.vitals.first)}</p>
      {report.vitals.last ? <p className="ds-text">At discharge: {vitalsText(report.vitals.last)}</p> : null}
    </Block>
    <Block title="Course in hospital"><Text value={a.dischargeSummary || 'Not recorded'} /></Block>
    <Block title="Treatment given" show={Boolean(d.treatmentGiven)}><Text value={d.treatmentGiven} /></Block>
    <Block title="Investigations" show={report.labs.length > 0}>
      <table><thead><tr><th>Test</th><th>Result</th><th>Reference range</th><th>Date</th></tr></thead>
        <tbody>{report.labs.map((l, i) => <tr key={i}><td>{l.testName}</td><td><strong>{l.resultValue}{l.resultUnit ? ` ${l.resultUnit}` : ''}</strong>{l.critical ? ' (critical)' : ''}</td><td>{l.referenceRange || '—'}</td><td>{formatPrintDate(l.resultAt)}</td></tr>)}</tbody>
      </table>
    </Block>
    <Block title="Imaging" show={report.imaging.length > 0}>
      {report.imaging.map((r, i) => <p className="ds-text" key={i}><strong>{r.studyName}</strong> ({formatPrintDate(r.reportedAt)}): {r.impression || 'Report on file'}</p>)}
    </Block>
    <Block title="Procedures / surgery" show={report.surgeries.length > 0 || Boolean(d.proceduresDone)}>
      {report.surgeries.map((s, i) => <div className="ds-surgery" key={i}><p className="ds-text"><strong>{s.procedure}</strong> on {formatPrintDate(s.startedAt || s.completedAt)}{s.surgeonName ? ` by ${s.surgeonName}` : ''}{s.anaesthesiaType ? ` under ${s.anaesthesiaType.toLowerCase()}` : ''}{s.outcome ? ` - ${s.outcome}` : ''}</p>{s.operativeNotes ? <p className="ds-text"><em>Operative notes:</em> {s.operativeNotes}</p> : null}{s.implants ? <p className="ds-text"><em>Implants:</em> {s.implants}</p> : null}</div>)}
      {d.proceduresDone ? <Text value={d.proceduresDone} /> : null}
    </Block>
    <Block title="Condition at discharge"><Text value={d.conditionAtDischarge || 'Not recorded'} /></Block>

    <Block title="Medicines to continue at home" show={takeHome.length + continued.length + homeContinued.length > 0 || Boolean(a.dischargeMedications)}>
      {/* Prescribed at discharge. */}
      {takeHome.length ? <table className="ds-rx"><thead><tr><th>#</th><th>Medicine</th><th>Dose</th><th>Frequency</th><th>When</th><th>Days</th><th>Instructions</th></tr></thead>
        <tbody>{takeHome.map((m, i) => <tr key={`rx-${i}`}><td>{i + 1}</td><td><strong>{m.medicineName}</strong></td><td>{m.dose || '—'}</td><td>{m.frequency || '—'}</td><td>{m.timing || '—'}</td><td>{m.days != null ? m.days : '—'}</td><td>{m.instructions || ''}</td></tr>)}</tbody>
      </table> : null}
      {continued.length + homeContinued.length > 0 ? <table><thead><tr><th>#</th><th>Medicine</th><th>Dose / frequency</th><th>Instructions</th></tr></thead>
        <tbody>{[...continued, ...homeContinued].map((m, i) => <tr key={`${m.id}-${i}`}><td>{i + 1}</td><td><strong>{m.medicineName}</strong></td><td>{[m.dosage, m.frequency, m.route].filter(Boolean).join(' · ')}</td><td>{m.instructions}</td></tr>)}</tbody>
      </table> : null}
      {a.dischargeMedications ? <Text value={a.dischargeMedications} /> : null}
    </Block>
    <Block title="Medicines stopped" show={stopped.length > 0}>
      <p className="ds-text">{stopped.map((m) => `${m.medicineName}${m.reason ? ` (${m.reason})` : ''}`).join('; ')}</p>
    </Block>
    <Block title="Advice" show={Boolean(d.dietAndActivity || a.followUpInstructions)}>
      {d.dietAndActivity ? <Text value={d.dietAndActivity} /> : null}
      {a.followUpInstructions ? <Text value={a.followUpInstructions} /> : null}
    </Block>
    {d.reviewDate ? <p className="ds-review"><strong>Review on:</strong> {formatPrintDate(d.reviewDate)} with {a.doctorName || 'the consultant'}</p> : null}
    {d.warningSigns ? <p className="ds-warning"><strong>Come back immediately if:</strong> {d.warningSigns}</p> : null}

    <div className="print-signature">
      <div><small>Prepared by {a.dischargedByName || '—'}. Please bring this summary to every follow-up visit.</small></div>
      <div><strong>{a.doctorName || 'Consultant'}</strong>{a.doctorQualification ? <><br />{a.doctorQualification}</> : null}{a.doctorRegistration ? <><br />Reg. No. {a.doctorRegistration}</> : null}</div>
    </div>
    <footer className="print-footer"><span>{letterhead?.hospitalName} · {a.admissionNumber} · UHID {a.uhid}</span><span>Printed {formatPrintDate(new Date(), true)}</span></footer>
  </article>;
}

import { useEffect, useState } from 'react';
import { PrintDocument, PrintLetterhead, formatPrintDate, printThen } from '../../components/print/PrintDocument';
import { useLetterhead } from '../../lib/hospital';
import { clinicalApi } from '../clinical/clinical.api';
import { laboratoryApi, type LaboratoryOrder } from '../laboratory/laboratory.api';
import { opConsultApi, type RxSummary } from '../op-consult/opConsult.api';
import type { Patient } from '../../types';
import './ClinicalSummaryPrint.css';

type Allergy = { id: number; allergen: string; reaction: string | null; severity: string | null };

/**
 * Printed clinical summary on the hospital letterhead: patient details, allergies, recent prescriptions and recent
 * sent lab results. Loads what it needs, opens the print dialog (where "Save as PDF" is offered), then closes.
 */
export function ClinicalSummaryPrint({ patient, onDone }: { patient: Patient; onDone: () => void }) {
  const letterhead = useLetterhead();
  const [allergies, setAllergies] = useState<Allergy[] | null>(null);
  const [rx, setRx] = useState<RxSummary[] | null>(null);
  const [labs, setLabs] = useState<LaboratoryOrder[] | null>(null);

  useEffect(() => {
    void clinicalApi.listAllergies(patient.id).then(setAllergies).catch(() => setAllergies([]));
    void opConsultApi.patientRx(patient.id).then(setRx).catch(() => setRx([]));
    void laboratoryApi.listOrders(patient.id).then(setLabs).catch(() => setLabs([]));
  }, [patient.id]);

  const ready = allergies !== null && rx !== null && labs !== null;
  useEffect(() => {
    if (!ready) return;
    const timer = window.setTimeout(() => { printThen(onDone); }, letterhead ? 200 : 2500);
    return () => window.clearTimeout(timer);
  }, [ready, letterhead]);

  const recentRx = (rx ?? []).filter((r) => r.status === 'active').slice(0, 5);
  const sentLabs = (labs ?? []).filter((o) => o.status === 'completed' && o.result).slice(0, 10);
  const address = [patient.addressLine, patient.city, patient.district, patient.state].filter(Boolean).join(', ');
  const age = patient.ageYears != null ? `${patient.ageYears}${patient.ageIsApproximate ? ' (approx)' : ''} yrs` : '—';

  return <PrintDocument><article className="print-sheet cs-sheet">
    <PrintLetterhead letterhead={letterhead} title="Clinical Summary" />
    <dl className="cs-grid">
      <div><dt>Patient</dt><dd>{patient.fullName}</dd></div>
      <div><dt>UHID</dt><dd>{patient.mrdNumber}</dd></div>
      <div><dt>Age / Sex</dt><dd>{age} / {patient.gender ? patient.gender[0].toUpperCase() + patient.gender.slice(1) : '—'}</dd></div>
      <div><dt>Date of birth</dt><dd>{patient.dateOfBirth ? formatPrintDate(patient.dateOfBirth) : '—'}</dd></div>
      <div><dt>Blood group</dt><dd>{patient.bloodGroup || '—'}</dd></div>
      <div><dt>Mobile</dt><dd>{patient.mobileNumber || '—'}</dd></div>
      <div className="cs-wide"><dt>Address</dt><dd>{address || '—'}</dd></div>
      <div><dt>Registered</dt><dd>{formatPrintDate(patient.registrationAt || patient.createdAt)}</dd></div>
      <div><dt>Last visit</dt><dd>{patient.latestVisitAt ? formatPrintDate(patient.latestVisitAt) : '—'}</dd></div>
    </dl>

    <section className={`cs-box ${allergies?.length ? 'is-alert' : ''}`}>
      <strong>Allergies: </strong>{allergies?.length ? allergies.map((a) => [a.allergen, a.reaction, a.severity].filter(Boolean).join(' – ')).join('; ') : 'No known allergies recorded'}
    </section>

    <h2>Recent prescriptions</h2>
    {recentRx.length ? recentRx.map((r) => <div key={r.id} className="cs-rx">
      <p className="cs-rx__head"><strong>{formatPrintDate(r.createdAt)}</strong> · {r.rxNumber}{r.doctorName ? ` · ${r.doctorName}` : ''}</p>
      <p><strong>Diagnosis:</strong> {r.diagnosis}{r.chiefComplaint ? <> · <strong>Complaint:</strong> {r.chiefComplaint}</> : null}</p>
      {r.items.length ? <table><thead><tr><th>Medicine</th><th>Dose</th><th>When</th><th>Days</th></tr></thead>
        <tbody>{r.items.map((m, i) => <tr key={i}><td>{m.medicineName}</td><td>{m.dosage || '—'}</td><td>{m.frequency || '—'}</td><td>{m.durationDays ?? '—'}</td></tr>)}</tbody></table> : <p className="cs-muted">No medicines.</p>}
      {r.advice ? <p><strong>Advice:</strong> {r.advice}</p> : null}
    </div>) : <p className="cs-muted">No prescriptions recorded.</p>}

    <h2>Recent laboratory results</h2>
    {sentLabs.length ? <table><thead><tr><th>Date</th><th>Test</th><th>Result</th></tr></thead>
      <tbody>{sentLabs.map((o) => <tr key={o.id}><td className="cs-nowrap">{formatPrintDate(o.completedAt || o.orderedAt)}</td><td>{o.testName}</td><td>{o.result}{o.resultUnit ? ` ${o.resultUnit}` : ''}</td></tr>)}</tbody></table>
      : <p className="cs-muted">No laboratory results sent yet.</p>}

    <footer className="cs-foot"><span>{patient.fullName} · UHID {patient.mrdNumber}</span><span>Printed {formatPrintDate(new Date(), true)}</span></footer>
  </article></PrintDocument>;
}

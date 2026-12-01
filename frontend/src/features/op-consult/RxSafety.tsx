import { useEffect, useMemo, useRef, useState } from 'react';
import { opConsultApi, type SafetyAlert, type SafetyReview } from './opConsult.api';
import type { RxLine } from './RxPad';
import { linesToItems } from './RxPad';

export const MIN_SAFETY_REASON = 10;

const LABEL: Record<SafetyAlert['severity'], string> = { major: 'Serious', moderate: 'Caution', info: 'Note' };

/**
 * Live prescribing-safety review under the Rx pad: interactions (also with medicines the patient already takes),
 * duplicates, daily dose limits, once-weekly drugs, age cautions and allergies. Serious alerts ask for a reason,
 * which is saved with the prescription and kept in the patient's audit log.
 */
export function RxSafety({ patientId, lines, reason, onReason, onReview, disabled }: {
  patientId: number; lines: RxLine[]; reason: string; onReason: (value: string) => void;
  onReview?: (review: SafetyReview | null) => void; disabled?: boolean;
}) {
  const [review, setReview] = useState<SafetyReview | null>(null);
  const [checking, setChecking] = useState(false);
  const [failed, setFailed] = useState(false);
  const request = useRef(0);
  const items = useMemo(() => linesToItems(lines).map(({ medicationId, medicineName, dosage, frequency }) => ({ medicationId, medicineName: medicineName ?? null, dosage, frequency })), [lines]);
  const signature = JSON.stringify(items);

  useEffect(() => {
    const id = ++request.current;
    if (!items.length) { setReview(null); onReview?.(null); setFailed(false); return; }
    setChecking(true);
    const timer = window.setTimeout(() => {
      opConsultApi.safetyCheck(patientId, items)
        .then((result) => { if (id === request.current) { setReview(result); onReview?.(result); setFailed(false); } })
        .catch(() => { if (id === request.current) { setFailed(true); onReview?.(null); } })
        .finally(() => { if (id === request.current) setChecking(false); });
    }, 350);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- signature covers items
  }, [patientId, signature]);

  if (!lines.length) return null;
  const alerts = review?.alerts ?? [];
  const majors = alerts.filter((a) => a.severity === 'major' && a.kind !== 'allergy');
  const short = reason.trim().length < MIN_SAFETY_REASON;

  return <section className="rx-safety" aria-label="Prescribing safety" aria-live="polite">
    <header className="rx-safety__head">
      <strong>Safety check</strong>
      <span className="rx-safety__status">
        {checking ? 'Checking…' : failed ? 'Could not check right now — the check runs again when you save.' : alerts.length ? `${alerts.length} alert${alerts.length === 1 ? '' : 's'}` : 'No interactions, duplicates or dose problems found'}
      </span>
    </header>
    {review?.currentMedicines.length ? <p className="rx-safety__meta">Also checked against current medicines: {review.currentMedicines.join(', ')}</p> : null}
    {alerts.length ? <ul className="rx-safety__list">
      {alerts.map((alert, i) => <li key={`${alert.title}-${i}`} className={`rx-safety__alert rx-safety__alert--${alert.severity}`}>
        <span className="rx-safety__badge">{alert.kind === 'allergy' ? 'Allergy' : LABEL[alert.severity]}</span>
        <div>
          <strong>{alert.title}</strong>{alert.medicines.length ? <span className="rx-safety__meds"> — {alert.medicines.join(' + ')}</span> : null}
          <p>{alert.advice}</p>
        </div>
      </li>)}
    </ul> : null}
    {review?.uncheckedMedicines.length ? <p className="rx-safety__meta">Not recognised, so not checked: {review.uncheckedMedicines.join(', ')}. Check these yourself.</p> : null}
    {majors.length ? <label className="rx-safety__reason">
      <span>Reason to go ahead despite {majors.length === 1 ? 'the serious alert' : `${majors.length} serious alerts`} <em>(saved in the patient record)</em></span>
      <textarea value={reason} disabled={disabled} maxLength={500} rows={2} placeholder="e.g. Short course, INR checked today; specialist advised"
        onChange={(e) => onReason(e.target.value)} aria-invalid={short} />
      {short ? <small>At least {MIN_SAFETY_REASON} characters, or change the prescription.</small> : null}
    </label> : null}
    <p className="rx-safety__foot">Checks common high-risk problems only. It does not replace clinical judgement.</p>
  </section>;
}

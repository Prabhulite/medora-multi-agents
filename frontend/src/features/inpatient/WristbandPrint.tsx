import { useEffect, useState } from 'react';
import { Code128 } from '../../components/ui/Code128';
import { PrintDocument, printThen } from '../../components/print/PrintDocument';
import { getErrorMessage } from '../../lib/api';
import { inpatientApi, type WristbandData } from './inpatient.api';

/**
 * Inpatient wristband: name, UHID, age/sex, ward/bed and a Code 128 barcode of the admission number that the ward
 * scanner reads before each medicine. A red allergy band is shown when allergies are recorded.
 * Sized for a 25 mm × 250 mm wristband label; on an A4/label printer, print and cut along the border.
 */
export function WristbandPrint({ admissionId, onDone }: { admissionId: number; onDone: () => void }) {
  const [data, setData] = useState<WristbandData | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    inpatientApi.wristband(admissionId).then((d) => { if (active) setData(d); }).catch((err) => { if (active) setError(getErrorMessage(err, 'Unable to load wristband')); });
    return () => { active = false; };
  }, [admissionId]);
  useEffect(() => {
    if (!data) return;
    const timer = window.setTimeout(() => printThen(onDone), 150);
    return () => window.clearTimeout(timer);
  }, [data, onDone]);
  useEffect(() => { if (error) { window.alert(error); onDone(); } }, [error, onDone]);
  if (!data) return null;
  const sex = data.gender ? data.gender.charAt(0).toUpperCase() : '';
  return <PrintDocument>
    <div className="wristband">
      <div className="wristband__text">
        <strong className="wristband__name">{data.patientName}</strong>
        <span>UHID {data.mrdNumber} · {[data.age, sex].filter(Boolean).join(' / ')}{data.bloodGroup ? ` · ${data.bloodGroup}` : ''}</span>
        <span>{data.admissionNumber} · {data.wardName ?? ''}{data.bedNumber ? ` / Bed ${data.bedNumber}` : ''} · Adm {new Date(data.admittedAt).toLocaleDateString()}</span>
        {data.doctorName ? <span>Dr: {data.doctorName}</span> : null}
      </div>
      {data.allergies.length ? <div className="wristband__allergy">ALLERGY: {data.allergies.join(', ')}</div> : null}
      <Code128 className="wristband__barcode" value={data.barcode} height={44} moduleWidth={1.6} />
    </div>
  </PrintDocument>;
}

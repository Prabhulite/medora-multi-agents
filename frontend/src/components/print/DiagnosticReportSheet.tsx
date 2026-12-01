import type { ReactNode } from 'react';
import { PrintLetterhead, formatPrintDate } from './PrintDocument';
import type { Letterhead } from '../../lib/hospital';

export interface DiagnosticReportField { label: string; value: ReactNode }

/**
 * Letterhead report for a laboratory investigation or an imaging study: patient and order details, the result or
 * report body, addenda, and signature lines. Printed through PrintDocument so only this sheet reaches the paper.
 */
export function DiagnosticReportSheet({ letterhead, title, fields, children, signatures, footerRef }: {
  letterhead: Letterhead | null; title: string; fields: DiagnosticReportField[]; children: ReactNode; signatures: string[]; footerRef: string;
}) {
  return <article className="print-sheet dx-report">
    <PrintLetterhead letterhead={letterhead} title={title} />
    <section className="print-info">
      {fields.filter((f) => f.value !== null && f.value !== undefined && f.value !== '').map((f) => <div key={f.label}><span>{f.label}: </span><strong>{f.value}</strong></div>)}
    </section>
    {children}
    <div className="print-signature dx-report__signatures">
      {signatures.map((s) => <div key={s}>{s}</div>)}
    </div>
    <p className="dx-report__end"><small>— End of report — This report relates only to the sample / study described above and should be interpreted with the clinical findings.</small></p>
    <footer className="print-footer"><span>{letterhead?.hospitalName || 'Medora'} · {footerRef}</span><span>Printed {formatPrintDate(new Date(), true)}</span></footer>
  </article>;
}

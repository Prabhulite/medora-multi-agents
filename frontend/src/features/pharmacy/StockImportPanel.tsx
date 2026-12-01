import { useRef, useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { getErrorMessage } from '../../lib/api';
import { buildXlsx, downloadBlob, readSpreadsheet } from '../../lib/spreadsheet';
import { pharmacyApi, type StockImportResult } from './pharmacy.api';
import { sheetToImportRows, TEMPLATE_COLUMNS, type ImportRow } from './stockImport';

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
const showDate = (iso: string) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

export function downloadStockTemplate() {
  downloadBlob(buildXlsx([TEMPLATE_COLUMNS.map((c) => c.header)], { sheetName: 'Stock', widths: TEMPLATE_COLUMNS.map((c) => c.width) }), 'medora-stock-import-template.xlsx');
}

/** Upload an Excel / CSV stock sheet, see every row checked, then receive it all in one go. */
export function StockImportPanel({ onClose, onImported }: { onClose: () => void; onImported: (message: string) => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [columns, setColumns] = useState<string[]>([]);
  const [reference, setReference] = useState('');
  // The hospital keeps stock in its own pharmacy software: a sheet is normally today's full stock (replace).
  const [mode, setMode] = useState<'replace' | 'add'>('replace');
  const [result, setResult] = useState<StockImportResult | null>(null);
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const choose = async (file: File | undefined) => {
    if (!file) return;
    setError(''); setResult(null); setRows([]); setFileName(file.name); setBusy(true);
    try {
      const parsed = sheetToImportRows(await readSpreadsheet(file));
      if (parsed.missing.length) throw new Error(`These columns were not found: ${parsed.missing.join(', ')}. Use the template, or rename the column headings in your sheet.`);
      if (!parsed.rows.length) throw new Error('The sheet has headings but no medicine rows.');
      if (parsed.rows.length > 2000) throw new Error(`The sheet has ${parsed.rows.length} rows. Split it into files of up to 2000 rows.`);
      setRows(parsed.rows);
      setColumns(Object.values(parsed.columns) as string[]);
      const preview = await pharmacyApi.importStock(parsed.rows, false, reference.trim() || null);
      setResult(preview); setOnlyProblems(preview.summary.errors > 0);
    } catch (err) {
      setError(err instanceof Error && !('isAxiosError' in err) ? err.message : getErrorMessage(err, 'Unable to read the file'));
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const recheck = async () => { setBusy(true); setError(''); try { setResult(await pharmacyApi.importStock(rows, false, reference.trim() || null)); } catch (err) { setError(getErrorMessage(err, 'Unable to check the sheet')); } finally { setBusy(false); } };

  // skipErrors: import the good rows and leave the red ones out.
  const save = async (skipErrors = false) => {
    setBusy(true); setError('');
    try {
      const done = await pharmacyApi.importStock(rows, true, reference.trim() || null, skipErrors, mode);
      const imported = done.summary.rows - (skipErrors ? done.summary.errors : 0);
      onImported(`Imported ${imported} row(s): ${done.summary.units} units worth ${inr.format(done.summary.value)}${done.summary.newMedicines ? `, ${done.summary.newMedicines} new medicine(s) added to the list` : ''}${skipErrors && done.summary.errors ? `. ${done.summary.errors} row(s) with problems were left out` : ''}${mode === 'replace' ? `. Stock now matches the sheet${done.summary.zeroedBatches ? ` (${done.summary.zeroedBatches} batch(es) not in the sheet set to 0)` : ''}` : ''}.`);
    } catch (err) { setError(getErrorMessage(err, 'Import failed. Nothing was saved.')); } finally { setBusy(false); }
  };

  const shown = result ? result.rows.filter((r) => !onlyProblems || r.status === 'error') : [];
  return <div className="pharmacy-modal-backdrop" role="presentation" onClick={onClose}><section className="pharmacy-modal pharmacy-import" role="dialog" aria-modal="true" aria-labelledby="stock-import-title" onClick={(event) => event.stopPropagation()}>
    <div className="pharmacy-modal__header"><div><span className="pharmacy-eyebrow">EXCEL IMPORT</span><h2 id="stock-import-title">Import stock from Excel</h2></div><button type="button" onClick={onClose} aria-label="Close import">×</button></div>
    <div className="pharmacy-form">
      <ol className="pharmacy-import__steps">
        <li><strong>Get the template</strong> <Button size="sm" variant="secondary" onClick={downloadStockTemplate}>Download template (.xlsx)</Button><small>Or use your supplier / old software sheet: columns like Item name, Batch, Exp, Qty, Rate, MRP are recognised.</small></li>
        <li><strong>Fill one row per batch.</strong> <small>Generic name and Form are best for new medicines; if your sheet has none, the product name is used and the form is read from it (TAB, SYRUP, GEL…). Expiry can be 31/12/2027 or 12/2027. Stock reports from billing software work too: title lines and Sub Total / Grand Total rows are skipped, a missing batch is made up, and items without expiry are kept as non-expiring.</small></li>
        <li><strong>Upload and check.</strong> Nothing is saved until you press Import.</li>
      </ol>
      <fieldset className="pharmacy-import__mode">
        <legend>What is this sheet?</legend>
        <label><input type="radio" name="import-mode" checked={mode === 'replace'} onChange={() => setMode('replace')} /> <span><strong>Today's full stock</strong> from the pharmacy software · Medora's stock is set to match the sheet (items not in the sheet become 0)</span></label>
        <label><input type="radio" name="import-mode" checked={mode === 'add'} onChange={() => setMode('add')} /> <span><strong>New purchases</strong> · quantities are added to the stock already in Medora</span></label>
      </fieldset>
      <div className="pharmacy-import__pick">
        <Input label="Supplier invoice / GRN no. (optional)" value={reference} maxLength={160} onChange={(event) => setReference(event.target.value)} placeholder="e.g. INV-2231 · ABC Pharma" />
        <input ref={fileRef} type="file" accept=".xlsx,.csv" hidden onChange={(event) => void choose(event.target.files?.[0])} />
        <Button loading={busy && !result} onClick={() => fileRef.current?.click()}>{fileName ? 'Choose another file' : 'Choose Excel / CSV file'}</Button>
      </div>
      {fileName ? <p className="pharmacy-import__file">File: <strong>{fileName}</strong>{columns.length ? <> · columns used: {columns.join(', ')}</> : null}</p> : null}
      {error && <Alert tone="error">{error}</Alert>}
      {result ? <>
        <div className="pharmacy-import__summary">
          <span><strong>{result.summary.rows}</strong> rows</span>
          <span className={result.summary.errors ? 'is-bad' : 'is-good'}><strong>{result.summary.errors}</strong> with problems</span>
          <span><strong>{result.summary.newMedicines}</strong> new medicines</span>
          <span><strong>{result.summary.units}</strong> units</span>
          <span><strong>{inr.format(result.summary.value)}</strong> purchase value</span>
          {result.summary.errors ? <label><input type="checkbox" checked={onlyProblems} onChange={(event) => setOnlyProblems(event.target.checked)} /> Show only problems</label> : null}
        </div>
        {result.summary.errors ? <Alert tone="warning">{result.summary.errors} row(s) in red cannot be imported. Fix them in Excel and choose the file again, or press <strong>Import good rows</strong> to bring in the other {result.summary.rows - result.summary.errors} now and leave the red ones out. You can also <button type="button" className="pharmacy-import__link" onClick={() => void recheck()}>check again</button> after changing the invoice number.</Alert> : <Alert tone="success">All rows look good. Press Import to add them to stock.</Alert>}
        <div className="pharmacy-import__table"><table>
          <thead><tr><th>Row</th><th>Medicine</th><th>Batch</th><th>Expiry</th><th>Qty</th><th>Purchase</th><th>MRP</th><th>Check</th></tr></thead>
          <tbody>{shown.map((r) => <tr key={r.row} className={r.status === 'error' ? 'is-bad' : ''}>
            <td>{r.row}</td><td>{r.medicineName}{r.isNewMedicine && r.status === 'ok' ? <small className="pharmacy-import__new">NEW</small> : null}</td><td>{r.batchNumber || '—'}</td><td>{showDate(r.expiryDate)}</td><td>{r.quantity || '—'}</td><td>{inr.format(r.purchasePrice)}</td><td>{inr.format(r.sellingPrice)}</td><td>{r.message}</td>
          </tr>)}</tbody>
        </table></div>
      </> : null}
      <div className="pharmacy-modal__footer"><Button variant="secondary" onClick={onClose}>Cancel</Button>{result && result.summary.errors > 0 && result.summary.errors < result.summary.rows ? <Button loading={busy && !!result} onClick={() => void save(true)}>Import {result.summary.rows - result.summary.errors} good row(s)</Button> : <Button loading={busy && !!result} disabled={!result || result.summary.errors > 0} onClick={() => void save()}>{result && !result.summary.errors ? `Import ${result.summary.rows} row(s)` : 'Import'}</Button>}</div>
    </div>
  </section></div>;
}

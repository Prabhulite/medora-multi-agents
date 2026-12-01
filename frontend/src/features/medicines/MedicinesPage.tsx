import { useEffect, useRef, useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { hasAnyPermission, hasPermission } from '../../lib/permissions';
import { getErrorMessage } from '../../lib/api';
import { LabTestsTab, RadiologyTab } from './CatalogTabs';
import { AllergyGroupsTab } from './AllergyGroupsTab';
import { SurgeryRatesTab } from './SurgeryRatesTab';
import { PackagesTab } from './PackagesTab';
import { ServicesPage } from '../services/ServicesPage';
import { VaccineCatalogPanel } from '../vaccination/VaccineCatalogPanel';
import { buildXlsx, downloadBlob, readSpreadsheet } from '../../lib/spreadsheet';
import { NotInCatalogPanel } from '../pharmacy/NotInCatalogPanel';
import { sheetToMedicineNames, type MedicineNameRow } from '../pharmacy/stockImport';
import { medicinesApi, type Medicine, type MedicineFields, type MedicineImportResult } from './medicines.api';
import './MedicinesPage.css';

const FORMS = ['tablet', 'capsule', 'syrup', 'suspension', 'injection', 'infusion', 'drops', 'eye drops', 'ear drops', 'ointment', 'cream', 'gel', 'lotion', 'inhaler', 'spray', 'powder', 'solution', 'suppository', 'wash', 'other'];
const blank: MedicineFields = { brandName: '', genericName: '', form: '', strength: '' };

/**
 * Medicine list doctors prescribe from. Only names: stock and billing are kept in the hospital's own pharmacy software.
 * Doctors and admins add a medicine, correct a name, switch one off, or bring the whole list in from Excel.
 */
type CatalogTab = 'medicines' | 'lab' | 'radiology' | 'vaccines' | 'services' | 'surgeries' | 'packages' | 'allergy';

/**
 * Price list: what the hospital offers, one tab each: medicines doctors prescribe, lab tests, scans / X-rays, vaccines,
 * services (OP / IP / ER charges) and operations (surgeon, anaesthetist, theatre… charges per operation).
 * Each tab shows only if the user works with it; editing follows the user's permissions for that catalog.
 */
export function MedicinesPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const tabs: Array<{ key: CatalogTab; label: string; ok: boolean }> = [
    { key: 'medicines', label: 'Medicines', ok: hasAnyPermission(user, ['pharmacy.inventory.create', 'pharmacy.create']) },
    { key: 'lab', label: 'Lab tests', ok: hasAnyPermission(user, ['laboratory.view', 'laboratory.catalog.manage']) },
    { key: 'radiology', label: 'Scans & X-ray', ok: hasAnyPermission(user, ['radiology.view', 'radiology.resources.manage']) },
    { key: 'vaccines', label: 'Vaccines', ok: hasPermission(user, 'vaccination.view') },
    { key: 'services', label: 'Services', ok: hasPermission(user, 'services.view') },
    { key: 'surgeries', label: 'Surgeries', ok: hasAnyPermission(user, ['surgery.view', 'services.view', 'billing.view']) },
    { key: 'packages', label: 'Packages', ok: hasAnyPermission(user, ['inpatient_billing.view', 'billing.view']) },
    { key: 'allergy', label: 'Allergy groups', ok: hasPermission(user, 'clinical.view') },
  ].filter((t) => t.ok) as Array<{ key: CatalogTab; label: string; ok: boolean }>;
  const asked = params.get('tab') as CatalogTab | null;
  const tab = tabs.find((t) => t.key === asked)?.key ?? tabs[0]?.key ?? 'medicines';
  return <div className="medicines-page">
    <div className="catalog-tabs" role="tablist" aria-label="Catalog">
      {tabs.map((t) => <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} className={tab === t.key ? 'is-active' : ''} onClick={() => setParams(t.key === 'medicines' ? {} : { tab: t.key }, { replace: true })}>{t.label}</button>)}
    </div>
    {tab === 'medicines' ? <MedicinesTab /> : null}
    {tab === 'lab' ? <LabTestsTab canManage={hasPermission(user, 'laboratory.catalog.manage')} /> : null}
    {tab === 'radiology' ? <RadiologyTab canManage={hasPermission(user, 'radiology.resources.manage')} /> : null}
    {tab === 'vaccines' ? <VaccineCatalogPanel /> : null}
    {tab === 'services' ? <ServicesPage embedded /> : null}
    {tab === 'surgeries' ? <SurgeryRatesTab canManage={hasAnyPermission(user, ['surgery.update', 'services.update'])} /> : null}
    {tab === 'packages' ? <PackagesTab canManage={hasPermission(user, 'inpatient_billing.manage')} /> : null}
    {tab === 'allergy' ? <AllergyGroupsTab canManage={hasPermission(user, 'clinical.update')} /> : null}
  </div>;
}

function MedicinesTab() {
  const [search, setSearch] = useState('');
  const [showOff, setShowOff] = useState(false);
  const [items, setItems] = useState<Medicine[] | null>(null);
  const [activeTotal, setActiveTotal] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<Medicine | 'new' | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [notInListOpen, setNotInListOpen] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(() => {
      medicinesApi.list(search, showOff).then((data) => { if (live) { setItems(data.items); setActiveTotal(data.activeTotal); setError(''); } })
        .catch((err) => { if (live) setError(getErrorMessage(err, 'Unable to load medicines')); });
    }, search ? 250 : 0);
    return () => { live = false; window.clearTimeout(timer); };
  }, [search, showOff, reload]);

  const toggle = async (m: Medicine) => {
    try {
      await medicinesApi.update(m.id, { isActive: !m.isActive });
      setNotice(`${m.brandName} ${m.isActive ? 'switched off. Doctors will no longer see it when prescribing' : 'switched on again'}.`);
      setReload((n) => n + 1);
    } catch (err) { setError(getErrorMessage(err, 'Unable to change the medicine')); }
  };

  /** A USB scanner types into the prompt and presses Enter; an empty answer removes the barcode. */
  const setBarcode = async (m: Medicine) => {
    const answer = window.prompt(`Scan the pack barcode for ${m.brandName}.\nLeave empty and press OK to remove it.`, m.barcode ?? '');
    if (answer === null) return;
    try {
      const saved = await medicinesApi.setBarcode(m.id, answer.trim() || null);
      setNotice(saved.barcode ? `${m.brandName}: barcode ${saved.barcode} saved. Nurses can now scan this pack on the ward.` : `${m.brandName}: barcode removed.`);
      setReload((n) => n + 1);
    } catch (err) { setError(getErrorMessage(err, 'Unable to save the barcode')); }
  };

  return <>
    <div className="catalog-tab__head">
      <p className="medicines-page__lead">The list doctors choose from when writing a prescription. Stock and billing stay in your pharmacy software.</p>
      <div className="catalog-tab__actions">
        <Button variant="secondary" onClick={() => setNotInListOpen(true)}>Not in list</Button>
        <Button variant="secondary" onClick={() => setImportOpen(true)}>Import from Excel</Button>
        <Button onClick={() => setEditing('new')}>+ Add medicine</Button>
      </div>
    </div>
    {notice ? <Alert tone="success">{notice}</Alert> : null}
    {error ? <Alert tone="error">{error}</Alert> : null}
    <div className="medicines-page__bar">
      <input className="medicines-page__search" type="search" placeholder="Search by name, generic or code" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search medicines" />
      <label className="medicines-page__off"><input type="checkbox" checked={showOff} onChange={(e) => setShowOff(e.target.checked)} /> Show switched-off</label>
      <span className="medicines-page__count">{activeTotal} medicines in use</span>
    </div>
    <div className="medicines-page__table">
      <table>
        <thead><tr><th>Medicine</th><th>Generic name</th><th>Form</th><th>Strength</th><th>Code</th><th aria-label="Actions" /></tr></thead>
        <tbody>
          {items === null ? <tr><td colSpan={6} className="medicines-page__empty">Loading…</td></tr> : null}
          {items && !items.length ? <tr><td colSpan={6} className="medicines-page__empty">{search ? `No medicine matches "${search}".` : 'No medicines yet. Add one, or import your list from Excel.'}</td></tr> : null}
          {items?.map((m) => <tr key={m.id} className={m.isActive ? '' : 'is-off'}>
            <td data-label="Medicine"><strong>{m.brandName}</strong>{m.isActive ? null : <span className="medicines-page__tag">Switched off</span>}</td>
            <td data-label="Generic">{m.genericName && m.genericName !== m.brandName ? m.genericName : '—'}</td>
            <td data-label="Form" className="medicines-page__form">{m.form || '—'}</td>
            <td data-label="Strength">{m.strength || '—'}</td>
            <td data-label="Code" className="medicines-page__code">{m.medicineCode}{m.barcode ? <><br /><small title="Pack barcode for ward scanning">▮▯ {m.barcode}</small></> : null}</td>
            <td className="medicines-page__actions">
              <Button size="sm" variant="secondary" onClick={() => setEditing(m)}>Edit</Button>
              <Button size="sm" variant="ghost" title="Scan or type the pack barcode, used when giving medicines on the ward" onClick={() => void setBarcode(m)}>Barcode</Button>
              <Button size="sm" variant={m.isActive ? 'ghost' : 'secondary'} onClick={() => void toggle(m)}>{m.isActive ? 'Switch off' : 'Switch on'}</Button>
            </td>
          </tr>)}
        </tbody>
      </table>
    </div>
    {items && items.length >= 300 ? <p className="medicines-page__more">Showing the first 300. Type in the search box to find others.</p> : null}
    {editing ? <MedicineForm medicine={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={(m, isNew) => { setEditing(null); setNotice(`${m.brandName} ${isNew ? 'added' : 'saved'}.`); setReload((n) => n + 1); }} /> : null}
    {importOpen ? <MedicineImport onClose={() => setImportOpen(false)} onImported={(message) => { setImportOpen(false); setNotice(message); setReload((n) => n + 1); }} /> : null}
    {notInListOpen ? <NotInCatalogPanel onClose={() => setNotInListOpen(false)} /> : null}
  </>;
}

function MedicineForm({ medicine, onClose, onSaved }: { medicine: Medicine | null; onClose: () => void; onSaved: (m: Medicine, isNew: boolean) => void }) {
  const [fields, setFields] = useState<MedicineFields>(medicine ? { brandName: medicine.brandName, genericName: medicine.genericName === medicine.brandName ? '' : medicine.genericName, form: medicine.form ?? '', strength: medicine.strength ?? '' } : blank);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (key: keyof MedicineFields) => (e: React.ChangeEvent<HTMLInputElement>) => setFields((f) => ({ ...f, [key]: e.target.value }));
  const save = async () => {
    if (!fields.brandName.trim()) { setError('Enter the medicine name'); return; }
    setBusy(true); setError('');
    const payload = { brandName: fields.brandName.trim(), genericName: fields.genericName?.trim() || null, form: fields.form?.trim() || null, strength: fields.strength?.trim() || null };
    try { onSaved(medicine ? await medicinesApi.update(medicine.id, payload) : await medicinesApi.create(payload), !medicine); }
    catch (err) { setError(getErrorMessage(err, 'Unable to save the medicine')); setBusy(false); }
  };
  return <Modal open title={medicine ? 'Edit medicine' : 'Add medicine'} onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={() => void save()}>{medicine ? 'Save' : 'Add'}</Button></>}>
    <form className="medicines-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Input label="Medicine name" value={fields.brandName} onChange={set('brandName')} maxLength={160} autoFocus placeholder="e.g. Augmentin 625 Duo" required />
      <Input label="Generic name (optional)" value={fields.genericName ?? ''} onChange={set('genericName')} maxLength={160} placeholder="e.g. Amoxicillin + Clavulanic acid" />
      <div className="medicines-form__row">
        <Input label="Form" value={fields.form ?? ''} onChange={set('form')} maxLength={40} list="medicine-forms" placeholder="Choose or type" />
        <Input label="Strength" value={fields.strength ?? ''} onChange={set('strength')} maxLength={80} placeholder="e.g. 625 mg" />
      </div>
      <datalist id="medicine-forms">{FORMS.map((f) => <option key={f} value={f} />)}</datalist>
      {medicine ? <p className="medicines-form__code">Code {medicine.medicineCode}. Old prescriptions keep the name they were written with.</p> : null}
      <button type="submit" hidden />
    </form>
  </Modal>;
}

function MedicineImport({ onClose, onImported }: { onClose: () => void; onImported: (message: string) => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<MedicineNameRow[]>([]);
  const [result, setResult] = useState<MedicineImportResult | null>(null);
  const [onlyNew, setOnlyNew] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const choose = async (file: File | undefined) => {
    if (!file) return;
    setError(''); setResult(null); setRows([]); setFileName(file.name); setBusy(true);
    try {
      const parsed = sheetToMedicineNames(await readSpreadsheet(file));
      if (!parsed.nameColumn) throw new Error('No medicine name column was found. The first rows need a heading such as Medicine name, Item name or Product name.');
      if (!parsed.rows.length) throw new Error('The sheet has headings but no medicines.');
      if (parsed.rows.length > 5000) throw new Error(`The sheet has ${parsed.rows.length} medicines. Split it into files of up to 5000.`);
      setRows(parsed.rows);
      setResult(await medicinesApi.importNames(parsed.rows, false));
    } catch (err) {
      setError(err instanceof Error && !('isAxiosError' in err) ? err.message : getErrorMessage(err, 'Unable to read the file'));
    } finally { setBusy(false); if (fileRef.current) fileRef.current.value = ''; }
  };
  const save = async () => {
    setBusy(true); setError('');
    try {
      const done = await medicinesApi.importNames(rows, true);
      onImported(`${done.summary.newMedicines} new medicine(s) added${done.summary.existing ? `, ${done.summary.existing} already in the list` : ''}${done.summary.errors ? `, ${done.summary.errors} row(s) left out` : ''}.`);
    } catch (err) { setError(getErrorMessage(err, 'Import failed. Nothing was saved.')); setBusy(false); }
  };
  const template = () => downloadBlob(buildXlsx([['Medicine name', 'Generic name', 'Form', 'Strength']], { sheetName: 'Medicines', widths: [30, 32, 14, 14] }), 'medora-medicine-list-template.xlsx');
  const shown = result ? result.rows.filter((r) => !onlyNew || r.status !== 'exists') : [];

  return <Modal open title="Import medicine list from Excel" onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy && !!result} disabled={!result || !result.summary.newMedicines} onClick={() => void save()}>{result ? `Add ${result.summary.newMedicines} new medicine(s)` : 'Add'}</Button></>}>
    <div className="medicines-import">
      <p>Use the item list or stock report from your pharmacy software. Only names are read (with generic, form and strength if the sheet has them). Medicines already in the list are left as they are, so you can import the same file again any time.</p>
      <div className="medicines-import__pick">
        <input ref={fileRef} type="file" accept=".xlsx,.csv" hidden onChange={(e) => void choose(e.target.files?.[0])} />
        <Button loading={busy && !result} onClick={() => fileRef.current?.click()}>{fileName ? 'Choose another file' : 'Choose Excel / CSV file'}</Button>
        <Button variant="ghost" size="sm" onClick={template}>Download template</Button>
      </div>
      {fileName ? <p className="medicines-import__file">File: <strong>{fileName}</strong></p> : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
      {result ? <>
        <div className="medicines-import__summary">
          <span><strong>{result.summary.newMedicines}</strong> new</span>
          <span><strong>{result.summary.existing}</strong> already in list</span>
          <span className={result.summary.errors ? 'is-bad' : ''}><strong>{result.summary.errors}</strong> with problems</span>
          <label><input type="checkbox" checked={onlyNew} onChange={(e) => setOnlyNew(e.target.checked)} /> Hide ones already in list</label>
        </div>
        <div className="medicines-page__table medicines-import__table"><table>
          <thead><tr><th>Row</th><th>Medicine</th><th>Strength</th><th>Result</th></tr></thead>
          <tbody>{shown.slice(0, 500).map((r) => <tr key={r.row} className={`is-${r.status}`}><td>{r.row}</td><td>{r.brandName || '—'}</td><td>{r.strength || '—'}</td><td>{r.message}</td></tr>)}</tbody>
        </table></div>
        {shown.length > 500 ? <p className="medicines-page__more">Showing 500 of {shown.length} rows.</p> : null}
      </> : null}
    </div>
  </Modal>;
}

export default MedicinesPage;

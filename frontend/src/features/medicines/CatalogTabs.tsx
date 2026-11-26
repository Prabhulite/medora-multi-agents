import { useEffect, useMemo, useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { api, getErrorMessage } from '../../lib/api';
import { GST_OPTIONS } from '../../lib/gst';
import { laboratoryApi, type LaboratoryTest } from '../laboratory/laboratory.api';
import { parametersToText, parseParameters } from '../laboratory/labParameters';

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
const readyIn = (hours?: number | null) => (!hours ? '—' : hours < 24 ? `${hours} h` : hours % 24 === 0 ? `${hours / 24} day${hours === 24 ? '' : 's'}` : `${hours} h`);

/** Search box, "show switched-off" and a count: the same bar on every tab. */
function Toolbar({ search, onSearch, placeholder, showOff, onShowOff, canManage, count, extra }: { search: string; onSearch: (v: string) => void; placeholder: string; showOff: boolean; onShowOff: (v: boolean) => void; canManage: boolean; count: string; extra?: React.ReactNode }) {
  return <div className="medicines-page__bar">
    <input className="medicines-page__search" type="search" placeholder={placeholder} value={search} onChange={(e) => onSearch(e.target.value)} aria-label={placeholder} />
    {extra}
    {canManage ? <label className="medicines-page__off"><input type="checkbox" checked={showOff} onChange={(e) => onShowOff(e.target.checked)} /> Show switched-off</label> : null}
    <span className="medicines-page__count">{count}</span>
  </div>;
}

/* ---------------------------------------------------------------- Laboratory */

/**
 * Lab tests the hospital offers, with price, report time and the values each report prints.
 * Everyone who orders tests sees the list; staff with lab-catalog rights add, edit or switch tests off.
 */
export function LabTestsTab({ canManage }: { canManage: boolean }) {
  const [tests, setTests] = useState<LaboratoryTest[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [showOff, setShowOff] = useState(false);
  const [editing, setEditing] = useState<LaboratoryTest | 'new' | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    (canManage ? laboratoryApi.listAllTests() : laboratoryApi.listTests())
      .then((rows) => { setTests(rows.sort((a, b) => a.name.localeCompare(b.name))); setError(''); })
      .catch((err) => setError(getErrorMessage(err, 'Unable to load lab tests')));
  }, [canManage, reload]);

  const categories = useMemo(() => [...new Set((tests ?? []).map((t) => t.category).filter((c): c is string => Boolean(c)))].sort(), [tests]);
  const term = search.trim().toLowerCase();
  const shown = (tests ?? []).filter((t) => (showOff || t.isActive !== false) && (!category || t.category === category)
    && (!term || t.name.toLowerCase().includes(term) || t.code.toLowerCase().includes(term) || (t.parameters ?? []).some((p) => p.name.toLowerCase().includes(term))));
  const activeCount = (tests ?? []).filter((t) => t.isActive !== false).length;

  const toggle = async (t: LaboratoryTest) => {
    try {
      if (t.isActive === false) await laboratoryApi.reactivateTest(t.id); else await laboratoryApi.retireTest(t.id);
      setNotice(`${t.name} ${t.isActive === false ? 'switched on again' : 'switched off. Doctors can no longer order it'}.`);
      setReload((n) => n + 1);
    } catch (err) { setError(getErrorMessage(err, 'Unable to change the test')); }
  };

  return <>
    <div className="catalog-tab__head">
      <p className="medicines-page__lead">Tests doctors can order, with price and how soon the report is ready. Open a test to see the values printed on its report.</p>
      {canManage ? <Button onClick={() => setEditing('new')}>+ Add test</Button> : null}
    </div>
    {notice ? <Alert tone="success">{notice}</Alert> : null}
    {error ? <Alert tone="error">{error}</Alert> : null}
    <Toolbar search={search} onSearch={setSearch} placeholder="Search test, code or value (e.g. haemoglobin)" showOff={showOff} onShowOff={setShowOff} canManage={canManage} count={`${activeCount} tests available`}
      extra={categories.length ? <select className="catalog-tab__select" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category"><option value="">All categories</option>{categories.map((c) => <option key={c} value={c}>{c}</option>)}</select> : null} />
    <div className="medicines-page__table">
      <table>
        <thead><tr><th>Test</th><th>Category</th><th>Values on report</th><th className="num">Price</th><th>Ready in</th><th aria-label="Actions" /></tr></thead>
        <tbody>
          {tests === null && !error ? <tr><td colSpan={6} className="medicines-page__empty">Loading…</td></tr> : null}
          {tests && !shown.length ? <tr><td colSpan={6} className="medicines-page__empty">{term || category ? 'No test matches.' : 'No lab tests yet.'}</td></tr> : null}
          {shown.map((t) => {
            const params = t.parameters ?? [];
            return <tr key={t.id} className={t.isActive === false ? 'is-off' : ''}>
              <td data-label="Test"><strong>{t.name}</strong>{t.isActive === false ? <span className="medicines-page__tag">Switched off</span> : null}<small className="catalog-tab__code">{t.code}</small></td>
              <td data-label="Category">{t.category || '—'}</td>
              <td data-label="Values" className="catalog-tab__params">{params.length ? <>{params.slice(0, 4).map((p) => p.name).join(', ')}{params.length > 4 ? <em> +{params.length - 4} more</em> : null}</> : <span className="catalog-tab__muted">Single result</span>}</td>
              <td data-label="Price" className="num">{inr.format(Number(t.price ?? 0))}</td>
              <td data-label="Ready in">{readyIn(t.turnaroundHours)}</td>
              <td className="medicines-page__actions">
                <Button size="sm" variant="secondary" onClick={() => setEditing(t)}>{canManage ? 'Edit' : 'View'}</Button>
                {canManage ? <Button size="sm" variant={t.isActive === false ? 'secondary' : 'ghost'} onClick={() => void toggle(t)}>{t.isActive === false ? 'Switch on' : 'Switch off'}</Button> : null}
              </td>
            </tr>;
          })}
        </tbody>
      </table>
    </div>
    {editing ? <LabTestForm test={editing === 'new' ? null : editing} categories={categories} readOnly={!canManage} onClose={() => setEditing(null)} onSaved={(name, isNew) => { setEditing(null); setNotice(`${name} ${isNew ? 'added' : 'saved'}.`); setReload((n) => n + 1); }} /> : null}
  </>;
}

function LabTestForm({ test, categories, readOnly, onClose, onSaved }: { test: LaboratoryTest | null; categories: string[]; readOnly: boolean; onClose: () => void; onSaved: (name: string, isNew: boolean) => void }) {
  const [form, setForm] = useState({ code: test?.code ?? '', name: test?.name ?? '', category: test?.category ?? '', price: String(test?.price ?? ''), hours: String(test?.turnaroundHours ?? 24), gst: String(Number(test?.gstRate) || 0), parameters: parametersToText(test?.parameters ?? []) });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const parsed = parseParameters(form.parameters);
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const save = async () => {
    if (form.name.trim().length < 2) { setError('Enter the test name'); return; }
    if (!test && !/^[A-Za-z0-9_-]{2,40}$/.test(form.code.trim())) { setError('Code: 2-40 letters or numbers, no spaces (e.g. CBC, LFT, HBA1C)'); return; }
    if (parsed.error) { setError(parsed.error); return; }
    const hours = Number(form.hours);
    if (!Number.isInteger(hours) || hours < 1) { setError('Ready in: whole hours, at least 1'); return; }
    setBusy(true); setError('');
    const fields = { testName: form.name.trim(), category: form.category.trim() || null, priority: test?.priority ?? 'routine' as const, turnaroundHours: hours, price: Number(form.price || 0), gstRate: Number(form.gst) || null, parameters: parsed.list.length ? parsed.list : null };
    try {
      if (test) await laboratoryApi.updateTest(test.id, fields); else await laboratoryApi.createTest({ ...fields, testCode: form.code.trim().toUpperCase() });
      onSaved(fields.testName, !test);
    } catch (err) { setError(getErrorMessage(err, 'Unable to save the test')); setBusy(false); }
  };
  return <Modal open title={readOnly ? test?.name ?? 'Lab test' : test ? `Edit ${test.name}` : 'Add lab test'} onClose={onClose}
    footer={readOnly ? <Button variant="secondary" onClick={onClose}>Close</Button> : <><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={() => void save()}>{test ? 'Save' : 'Add test'}</Button></>}>
    <form className="medicines-form" onSubmit={(e) => { e.preventDefault(); if (!readOnly) void save(); }}>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <fieldset className="catalog-form__fields" disabled={readOnly}>
        <div className="medicines-form__row">
          <Input label="Test name" value={form.name} onChange={set('name')} maxLength={180} autoFocus={!readOnly} placeholder="e.g. Complete Blood Count" />
          {test ? <Input label="Code" value={form.code} disabled readOnly /> : <Input label="Code" value={form.code} onChange={set('code')} maxLength={40} placeholder="e.g. CBC" />}
        </div>
        <div className="medicines-form__row">
          <Input label="Category" value={form.category} onChange={set('category')} maxLength={80} list="lab-categories" placeholder="Choose or type" />
          <Input label="Price (₹)" type="number" min="0" step="0.01" value={form.price} onChange={set('price')} />
        </div>
        <datalist id="lab-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
        <div className="medicines-form__row">
          <Input label="Report ready in (hours)" type="number" min="1" step="1" value={form.hours} onChange={set('hours')} />
          <label className="ui-field"><span className="ui-field__label">GST</span><span className="ui-field__control"><select className="ui-field__input" value={form.gst} onChange={set('gst')}>{GST_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></span></label>
        </div>
        <label className="catalog-form__params">
          <span>Values on the report <small>one per line: Name | unit | low - high</small></span>
          <textarea rows={8} value={form.parameters} onChange={set('parameters')} placeholder={'Haemoglobin | g/dL | 13 - 17\nTotal WBC | /cumm | 4000 - 11000\nPlatelets | lakh/cumm | 1.5 - 4.5\nBlood group | | A / B / AB / O'} />
        </label>
        {!parsed.error && parsed.list.length ? <small className="catalog-tab__muted">{parsed.list.length} value(s): each is entered and printed on its own line, with High / Low marked.</small> : !parsed.error ? <small className="catalog-tab__muted">Leave empty for a test with a single result (e.g. a culture report).</small> : null}
      </fieldset>
      {test && !readOnly ? <small className="catalog-tab__muted">Changes apply to new orders. Reports already made keep their values.</small> : null}
      <button type="submit" hidden />
    </form>
  </Modal>;
}

/* ----------------------------------------------------------------- Radiology */

interface ImagingType { id: number; modalityCode: string; modalityName: string; category: string | null; price: string | number; gstRate?: string | number | null; turnaroundHours?: number | null; isActive: boolean }

/** X-ray, ultrasound, CT and other scans the hospital does; staff with radiology-setup rights edit them. */
export function RadiologyTab({ canManage }: { canManage: boolean }) {
  const [rows, setRows] = useState<ImagingType[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [showOff, setShowOff] = useState(false);
  const [editing, setEditing] = useState<ImagingType | 'new' | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    api.get<{ data: ImagingType[] }>('/radiology/modalities', { params: canManage ? { all: '1' } : {} })
      .then((r) => { setRows([...r.data.data].sort((a, b) => a.modalityName.localeCompare(b.modalityName))); setError(''); })
      .catch((err) => setError(getErrorMessage(err, 'Unable to load imaging types')));
  }, [canManage, reload]);

  const term = search.trim().toLowerCase();
  const shown = (rows ?? []).filter((m) => (showOff || m.isActive) && (!term || m.modalityName.toLowerCase().includes(term) || m.modalityCode.toLowerCase().includes(term) || (m.category ?? '').toLowerCase().includes(term)));
  const toggle = async (m: ImagingType) => {
    try {
      await api.patch(`/radiology/modalities/${m.id}`, { isActive: !m.isActive });
      setNotice(`${m.modalityName} ${m.isActive ? 'switched off. Doctors can no longer order it' : 'switched on again'}.`);
      setReload((n) => n + 1);
    } catch (err) { setError(getErrorMessage(err, 'Unable to change the imaging type')); }
  };

  return <>
    <div className="catalog-tab__head">
      <p className="medicines-page__lead">Scans and X-rays doctors can order, with price and how soon the report is ready.</p>
      {canManage ? <Button onClick={() => setEditing('new')}>+ Add scan / X-ray</Button> : null}
    </div>
    {notice ? <Alert tone="success">{notice}</Alert> : null}
    {error ? <Alert tone="error">{error}</Alert> : null}
    <Toolbar search={search} onSearch={setSearch} placeholder="Search scan, code or type" showOff={showOff} onShowOff={setShowOff} canManage={canManage} count={`${(rows ?? []).filter((m) => m.isActive).length} available`} />
    <div className="medicines-page__table">
      <table>
        <thead><tr><th>Scan / X-ray</th><th>Type</th><th className="num">Price</th><th>GST</th><th>Ready in</th><th aria-label="Actions" /></tr></thead>
        <tbody>
          {rows === null && !error ? <tr><td colSpan={6} className="medicines-page__empty">Loading…</td></tr> : null}
          {rows && !shown.length ? <tr><td colSpan={6} className="medicines-page__empty">{term ? 'Nothing matches.' : 'No imaging types yet.'}</td></tr> : null}
          {shown.map((m) => <tr key={m.id} className={m.isActive ? '' : 'is-off'}>
            <td data-label="Scan"><strong>{m.modalityName}</strong>{m.isActive ? null : <span className="medicines-page__tag">Switched off</span>}<small className="catalog-tab__code">{m.modalityCode}</small></td>
            <td data-label="Type">{m.category || '—'}</td>
            <td data-label="Price" className="num">{inr.format(Number(m.price ?? 0))}</td>
            <td data-label="GST">{Number(m.gstRate) ? `${Number(m.gstRate)}%` : 'Exempt'}</td>
            <td data-label="Ready in">{readyIn(m.turnaroundHours)}</td>
            <td className="medicines-page__actions">{canManage ? <>
              <Button size="sm" variant="secondary" onClick={() => setEditing(m)}>Edit</Button>
              <Button size="sm" variant={m.isActive ? 'ghost' : 'secondary'} onClick={() => void toggle(m)}>{m.isActive ? 'Switch off' : 'Switch on'}</Button>
            </> : null}</td>
          </tr>)}
        </tbody>
      </table>
    </div>
    {editing ? <ImagingForm item={editing === 'new' ? null : editing} types={[...new Set((rows ?? []).map((m) => m.category).filter((c): c is string => Boolean(c)))]} onClose={() => setEditing(null)} onSaved={(name, isNew) => { setEditing(null); setNotice(`${name} ${isNew ? 'added' : 'saved'}.`); setReload((n) => n + 1); }} /> : null}
  </>;
}

function ImagingForm({ item, types, onClose, onSaved }: { item: ImagingType | null; types: string[]; onClose: () => void; onSaved: (name: string, isNew: boolean) => void }) {
  const [form, setForm] = useState({ code: item?.modalityCode ?? '', name: item?.modalityName ?? '', category: item?.category ?? '', price: item ? String(Number(item.price)) : '', hours: String(item?.turnaroundHours ?? 24), gst: String(Number(item?.gstRate) || 0) });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const save = async () => {
    if (form.name.trim().length < 2) { setError('Enter the name, e.g. X-ray Chest PA'); return; }
    if (!item && !/^[A-Za-z0-9_-]{2,40}$/.test(form.code.trim())) { setError('Code: 2-40 letters or numbers, no spaces (e.g. XR-CHEST)'); return; }
    const hours = Number(form.hours);
    if (!Number.isInteger(hours) || hours < 1 || hours > 720) { setError('Ready in: whole hours, 1 to 720'); return; }
    setBusy(true); setError('');
    const fields = { modalityName: form.name.trim(), category: form.category.trim() || null, price: Number(form.price || 0), turnaroundHours: hours, gstRate: Number(form.gst) || null };
    try {
      if (item) await api.patch(`/radiology/modalities/${item.id}`, fields); else await api.post('/radiology/modalities', { ...fields, modalityCode: form.code.trim().toUpperCase() });
      onSaved(fields.modalityName, !item);
    } catch (err) { setError(getErrorMessage(err, 'Unable to save')); setBusy(false); }
  };
  return <Modal open title={item ? `Edit ${item.modalityName}` : 'Add scan / X-ray'} onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={() => void save()}>{item ? 'Save' : 'Add'}</Button></>}>
    <form className="medicines-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <div className="medicines-form__row">
        <Input label="Name" value={form.name} onChange={set('name')} maxLength={180} autoFocus placeholder="e.g. X-ray Chest PA" />
        {item ? <Input label="Code" value={form.code} disabled readOnly /> : <Input label="Code" value={form.code} onChange={set('code')} maxLength={40} placeholder="e.g. XR-CHEST" />}
      </div>
      <div className="medicines-form__row">
        <Input label="Type" value={form.category} onChange={set('category')} maxLength={80} list="imaging-types" placeholder="X-ray, Ultrasound, CT…" />
        <Input label="Price (₹)" type="number" min="0" step="0.01" value={form.price} onChange={set('price')} />
      </div>
      <datalist id="imaging-types">{[...new Set(['X-ray', 'Ultrasound', 'CT', 'MRI', 'Doppler', 'Mammography', 'ECG', 'Echo', ...types])].map((c) => <option key={c} value={c} />)}</datalist>
      <div className="medicines-form__row">
        <Input label="Report ready in (hours)" type="number" min="1" max="720" step="1" value={form.hours} onChange={set('hours')} />
        <label className="ui-field"><span className="ui-field__label">GST</span><span className="ui-field__control"><select className="ui-field__input" value={form.gst} onChange={set('gst')}>{GST_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></span></label>
      </div>
      <button type="submit" hidden />
    </form>
  </Modal>;
}

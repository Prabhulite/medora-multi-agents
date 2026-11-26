import { useMemo, useRef, useState, type Dispatch, type KeyboardEvent, type SetStateAction } from 'react';
import type { Medicine, RxItemInput } from './opConsult.api';
import { DAY_CHOICES, FOOD_TIMINGS, FREQUENCIES, ROUTES, defaultsFor, doseText, suggestQuantity } from './rx-rules';

export type RxLine = { key: number; medicine: Medicine; dose: string; frequency: string; food: string; days: number; quantity: number; quantityEdited: boolean; route: string; note: string;
  /** Typed by the doctor, not in the hospital catalog: the patient buys it outside (pharmacy never dispenses it). */
  outside?: boolean };

let lineKey = 0;
let outsideId = 0;
/** A placeholder medicine for a name the doctor typed (negative id: never a catalog medicine). */
export function outsideMedicine(name: string): Medicine {
  return { id: -(++outsideId), medicineCode: '', genericName: '', brandName: name.trim().replace(/\s+/g, ' '), form: '', strength: null, unit: null, isActive: true };
}
export function newLine(medicine: Medicine, preset?: Partial<Omit<RxLine, 'key' | 'medicine'>>): RxLine {
  const d = defaultsFor(medicine);
  const dose = preset?.dose ?? d.dose; const frequency = preset?.frequency ?? d.frequency; const days = preset?.days ?? d.days;
  return {
    key: ++lineKey, medicine, dose, frequency, days, food: preset?.food ?? d.food, route: preset?.route ?? d.route, note: preset?.note ?? '',
    quantity: preset?.quantity ?? suggestQuantity(medicine, dose, frequency, days), quantityEdited: preset?.quantity !== undefined,
  };
}

/** Converts pad lines into the API shape. */
export function linesToItems(lines: RxLine[]): RxItemInput[] {
  return lines.map((line) => ({
    medicationId: line.outside ? null : line.medicine.id,
    ...(line.outside ? { medicineName: line.medicine.brandName } : {}),
    dosage: doseText(line.medicine, line.dose),
    frequency: line.frequency,
    durationDays: line.days,
    quantity: line.quantity,
    route: line.route,
    instructions: [line.food, line.note.trim()].filter(Boolean).join('. ') || null,
  }));
}

export function validateLines(lines: RxLine[]): string | null {
  // An empty list is allowed: the doctor may skip medicines (diagnosis, tests and advice only).
  for (const [i, line] of lines.entries()) {
    if (!line.dose.trim()) return `${line.medicine.brandName}: enter the dose`;
    if (!Number.isInteger(line.days) || line.days < 1 || line.days > 3650) return `${line.medicine.brandName}: days should be 1 to 3650`;
    if (!Number.isInteger(line.quantity) || line.quantity < 1) return `${line.medicine.brandName}: quantity should be at least 1`;
    if (lines.findIndex((other) => other.medicine.id === line.medicine.id) !== i) return `${line.medicine.brandName} is listed twice`;
    if (line.outside && lines.findIndex((other) => other.medicine.brandName.toLowerCase() === line.medicine.brandName.toLowerCase()) !== i) return `${line.medicine.brandName} is listed twice`;
  }
  return null;
}

const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** `onChange` takes state updaters so taps in quick succession never overwrite each other. */
export function RxPad({ medicines, lines, onChange, disabled }: { medicines: Medicine[]; lines: RxLine[]; onChange: Dispatch<SetStateAction<RxLine[]>>; disabled?: boolean }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  // Only one medicine is open for editing; the others collapse to a one-line summary. Default: the newest one.
  const [openKey, setOpenKey] = useState<number | null>(null);
  const expandedKey = lines.some((l) => l.key === openKey) ? openKey : lines[lines.length - 1]?.key ?? null;
  const searchRef = useRef<HTMLInputElement>(null);
  const index = useMemo(() => medicines.map((m) => ({ m, text: normalize(`${m.brandName} ${m.genericName} ${m.medicineCode} ${m.form}`) })), [medicines]);
  const matches = useMemo(() => {
    const words = normalize(query).split(' ').filter(Boolean);
    if (!words.length) return [];
    const taken = new Set(lines.map((l) => l.medicine.id));
    return index.filter(({ m, text }) => !taken.has(m.id) && words.every((w) => text.includes(w)))
      .sort((a, b) => Number(!a.text.startsWith(words[0])) - Number(!b.text.startsWith(words[0])) || a.m.brandName.localeCompare(b.m.brandName))
      .slice(0, 12).map(({ m }) => m);
  }, [index, query, lines]);

  const addOutside = () => {
    const name = query.trim();
    if (name.length < 2) return;
    const line = { ...newLine(outsideMedicine(name)), outside: true };
    onChange((prev) => (prev.some((l) => l.outside && l.medicine.brandName.toLowerCase() === line.medicine.brandName.toLowerCase()) ? prev : [...prev, line]));
    setOpenKey(line.key);
    setQuery(''); setActive(0);
    searchRef.current?.focus();
  };
  const add = (medicine: Medicine) => {
    const line = newLine(medicine);
    onChange((prev) => (prev.some((l) => l.medicine.id === medicine.id) ? prev : [...prev, line]));
    setOpenKey(line.key); // the new medicine opens; earlier ones shrink
    setQuery(''); setActive(0);
    searchRef.current?.focus();
  };
  const update = (key: number, patch: Partial<RxLine>) => onChange((prev) => prev.map((line) => {
    if (line.key !== key) return line;
    const next = { ...line, ...patch };
    if (patch.quantity !== undefined) next.quantityEdited = true;
    else if (!next.quantityEdited && (patch.dose !== undefined || patch.frequency !== undefined || patch.days !== undefined)) next.quantity = suggestQuantity(next.medicine, next.dose, next.frequency, next.days);
    return next;
  }));
  const remove = (key: number) => onChange((prev) => prev.filter((line) => line.key !== key));
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); setActive((i) => Math.min(i + 1, matches.length - 1)); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
    else if (event.key === 'Enter' && matches[active]) { event.preventDefault(); add(matches[active]); }
    else if (event.key === 'Escape') setQuery('');
  };

  return <section className="rx-pad" aria-label="Medicines">
    <div className="rx-pad__search">
      <input ref={searchRef} type="search" value={query} disabled={disabled} placeholder="Type medicine name to add… (e.g. para 650, pantop, amox)" aria-label="Search medicine to add"
        onChange={(e) => { setQuery(e.target.value); setActive(0); }} onKeyDown={onKey} autoComplete="off" />
      {query.trim() ? <ul className="rx-pad__results" role="listbox">
        {matches.length ? matches.map((m, i) => <li key={m.id} role="option" aria-selected={i === active}>
          <button type="button" className={i === active ? 'is-active' : ''} onMouseEnter={() => setActive(i)} onClick={() => add(m)}>
            <strong>{m.brandName}</strong><span>{m.genericName !== m.brandName ? m.genericName : ''} <em>{m.form}</em></span>
          </button></li>) : <li className="rx-pad__empty">No medicine in our pharmacy matches “{query}”.</li>}
        {query.trim().length >= 2 ? <li className="rx-pad__outside-option">
          <button type="button" disabled={disabled} onClick={addOutside}>
            <strong>+ Prescribe “{query.trim()}” as typed</strong><span>Not in our pharmacy — the patient buys it outside</span>
          </button></li> : null}
      </ul> : null}
    </div>

    {lines.length === 0 ? <p className="rx-pad__hint">No medicines yet. Search above and tap a medicine to add it.</p> : null}

    <ol className="rx-pad__lines">
      {lines.map((line, i) => line.key !== expandedKey ? <li key={line.key} className="rx-line rx-line--collapsed">
        <button type="button" className="rx-line__summary" onClick={() => setOpenKey(line.key)} aria-label={`Edit ${line.medicine.brandName}`}>
          <span className="rx-line__num">{i + 1}</span>
          <span className="rx-line__name"><strong>{line.medicine.brandName}</strong>
            <small>{[doseText(line.medicine, line.dose), line.frequency, line.food, `${line.days} day${line.days === 1 ? '' : 's'}`, `Qty ${line.quantity}`, line.route !== 'oral' ? line.route : '', line.outside ? 'buy outside' : ''].filter(Boolean).join(' · ')}</small></span>
          <span className="rx-line__edit">Edit</span>
        </button>
        <button type="button" className="rx-line__remove" disabled={disabled} onClick={() => remove(line.key)} aria-label={`Remove ${line.medicine.brandName}`}>Remove</button>
      </li> : <li key={line.key} className="rx-line">
        <div className="rx-line__head">
          <span className="rx-line__num">{i + 1}</span>
          <div className="rx-line__name"><strong>{line.medicine.brandName}</strong>
            {line.outside ? <small className="rx-line__outside">Not in our pharmacy — patient buys outside</small> : <small>{line.medicine.genericName} · {line.medicine.form}</small>}</div>
          <button type="button" className="rx-line__remove" disabled={disabled} onClick={() => remove(line.key)} aria-label={`Remove ${line.medicine.brandName}`}>Remove</button>
        </div>
        <div className="rx-line__row">
          <span className="rx-line__label">Dose</span>
          <input className="rx-line__dose" value={line.dose} disabled={disabled} maxLength={40} onChange={(e) => update(line.key, { dose: e.target.value })} aria-label="Dose" />
          {['½', '1', '2'].map((d) => <button key={d} type="button" className={`rx-chip ${line.dose === (d === '½' ? '0.5' : d) ? 'is-on' : ''}`} disabled={disabled} onClick={() => update(line.key, { dose: d === '½' ? '0.5' : d })}>{d}</button>)}
          <select value={line.route} disabled={disabled} onChange={(e) => update(line.key, { route: e.target.value })} aria-label="Route">{ROUTES.map((r) => <option key={r} value={r}>{r}</option>)}</select>
        </div>
        <div className="rx-line__row rx-line__row--wrap">
          <span className="rx-line__label">When</span>
          {FREQUENCIES.map((f) => <button key={f.value} type="button" title={f.hint} className={`rx-chip ${line.frequency === f.value ? 'is-on' : ''}`} disabled={disabled} onClick={() => update(line.key, { frequency: f.value, ...(f.value === 'STAT' ? { days: 1 } : {}) })}>{f.label}</button>)}
        </div>
        <div className="rx-line__row rx-line__row--wrap">
          <span className="rx-line__label">Food</span>
          <select className="rx-line__select" value={line.food} disabled={disabled} onChange={(e) => update(line.key, { food: e.target.value })} aria-label="Food timing">
            <option value="">— none —</option>
            {[...FOOD_TIMINGS, ...(line.food && !(FOOD_TIMINGS as readonly string[]).includes(line.food) ? [line.food] : [])].map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <span className="rx-line__label rx-line__label--qty">Days</span>
          <select className="rx-line__select" value={line.days} disabled={disabled} onChange={(e) => update(line.key, { days: Number(e.target.value) })} aria-label="Days">
            {[...new Set([...DAY_CHOICES, ...Array.from({ length: 30 }, (_, n) => n + 1), 45, 60, 90, 180, 365, line.days])].sort((a, b) => a - b)
              .map((d) => <option key={d} value={d}>{d} day{d === 1 ? '' : 's'}</option>)}
          </select>
          <span className="rx-line__label rx-line__label--qty">Qty</span>
          <input className="rx-line__num-input" type="number" min={1} value={line.quantity} disabled={disabled} onChange={(e) => update(line.key, { quantity: Math.max(1, Math.round(Number(e.target.value) || 1)) })} aria-label="Quantity to dispense" />
          <small className="rx-line__unit">{line.medicine.unit || ''}</small>
        </div>
        <input className="rx-line__note" value={line.note} disabled={disabled} maxLength={300} placeholder="Note for this medicine (optional)" onChange={(e) => update(line.key, { note: e.target.value })} aria-label="Note" />
      </li>)}
    </ol>
  </section>;
}

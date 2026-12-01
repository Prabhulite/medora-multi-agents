/**
 * Prescribing-safety review: interactions, duplicate therapy, daily-dose limits, once-weekly medicines,
 * age cautions and pregnancy notes. Pure functions (no database) so they are easy to test; the knowledge
 * lives in drug-knowledge.ts.
 */
import {
  ADULT_DAILY_MAX_MG,
  AGE_RULES,
  DUPLICATE_CLASSES,
  GROUPS,
  INTERACTIONS,
  SYNONYMS,
  WEEKLY_ONLY,
  type Severity,
} from './drug-knowledge.js';

export interface SafetyItem {
  /** Stable reference the caller uses to point at the line (e.g. "new:0" or "current:15"). */
  ref: string;
  /** What the doctor sees (brand name). */
  label: string;
  /** Text searched for generic names: brand + generic (+ strength). */
  text: string;
  strength?: string | null;
  form?: string | null;
  dosage?: string | null;
  frequency?: string | null;
  /** Already on the patient's active medicines (not part of this prescription). */
  existing?: boolean;
}

export interface SafetyPatient { ageYears: number | null; gender: string | null }

export type AlertKind = 'interaction' | 'duplicate' | 'dose' | 'frequency' | 'age' | 'pregnancy' | 'allergy';

export interface SafetyAlert {
  severity: Severity;
  kind: AlertKind;
  title: string;
  advice: string;
  medicines: string[];
  refs: string[];
}

const SEVERITY_RANK: Record<Severity, number> = { major: 3, moderate: 2, info: 1 };

export function normalizeDrugText(value: string): string {
  const base = ` ${value.toLocaleLowerCase('en').replace(/[^a-z0-9]+/g, ' ').trim()} `;
  return SYNONYMS.reduce((text, [from, to]) => text.replace(from, to), base).replace(/\s+/g, ' ');
}

const hasWord = (text: string, word: string) => text.includes(` ${word} `);

const KNOWN: string[] = [...new Set([
  ...Object.values(GROUPS).flat(),
  ...INTERACTIONS.flatMap((r) => [r.a, r.b]).filter((k) => !GROUPS[k]),
  ...Object.keys(ADULT_DAILY_MAX_MG),
  ...WEEKLY_ONLY,
  ...AGE_RULES.map((r) => r.drugs).filter((k) => !GROUPS[k]),
])].sort((a, b) => b.length - a.length);

/** Generic names found in a medicine's text ("Augmentin (amoxicillin + clavulanic acid)" → amoxicillin). */
export function ingredientsOf(text: string): string[] {
  const normalized = ` ${normalizeDrugText(text).trim()} `;
  return KNOWN.filter((name) => hasWord(normalized, name));
}

const membersOf = (key: string) => GROUPS[key] ?? [key];
const matching = (ingredients: string[], key: string) => ingredients.filter((i) => membersOf(key).includes(i));

/** Doses per day from a pattern like 1-0-1 or a term like BD / TDS / SOS. null = as needed (no daily total). */
export function dosesPerDay(frequency: string | null | undefined): number | null {
  const f = (frequency ?? '').trim().toLowerCase();
  if (!f) return null;
  if (/^[\d½.\/]+(-[\d½.\/]+){1,5}$/.test(f)) return f.split('-').reduce((sum, part) => sum + parseAmount(part), 0);
  if (/\b(sos|prn|as needed|when needed|if needed)\b/.test(f)) return null;
  if (/\bweekly|once a week|per week\b/.test(f)) return 1 / 7;
  if (/\bstat\b|\bonce\b(?! a day| daily)/.test(f)) return 1;
  if (/\b(qid|qds|four times)\b|\bq6h\b|every 6 ?h/.test(f)) return 4;
  if (/\b(tid|tds|thrice|three times)\b|\bq8h\b|every 8 ?h/.test(f)) return 3;
  if (/\b(bid|bd|twice)\b|\bq12h\b|every 12 ?h/.test(f)) return 2;
  if (/\bq4h\b|every 4 ?h/.test(f)) return 6;
  if (/\b(od|once daily|once a day|daily|hs|at bedtime|at night|morning)\b/.test(f)) return 1;
  return null;
}

function parseAmount(value: string): number {
  const v = value.trim().replace('½', '0.5');
  const fraction = /^(\d+)\s*\/\s*(\d+)$/.exec(v);
  if (fraction) return Number(fraction[1]) / Number(fraction[2]);
  const n = Number.parseFloat(v);
  return Number.isFinite(n) ? n : 0;
}

const MG_PATTERN = /(\d+(?:\.\d+)?)\s*(mg|mcg|µg|ug|g|gm)\b(?!\s*\/\s*\d*\s*(?:ml|kg))/gi;
const toMg = (value: number, unit: string) => (/^(mcg|µg|ug)$/i.test(unit) ? value / 1000 : /^(g|gm)$/i.test(unit) ? value * 1000 : value);

/** mg of each known ingredient in one unit (tablet / capsule / ml), when it can be read reliably. */
export function strengthPerUnit(item: Pick<SafetyItem, 'text' | 'strength'>): Map<string, number> {
  const result = new Map<string, number>();
  const ingredients = ingredientsOf(item.text);
  if (!ingredients.length) return result;
  const source = `${item.strength ?? ''} ${item.strength ? '' : item.text}`;
  // Liquids: "250 mg/5 ml" → mg per ml.
  const perMl = /(\d+(?:\.\d+)?)\s*mg\s*\/\s*(\d+(?:\.\d+)?)?\s*ml/i.exec(source);
  if (perMl && ingredients.length === 1) {
    result.set(ingredients[0], Number(perMl[1]) / Number(perMl[2] ?? 1));
    return result;
  }
  const values = [...source.matchAll(MG_PATTERN)].map((m) => toMg(Number(m[1]), m[2]));
  if (!values.length) return result;
  if (ingredients.length === 1) { result.set(ingredients[0], values[0]); return result; }
  // Combination: generic parts in order ("paracetamol + ibuprofen") with strengths in the same order.
  const parts = item.text.split(/\+|\band\b|\bwith\b/i).map((p) => ingredientsOf(p)[0]).filter(Boolean);
  if (parts.length === values.length) parts.forEach((ingredient, i) => result.set(ingredient, (result.get(ingredient) ?? 0) + values[i]));
  return result;
}

/** mg of each ingredient per day for one line, or null when the dose or schedule can't be read. */
export function dailyMg(item: SafetyItem): Map<string, number> | null {
  const perDay = dosesPerDay(item.frequency);
  if (perDay === null) return null;
  const dosage = (item.dosage ?? '').trim().toLowerCase();
  const ingredients = ingredientsOf(item.text);
  const direct = /^(\d+(?:\.\d+)?)\s*(mg|mcg|g|gm)\b/.exec(dosage);
  if (direct && ingredients.length === 1) return new Map([[ingredients[0], toMg(Number(direct[1]), direct[2]) * perDay]]);
  const strengths = strengthPerUnit(item);
  if (!strengths.size) return null;
  // "1", "1/2", "½ tab", "2 caps" → units per dose; "5 ml" for liquids. Anything else ("Apply") is not counted.
  const ml = /^(\d+(?:\.\d+)?)\s*ml\b/.exec(dosage);
  const liquid = /syrup|suspension|solution|drops|elixir/i.test(item.form ?? '');
  if (liquid && !ml) return null;
  const units = ml ? Number(ml[1]) : /^(\d+(?:\.\d+)?|\d+\s*\/\s*\d+|½)(\s|$)/.test(dosage) ? parseAmount(dosage.split(/\s+(?![\/\d])/)[0]) : 0;
  if (!(units > 0)) return null;
  return new Map([...strengths].map(([ingredient, mg]) => [ingredient, mg * units * perDay]));
}

const fmt = (mg: number) => (mg >= 1000 ? `${Number((mg / 1000).toFixed(2))} g` : `${Number(mg.toFixed(1))} mg`);
const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function reviewPrescription(items: SafetyItem[], patient: SafetyPatient): SafetyAlert[] {
  const alerts = new Map<string, SafetyAlert>();
  const add = (alert: SafetyAlert) => {
    const key = `${alert.kind}|${alert.title}|${[...alert.refs].sort().join(',')}`;
    const current = alerts.get(key);
    if (!current || SEVERITY_RANK[alert.severity] > SEVERITY_RANK[current.severity]) alerts.set(key, alert);
  };
  const parsed = items.map((item) => ({ item, ingredients: ingredientsOf(item.text) }));
  const age = patient.ageYears;
  const adult = age === null || age >= 12;

  // Pairs (at least one medicine from this prescription).
  for (let i = 0; i < parsed.length; i += 1) {
    for (let j = i + 1; j < parsed.length; j += 1) {
      const x = parsed[i];
      const y = parsed[j];
      if (x.item.existing && y.item.existing) continue;
      const pair = { medicines: [x.item.label, y.item.label], refs: [x.item.ref, y.item.ref] };
      for (const rule of INTERACTIONS) {
        const forward = matching(x.ingredients, rule.a).length && matching(y.ingredients, rule.b).length;
        const backward = matching(x.ingredients, rule.b).length && matching(y.ingredients, rule.a).length;
        if (!forward && !backward) continue;
        if (rule.a === rule.b) {
          const xs = matching(x.ingredients, rule.a);
          const ys = matching(y.ingredients, rule.a);
          if (xs.every((d) => ys.includes(d)) && ys.every((d) => xs.includes(d))) continue; // same drug: duplicate, not interaction
        }
        add({ severity: rule.severity, kind: 'interaction', title: rule.title, advice: rule.advice, ...pair });
      }
      const shared = x.ingredients.filter((d) => y.ingredients.includes(d));
      for (const ingredient of shared) {
        add({ severity: 'moderate', kind: 'duplicate', title: `${title(ingredient)} in two medicines`, advice: `Both contain ${ingredient}. Check that this is intended; the daily total is checked below.`, ...pair });
      }
      for (const cls of DUPLICATE_CLASSES) {
        const xs = matching(x.ingredients, cls.group);
        const ys = matching(y.ingredients, cls.group);
        if (!xs.length || !ys.length || xs.some((d) => ys.includes(d))) continue;
        add({ severity: 'moderate', kind: 'duplicate', title: `Two ${cls.label}`, advice: `${x.item.label} and ${y.item.label} are both ${cls.label}. Usually only one is needed.`, ...pair });
      }
    }
  }

  // Daily totals per ingredient across all lines (adults).
  if (adult) {
    const totals = new Map<string, { mg: number; medicines: string[]; refs: string[]; touchesNew: boolean }>();
    for (const { item } of parsed) {
      const daily = dailyMg(item);
      if (!daily) continue;
      for (const [ingredient, mg] of daily) {
        const t = totals.get(ingredient) ?? { mg: 0, medicines: [], refs: [], touchesNew: false };
        t.mg += mg; t.medicines.push(item.label); t.refs.push(item.ref); t.touchesNew ||= !item.existing;
        totals.set(ingredient, t);
      }
    }
    for (const [ingredient, t] of totals) {
      const max = ADULT_DAILY_MAX_MG[ingredient];
      if (!max || t.mg <= max + 1e-9 || !t.touchesNew) continue;
      const severe = ingredient === 'paracetamol' || t.mg >= max * 1.5;
      add({
        severity: severe ? 'major' : 'moderate', kind: 'dose', title: `${title(ingredient)} ${fmt(t.mg)} a day`,
        advice: `Above the usual adult maximum of ${fmt(max)} a day${t.medicines.length > 1 ? ' (added across the medicines listed)' : ''}. Check the dose, strength and frequency.`,
        medicines: t.medicines, refs: t.refs,
      });
    }
  } else if (parsed.some(({ item, ingredients }) => !item.existing && ingredients.some((d) => ADULT_DAILY_MAX_MG[d]))) {
    add({ severity: 'info', kind: 'dose', title: 'Child: check dose by weight', advice: 'Adult maximum doses do not apply. Calculate the dose in mg/kg from the child\'s current weight.', medicines: [], refs: [] });
  }

  for (const { item, ingredients } of parsed) {
    if (item.existing) continue;
    const one = { medicines: [item.label], refs: [item.ref] };
    const weekly = ingredients.find((d) => WEEKLY_ONLY.includes(d));
    if (weekly && !/week/i.test(item.frequency ?? '')) {
      add({ severity: 'major', kind: 'frequency', title: `${title(weekly)} is taken once a WEEK`, advice: `${title(weekly)} is normally prescribed once weekly; daily dosing has caused fatal overdoses. Set the frequency to Weekly unless this is a deliberate specialist regimen.`, ...one });
    }
    if (age !== null) {
      for (const rule of AGE_RULES) {
        if (!matching(ingredients, rule.drugs).length) continue;
        const applies = (rule.maxAgeExclusive !== undefined && age < rule.maxAgeExclusive) || (rule.minAge !== undefined && age >= rule.minAge);
        if (applies) add({ severity: rule.severity, kind: 'age', title: rule.title, advice: rule.advice, ...one });
      }
    }
    if ((patient.gender ?? '').toLowerCase() === 'female' && age !== null && age >= 12 && age <= 50 && matching(ingredients, 'TERATOGEN').length) {
      add({ severity: 'info', kind: 'pregnancy', title: 'Harmful in pregnancy', advice: `${item.label} can harm an unborn baby. Confirm she is not pregnant and is using reliable contraception.`, ...one });
    }
  }

  return [...alerts.values()].sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || a.title.localeCompare(b.title));
}

/** Serious alerts that need a reason before the prescription can be saved (allergies are blocked separately). */
export function needsOverride(alerts: SafetyAlert[]): boolean {
  return alerts.some((a) => a.severity === 'major' && a.kind !== 'allergy');
}

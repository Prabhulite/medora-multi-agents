import type { Medicine } from './opConsult.api';

/** Dose pattern: morning-afternoon-night (four slots = with evening). */
export const FREQUENCIES = [
  { value: '1-0-1', label: '1-0-1', perDay: 2, hint: 'Morning & night' },
  { value: '1-1-1', label: '1-1-1', perDay: 3, hint: 'Three times' },
  { value: '1-0-0', label: '1-0-0', perDay: 1, hint: 'Morning' },
  { value: '0-0-1', label: '0-0-1', perDay: 1, hint: 'Night' },
  { value: '0-1-0', label: '0-1-0', perDay: 1, hint: 'Afternoon' },
  { value: '1-1-0', label: '1-1-0', perDay: 2, hint: 'Morning & afternoon' },
  { value: '1-1-1-1', label: '1-1-1-1', perDay: 4, hint: 'Four times' },
  { value: 'SOS', label: 'SOS', perDay: 0, hint: 'Only when needed' },
  { value: 'STAT', label: 'Stat', perDay: 1, hint: 'Once, now' },
  { value: 'Weekly', label: 'Weekly', perDay: 1 / 7, hint: 'Once a week' },
] as const;

export const FOOD_TIMINGS = ['After food', 'Before food', 'With food', 'Empty stomach', 'At bedtime'] as const;
export const DAY_CHOICES = [1, 3, 5, 7, 10, 15, 30] as const;
export const ROUTES = ['oral', 'sublingual', 'topical', 'inhaled', 'injection', 'eye', 'ear', 'nasal', 'rectal', 'vaginal', 'iv'] as const;

const COUNTABLE = new Set(['tablet', 'capsule', 'sachet', 'respules', 'suppository']);

/** Sensible starting values when a medicine is picked, based on its form. The doctor adjusts as needed. */
export function defaultsFor(medicine: Medicine): { dose: string; frequency: string; food: string; route: string; days: number } {
  const form = medicine.form.toLowerCase();
  if (form === 'tablet' || form === 'capsule') return { dose: '1', frequency: '1-0-1', food: 'After food', route: 'oral', days: 5 };
  if (form === 'syrup' || form === 'suspension' || form === 'solution') return { dose: '5 ml', frequency: '1-1-1', food: 'After food', route: 'oral', days: 5 };
  if (form === 'drops') return { dose: '1 ml', frequency: '1-1-1', food: 'After food', route: 'oral', days: 5 };
  if (form === 'eye drops') return { dose: '1 drop', frequency: '1-1-1', food: '', route: 'eye', days: 5 };
  if (form === 'ear drops') return { dose: '2 drops', frequency: '1-1-1', food: '', route: 'ear', days: 5 };
  if (form === 'nasal drops' || form === 'spray') return { dose: '2 drops', frequency: '1-1-1', food: '', route: 'nasal', days: 5 };
  if (form === 'inhaler') return { dose: '2 puffs', frequency: '1-0-1', food: '', route: 'inhaled', days: 30 };
  if (form === 'respules') return { dose: '1 respule', frequency: '1-1-1', food: '', route: 'inhaled', days: 3 };
  if (form === 'injection') return { dose: '1', frequency: 'STAT', food: '', route: 'injection', days: 1 };
  if (form === 'infusion') return { dose: '1 bag', frequency: 'STAT', food: '', route: 'iv', days: 1 };
  if (['ointment', 'cream', 'gel', 'lotion'].includes(form)) return { dose: 'Apply', frequency: '1-0-1', food: '', route: 'topical', days: 7 };
  if (form === 'sachet') return { dose: '1', frequency: '1-0-0', food: 'After food', route: 'oral', days: 5 };
  if (form === 'suppository') return { dose: '1', frequency: 'SOS', food: '', route: 'rectal', days: 1 };
  if (form === 'powder') return { dose: '1 tsp', frequency: '0-0-1', food: 'At bedtime', route: 'oral', days: 7 };
  return { dose: '1', frequency: '1-0-1', food: '', route: 'oral', days: 5 };
}

/** Units to dispense: tablets/capsules counted per dose; liquids, creams and inhalers dispensed as one pack. */
export function suggestQuantity(medicine: Medicine, dose: string, frequency: string, days: number): number {
  const form = medicine.form.toLowerCase();
  if (!COUNTABLE.has(form) && form !== 'injection' && form !== 'infusion') return 1;
  const perDay = FREQUENCIES.find((f) => f.value === frequency)?.perDay ?? 1;
  const perDose = Number.parseFloat(dose) > 0 ? Number.parseFloat(dose) : 1;
  if (frequency === 'SOS') return Math.max(1, Math.ceil(perDose * Math.min(days, 5)));
  if (frequency === 'STAT') return Math.max(1, Math.ceil(perDose));
  return Math.max(1, Math.ceil(perDose * perDay * Math.max(days, 1)));
}

/** "1" -> "1 tab" for countable forms, so the print reads naturally. */
export function doseText(medicine: Pick<Medicine, 'form'>, dose: string) {
  const form = medicine.form.toLowerCase();
  if (/^\d+(\.\d+)?$/.test(dose.trim())) {
    if (form === 'tablet') return `${dose.trim()} tab`;
    if (form === 'capsule') return `${dose.trim()} cap`;
    if (form === 'injection') return `${dose.trim()} inj`;
  }
  return dose.trim();
}

export function medicineLabel(m: Pick<Medicine, 'brandName'>) { return m.brandName; }

export function frequencyHint(value: string | null | undefined) {
  return FREQUENCIES.find((f) => f.value === value)?.hint ?? '';
}

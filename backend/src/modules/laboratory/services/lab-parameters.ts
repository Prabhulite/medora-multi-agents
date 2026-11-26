/** One measured item of a test, e.g. Haemoglobin in g/dL with normal range 13-17. */
export interface LabParameter { name: string; unit: string | null; low: number | null; high: number | null; range: string | null }
/** The value entered for a parameter, with the unit / range copied from the test and a High / Low flag. */
export interface LabResultValue extends LabParameter { value: string; flag: 'H' | 'L' | null }

export function rangeText(p: LabParameter) {
  if (p.range) return p.range;
  if (p.low !== null && p.high !== null) return `${p.low} - ${p.high}`;
  if (p.low !== null) return `>= ${p.low}`;
  if (p.high !== null) return `<= ${p.high}`;
  return null;
}

/** Flags a numeric value outside the normal range; text values (e.g. "Negative") are not flagged. */
export function flagFor(value: string, p: LabParameter): 'H' | 'L' | null {
  const n = Number(value.replace(/,/g, '').trim());
  if (!Number.isFinite(n) || value.trim() === '') return null;
  if (p.high !== null && n > p.high) return 'H';
  if (p.low !== null && n < p.low) return 'L';
  return null;
}

/** Matches entered values to the test's parameters (by name) and builds the stored values plus a one-line summary. */
export function buildResultValues(parameters: LabParameter[], entered: Array<{ name: string; value: string }>) {
  const byName = new Map(entered.map((e) => [e.name.trim().toLowerCase(), e.value.trim()]));
  const unknown = entered.filter((e) => !parameters.some((p) => p.name.toLowerCase() === e.name.trim().toLowerCase()));
  if (unknown.length) throw new Error(`Unknown parameter: ${unknown.map((u) => u.name).join(', ')}`);
  const values: LabResultValue[] = parameters.filter((p) => byName.get(p.name.toLowerCase())).map((p) => {
    const value = byName.get(p.name.toLowerCase())!;
    return { ...p, value, flag: flagFor(value, p) };
  });
  const summary = values.map((v) => `${v.name} ${v.value}${v.unit ? ` ${v.unit}` : ''}${v.flag ? ` (${v.flag})` : ''}`).join('; ');
  return { values, summary };
}

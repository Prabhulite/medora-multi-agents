import type { LaboratoryParameter } from './laboratory.api';

/** Parameters are typed one per line:  Name | unit | low - high   (or a text range, e.g. "Negative"). */
export function parametersToText(list: LaboratoryParameter[] = []) {
  return list.map((p) => [p.name, p.unit ?? '', p.range ?? (p.low !== null || p.high !== null ? `${p.low ?? ''} - ${p.high ?? ''}` : '')].join(' | ').replace(/( \| )+$/, '')).join('\n');
}

export function parseParameters(text: string): { list: LaboratoryParameter[]; error: string } {
  const list: LaboratoryParameter[] = [];
  for (const [i, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line) continue;
    const [name = '', unit = '', range = ''] = line.split('|').map((x) => x.trim());
    if (!name) return { list, error: `Line ${i + 1}: parameter name is missing` };
    const m = range.match(/^(-?\d+(?:\.\d+)?)\s*(?:-|to|–)\s*(-?\d+(?:\.\d+)?)$/i);
    const low = m ? Number(m[1]) : null;
    const high = m ? Number(m[2]) : null;
    if (low !== null && high !== null && low > high) return { list, error: `Line ${i + 1}: low is above high` };
    list.push({ name, unit: unit || null, low, high, range: m ? null : range || null });
  }
  const names = list.map((p) => p.name.toLowerCase());
  if (new Set(names).size !== names.length) return { list, error: 'Two parameters have the same name' };
  return { list, error: '' };
}

/** Same rule as the server: a number above high is H, below low is L. */
export function flagOf(value: string, p: LaboratoryParameter): 'H' | 'L' | null {
  const n = Number(value.replace(/,/g, '').trim());
  if (!value.trim() || !Number.isFinite(n)) return null;
  if (p.high !== null && n > p.high) return 'H';
  if (p.low !== null && n < p.low) return 'L';
  return null;
}

export function rangeOf(p: LaboratoryParameter) {
  if (p.range) return p.range;
  if (p.low !== null && p.high !== null) return `${p.low} - ${p.high}`;
  if (p.low !== null) return `>= ${p.low}`;
  if (p.high !== null) return `<= ${p.high}`;
  return '';
}

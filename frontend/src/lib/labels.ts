const ACRONYMS: Record<string, string> = { id: 'ID', grn: 'GRN', mrd: 'UHID', epf: 'EPF', etf: 'ETF', opd: 'OPD', ipd: 'IPD', bht: 'BHT', va: 'VA', pd: 'PD', sph: 'SPH', cyl: 'CYL', qty: 'Qty', no: 'No.' };

/** Turns a data key such as `reorderLevel` or `grn_number` into a column or field label ("Reorder Level", "GRN Number"). */
export function humanizeKey(key: string): string {
  return key
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .trim()
    .split(/\s+/)
    .map((word) => ACRONYMS[word.toLowerCase()] ?? word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

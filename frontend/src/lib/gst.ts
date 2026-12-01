/** GST rates allowed on a line. 0 = exempt (healthcare services are exempt from GST in India). */
export const GST_RATES = [0, 5, 12, 18, 28] as const;
export const GST_OPTIONS = GST_RATES.map((r) => ({ value: String(r), label: r === 0 ? '0% (exempt)' : `${r}%` }));

/**
 * Prices are GST-inclusive. Splits an amount into taxable value and GST:
 * 100 at 18% -> taxable 84.75 + GST 15.25.
 */
export function splitGst(amount: number, rate: number | null | undefined) {
  const r = Number(rate) || 0;
  if (r <= 0) return { taxable: round(amount), gst: 0 };
  const taxable = round(amount / (1 + r / 100));
  return { taxable, gst: round(amount - taxable) };
}
export const round = (n: number) => Math.round(n * 100) / 100;

/** Totals per GST rate for the summary box (CGST and SGST are half each). */
export function gstSummary(lines: Array<{ amount: number; gstRate?: number | null }>) {
  const by = new Map<number, { taxable: number; gst: number }>();
  for (const l of lines) {
    const r = Number(l.gstRate) || 0;
    if (r <= 0) continue;
    const s = splitGst(l.amount, r);
    const cur = by.get(r) ?? { taxable: 0, gst: 0 };
    by.set(r, { taxable: round(cur.taxable + s.taxable), gst: round(cur.gst + s.gst) });
  }
  return [...by.entries()].sort((a, b) => a[0] - b[0]).map(([rate, v]) => ({ rate, ...v }));
}

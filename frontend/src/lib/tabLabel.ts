/** Tab ids shown as labels in sentence case, like the OPD tabs: "credit bills" → "Credit bills"; "GRN" stays. */
export function tabLabel(id: string): string {
  const text = id.replace(/[_-]+/g, ' ').trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function highlightMatches(text: string, query: string): Array<{ text: string; match: boolean }> {
  const term = query.trim().toLocaleLowerCase();
  if (!term) return [{ text, match: false }];
  const lower = text.toLocaleLowerCase();
  const parts: Array<{ text: string; match: boolean }> = [];
  let start = 0;
  for (let index = lower.indexOf(term, start); index !== -1; index = lower.indexOf(term, start)) {
    if (index > start) parts.push({ text: text.slice(start, index), match: false });
    parts.push({ text: text.slice(index, index + term.length), match: true });
    start = index + term.length;
  }
  if (start < text.length) parts.push({ text: text.slice(start), match: false });
  return parts;
}

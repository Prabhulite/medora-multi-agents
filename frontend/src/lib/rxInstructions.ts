/**
 * The doctor portal saves each medicine's instructions as "Diagnosis: … | timing | note | Notes: …".
 * Diagnosis and general notes are the same on every line of one prescription, so screens and prints show them once.
 */
export function splitInstructions(text: string | null | undefined) {
  const parts = (text || '').split(' | ').map((p) => p.trim()).filter(Boolean);
  const diagnosis = parts.find((p) => p.startsWith('Diagnosis:'))?.slice(10).trim() || '';
  const notes = parts.find((p) => p.startsWith('Notes:'))?.slice(6).trim() || '';
  const own = parts.filter((p) => !p.startsWith('Diagnosis:') && !p.startsWith('Notes:')).join(' · ');
  return { diagnosis, notes, own };
}

/** Diagnosis / notes shared by every line (printed once), and each line's own text without them. */
export function groupInstructions(lines: Array<string | null | undefined>) {
  const split = lines.map(splitInstructions);
  const shared = (key: 'diagnosis' | 'notes') => (split.length && split.every((s) => s[key] && s[key] === split[0][key]) ? split[0][key] : '');
  const diagnosis = shared('diagnosis');
  const notes = shared('notes');
  const perLine = split.map((s) => [diagnosis ? '' : s.diagnosis && `Diagnosis: ${s.diagnosis}`, s.own, notes ? '' : s.notes].filter(Boolean).join(' · '));
  return { diagnosis, notes, perLine };
}

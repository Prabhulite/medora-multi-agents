export function selectScannedBatch<T extends { medicationId: number; medicationCode: string; barcode?: string | null; expiryDate: string; quantity: number; isQuarantined: boolean; id: number }>(items: T[], code: string, today: string): T | null {
  const matches = items.filter((item) => (item.barcode === code || item.medicationCode === code) && item.quantity > 0 && !item.isQuarantined && item.expiryDate.slice(0, 10) >= today);
  if (!matches.length || new Set(matches.map((item) => item.medicationId)).size !== 1) return null;
  return matches.sort((a, b) => a.expiryDate.localeCompare(b.expiryDate) || a.id - b.id)[0];
}

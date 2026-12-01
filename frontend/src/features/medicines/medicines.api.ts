import { api } from '../../lib/api';
import type { MedicineNameRow } from '../pharmacy/stockImport';

interface Envelope<T> { success: boolean; data: T }

export interface Medicine { id: number; medicineCode: string; brandName: string; genericName: string; form: string | null; strength: string | null; barcode?: string | null; isActive: boolean; updatedAt: string }
export interface MedicineFields { brandName: string; genericName?: string | null; form?: string | null; strength?: string | null }
export interface MedicineImportResult {
  committed: boolean;
  summary: { rows: number; newMedicines: number; existing: number; errors: number };
  rows: Array<{ row: number; brandName: string; strength: string | null; status: 'new' | 'exists' | 'error'; message: string }>;
}

/** The medicine list doctors prescribe from (names only; stock and billing are in the hospital's own pharmacy software). */
export const medicinesApi = {
  async list(search: string, all: boolean) {
    const r = await api.get<Envelope<{ items: Medicine[]; activeTotal: number }>>('/pharmacy/medicine-list', { params: { search: search.trim(), all: all ? '1' : '0' } });
    return r.data.data;
  },
  async create(fields: MedicineFields) { return (await api.post<Envelope<Medicine>>('/pharmacy/medicine-list', fields)).data.data; },
  async update(id: number, fields: Partial<MedicineFields> & { isActive?: boolean }) { return (await api.patch<Envelope<Medicine>>(`/pharmacy/medicine-list/${id}`, fields)).data.data; },
  /** Pack barcode for ward scanning; null clears it. */
  async setBarcode(id: number, barcode: string | null) { return (await api.patch<Envelope<{ id: number; barcode: string | null }>>(`/pharmacy/medications/${id}/barcode`, { barcode })).data.data; },
  async importNames(rows: MedicineNameRow[], commit: boolean) { return (await api.post<Envelope<MedicineImportResult>>('/pharmacy/medicine-list/import', { rows, commit })).data.data; },
};

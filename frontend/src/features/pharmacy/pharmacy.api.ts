import { api } from '../../lib/api';

export interface InventoryBatch {
  id: number;
  medicationId: number;
  medicationName: string;
  medicationCode: string;
  barcode?: string | null;
  gstRate?: number | null;
  batchNumber: string;
  expiryDate: string;
  purchasePrice: number;
  sellingPrice: number;
  quantity: number;
  reorderLevel: number;
  storageLocation: string | null;
  isQuarantined: boolean;
}

export interface ReceiveStockPayload {
  medicationId: number;
  batchNumber: string;
  expiryDate: string;
  purchasePrice: number;
  sellingPrice: number;
  quantity: number;
  reorderLevel?: number;
  storageLocation?: string | null;
  reference?: string | null;
}

export interface DispenseStockPayload {
  batchId: number;
  quantity: number;
  patientId?: number | null;
  prescriptionId?: number | null;
  reference?: string | null;
  fefoOverrideReason?: string | null;
  /** Emergency / counter issue to an admitted patient: added to the running inpatient bill. */
  chargeToAdmission?: boolean;
}
export interface DispenseRecord { id: number; quantity: number; createdAt: string; reference: string | null; batch: { batchNumber: string; medication: { brandName: string } }; prescription: { id: number; medicineName: string } | null; createdBy: { fullName: string } | null }
export interface PharmacyPatientCandidate { id: number; mrdNumber: string; fullName: string; admissionNumber?: string | null }
export interface InventoryMedicationCandidate { id: number; medicineCode: string; brandName: string; genericName: string; barcode?: string | null; gstRate?: string | number | null }
export interface StockMovement { id: number; type: 'receipt' | 'dispense' | 'adjustment' | 'quarantine' | 'release' | 'disposal'; quantity: number; reference: string | null; notes: string | null; fefoOverrideReason: string | null; createdAt: string; createdByName: string | null }
export interface StockMovementPage { items: StockMovement[]; total: number; page: number; pageSize: number }
export interface StockAdjustment { batchId: number; previousQuantity: number; countedQuantity: number; difference: number; movementId: number }
export interface InventorySummary { units: number; batches: number; lowStock: number; quarantined: number; expired: number; expiring: number }
export interface InventoryWorklist { items: InventoryBatch[]; total: number; page: number; pageSize: number; summary: InventorySummary }
export interface PharmacyActivity { received: number; dispensed: number; recent: Array<{ id: number; type: string; quantity: number; createdAt: string; medicine: string; batch: string }> }
export interface RecentPharmacyBill { id: number; invoiceNumber: string; patientName: string; createdAt: string; total: number; balance: number; status: string }

interface ApiEnvelope<T> { data: T; }

function unwrap<T>(value: ApiEnvelope<T> | T): T {
  return value && typeof value === 'object' && 'data' in value
    ? (value as ApiEnvelope<T>).data
    : value;
}

function mapBatch(row: any): InventoryBatch {
  const medication = row.medication || {};
  return {
    id: Number(row.id),
    medicationId: Number(row.medicationId ?? medication.id),
    medicationName: row.medicationName || medication.brandName || medication.genericName || 'Unknown medication',
    medicationCode: row.medicationCode || medication.medicineCode || medication.code || '',
    barcode: row.barcode ?? medication.barcode ?? null,
    gstRate: (row.gstRate ?? medication.gstRate) == null ? null : Number(row.gstRate ?? medication.gstRate),
    batchNumber: row.batchNumber || row.batch || '—',
    expiryDate: row.expiryDate,
    purchasePrice: Number(row.purchasePrice || 0),
    sellingPrice: Number(row.sellingPrice || 0),
    quantity: Number(row.quantity || 0),
    reorderLevel: Number(row.reorderLevel || 0),
    storageLocation: row.storageLocation || null,
    isQuarantined: Boolean(row.isQuarantined),
  };
}

export interface StockImportPreviewRow { row: number; status: 'ok' | 'error'; message: string; isNewMedicine: boolean; medicineName: string; batchNumber: string; expiryDate: string; quantity: number; purchasePrice: number; sellingPrice: number }
export interface StockImportResult { committed: boolean; summary: { rows: number; errors: number; newMedicines: number; units: number; value: number; zeroedBatches?: number }; rows: StockImportPreviewRow[] }

export interface DispensedLine { prescriptionId: number; medicineName: string; batchNumber: string; expiryDate: string; quantity: number; unitPrice: number; amount: number; withoutStock?: boolean }
export interface DispensePrescriptionsResult { patientId: number; lines: DispensedLine[]; total: number; invoice: { id: number; invoiceNumber: string; total: number; paidAmount: number; balanceAmount: number; status: string } | null; inpatient?: { admissionId: number; admissionNumber: string; amount: number } }
/** 'inpatient' = add to the admitted patient's running inpatient bill (paid at discharge). */
export type PharmacyPaymentMethod = 'cash' | 'card' | 'upi' | 'bank_transfer' | 'credit' | 'inpatient';
export interface PharmacyBillLine { medicineName: string; genericName: string | null; hsnCode: string | null; gstRate: number | null; batchNumber: string; expiryDate: string | null; quantity: number; unitPrice: number; amount: number }
export interface PharmacyBill { invoiceId: number; invoiceNumber: string; billedAt: string; status: string; patientName: string; patientMrdNumber: string; doctorName: string | null; rxNumber: string | null; lines: PharmacyBillLine[]; total: number; paidAmount: number; balanceAmount: number; payments: Array<{ amount: number; method: string; paidAt: string }> }

export interface MedicineTaxRow { id: number; medicineCode: string; brandName: string; genericName: string; form: string | null; strength: string | null; hsnCode: string | null; gstRate: number | null }

/** A medicine doctors prescribed by typing a name the catalog doesn't have (patients bought it outside). */
export interface NotInCatalogRow { nameKey: string; medicineName: string; timesPrescribed: number; patients: number; doctors: string | null; firstPrescribedAt: string; lastPrescribedAt: string }

export const pharmacyApi = {
  async catalogWithoutStock(search: string): Promise<InventoryMedicationCandidate[]> {
    const response = await api.get<ApiEnvelope<InventoryMedicationCandidate[]>>('/pharmacy/inventory/catalog-without-stock', { params: { search } });
    return response.data.data;
  },
  async createDirectBill(payload: { patientId: number; items: Array<{ batchId: number; quantity: number; expectedUnitPrice?: number } | { medicationId: number; quantity: number; unitPrice: number }>; method: 'cash' | 'card' | 'upi' | 'bank_transfer' | 'credit'; amountReceived: number; reference?: string | null }): Promise<{ id: number; invoiceNumber: string; total: number }> {
    const response = await api.post<ApiEnvelope<{ id: number; invoiceNumber: string; total: number }>>('/pharmacy/bills/direct', payload);
    return response.data.data;
  },
  async dailyBillSummary(): Promise<{ bills: number; sales: number }> {
    const response = await api.get<ApiEnvelope<{ bills: number; sales: number }>>('/pharmacy/bills/summary');
    return response.data.data;
  },
  async recentBills(page = 1): Promise<RecentPharmacyBill[]> {
    const response = await api.get<ApiEnvelope<RecentPharmacyBill[]>>('/pharmacy/bills/recent', { params: { page } });
    return response.data.data;
  },
  async dashboardActivity(): Promise<PharmacyActivity> {
    const response = await api.get<ApiEnvelope<PharmacyActivity>>('/pharmacy/inventory/dashboard-activity');
    return response.data.data;
  },
  async notInCatalog(): Promise<NotInCatalogRow[]> {
    const response = await api.get<ApiEnvelope<NotInCatalogRow[]>>('/pharmacy/prescriptions/not-in-catalog');
    return unwrap(response.data);
  },
  async medicationTax(search: string): Promise<MedicineTaxRow[]> {
    const response = await api.get<ApiEnvelope<MedicineTaxRow[]>>('/pharmacy/medications-tax', { params: search.trim() ? { search: search.trim() } : {} });
    return unwrap(response.data);
  },
  /** Same HSN and/or GST % for many medicines in one save; leave a field out to keep each medicine's own value. */
  async bulkUpdateMedicationTax(ids: number[], change: { hsnCode?: string | null; gstRate?: number | null }): Promise<Array<{ id: number; hsnCode: string | null; gstRate: number | null }>> {
    const response = await api.post<ApiEnvelope<Array<{ id: number; hsnCode: string | null; gstRate: number | null }>>>('/pharmacy/medications-tax/bulk', { ids, ...change });
    return unwrap(response.data);
  },
  async updateMedicationTax(id: number, payload: { hsnCode: string | null; gstRate: number | null }): Promise<{ id: number; hsnCode: string | null; gstRate: number | null }> {
    const response = await api.patch<ApiEnvelope<{ id: number; hsnCode: string | null; gstRate: number | null }>>(`/pharmacy/medications-tax/${id}`, payload);
    return unwrap(response.data);
  },
  /** Pharmacy bill for printing or reprinting (lines with HSN, GST, batch and expiry). */
  async pharmacyBill(invoiceId: number): Promise<PharmacyBill> {
    const response = await api.get<ApiEnvelope<PharmacyBill>>(`/pharmacy/bills/${invoiceId}`);
    return unwrap(response.data);
  },
  /** Dispenses several prescribed medicines for one patient at once (earliest-expiry stock first). */
  async dispensePrescriptions(patientId: number, items: Array<{ prescriptionId: number; quantity: number; withoutStock?: boolean; unitPrice?: number }>, bill?: { method: PharmacyPaymentMethod; amountReceived: number; reference?: string | null }): Promise<DispensePrescriptionsResult> {
    const response = await api.post<ApiEnvelope<DispensePrescriptionsResult>>('/pharmacy/inventory/dispense-prescriptions', { patientId, items, ...(bill ? { bill } : {}) });
    return unwrap(response.data);
  },
  /** Sends sheet rows for checking (commit=false) or saving (commit=true). */
  async importStock(rows: Array<Record<string, string | number>>, commit: boolean, reference: string | null, skipErrors = false, mode: 'add' | 'replace' = 'add'): Promise<StockImportResult> {
    const response = await api.post<ApiEnvelope<StockImportResult>>('/pharmacy/inventory/import', { rows, commit, reference, skipErrors, mode });
    return unwrap(response.data);
  },
  async medicationCandidates(search: string): Promise<InventoryMedicationCandidate[]> {
    const response = await api.get<ApiEnvelope<InventoryMedicationCandidate[]>>('/pharmacy/inventory/medications', { params: { search } });
    return response.data.data;
  },
  async medicationBatches(medicationId: number): Promise<InventoryBatch[]> {
    const response = await api.get<ApiEnvelope<any[]>>(`/pharmacy/inventory/medications/${medicationId}/batches`);
    return response.data.data.map(mapBatch);
  },
  async inventoryWorklist(page: number, pageSize: number, search: string, alert: string | null, available = false): Promise<InventoryWorklist> {
    const response = await api.get<ApiEnvelope<InventoryWorklist>>('/pharmacy/inventory/worklist', { params: { page, pageSize, ...(search.trim() ? { search: search.trim() } : {}), ...(alert ? { alert } : {}), ...(available ? { available: 'true' } : {}) } });
    return { ...response.data.data, items: response.data.data.items.map(mapBatch) };
  },
  async disposeStock(batchId: number, expectedQuantity: number, quantity: number, reason: string): Promise<void> {
    await api.post(`/pharmacy/inventory/batches/${batchId}/disposals`, { expectedQuantity, quantity, reason });
  },
  async setBatchQuarantine(batchId: number, quarantined: boolean, reason: string): Promise<void> {
    await api.post(`/pharmacy/inventory/batches/${batchId}/${quarantined ? 'quarantine' : 'release'}`, { reason });
  },
  async movements(batchId: number, page = 1): Promise<StockMovementPage> {
    const response = await api.get<ApiEnvelope<StockMovementPage>>(`/pharmacy/inventory/batches/${batchId}/movements`, { params: { page, pageSize: 25 } });
    return response.data.data;
  },
  async adjustStock(batchId: number, expectedQuantity: number, countedQuantity: number, reason: string): Promise<StockAdjustment> {
    const response = await api.post<ApiEnvelope<StockAdjustment>>(`/pharmacy/inventory/batches/${batchId}/adjustments`, { expectedQuantity, countedQuantity, reason });
    return response.data.data;
  },
  async patients(search: string): Promise<PharmacyPatientCandidate[]> {
    const response = await api.get<ApiEnvelope<PharmacyPatientCandidate[]>>('/pharmacy/inventory/patients', { params: { search } });
    return response.data.data;
  },
  async listDispenses(patientId: number): Promise<DispenseRecord[]> {
    const response = await api.get<ApiEnvelope<DispenseRecord[]> | DispenseRecord[]>('/pharmacy/inventory/dispenses', { params: { patientId } });
    return unwrap(response.data) || [];
  },
  async listInventory(): Promise<InventoryBatch[]> {
    const response = await api.get<ApiEnvelope<any[]> | any[]>('/pharmacy/inventory');
    const rows = unwrap(response.data) || [];
    return rows.map(mapBatch);
  },

  async receiveStock(payload: ReceiveStockPayload): Promise<InventoryBatch> {
    const response = await api.post<ApiEnvelope<any> | any>('/pharmacy/inventory/receipts', payload);
    return mapBatch(unwrap(response.data));
  },

  async dispenseStock(payload: DispenseStockPayload): Promise<InventoryBatch> {
    const response = await api.post<ApiEnvelope<unknown> | unknown>('/pharmacy/inventory/dispense', payload);
    return mapBatch(unwrap(response.data));
  },
};

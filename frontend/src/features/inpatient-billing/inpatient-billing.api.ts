import { api } from '../../lib/api';
export interface Admission { id:number; admissionNumber:string; patientName:string; mrdNumber:string; wardName:string; bedNumber:string; status:string; billingStatus:string; invoiceId:number|null }
export interface BillLine { id:number; category:string; doctorName?:string|null; doctorId?:number|null; allocationId?:number|null; head?:string; billHead?:string|null; gstRate?:number|null; chargeDate:string; description:string; quantity:number; unitPrice:number; amount:number; status:string }
export interface BillAdmission extends Admission { patientId?:number; admittedOn?:string|null; dischargedOn?:string|null; doctorName?:string|null; admittedAt?:string|null; dischargedAt?:string|null }
export interface Bill { kind?:'ip'|'er'; movedTo?:{admissionId:number;admissionNumber:string}|null; advances?:Array<{id:number;receiptNumber:string;amount:number;method:string;status:string;receivedAt:string}>; admission:BillAdmission; account:{status:string;invoiceId:number|null;finalizedAt?:string|null;discount?:number;tax?:number}; treatmentPackage?:TreatmentPackageOnBill|null; lines:BillLine[]; byCategory:Array<{category:string;label:string;amount:number}>; byHead?:Array<{head:string;label:string;lines:number;amount:number}>; totals:{gross:number;advances:number;balanceDue:number;net:number;discount?:number;tax?:number}; invoice:{invoiceNumber:string;total:number;balanceAmount:number;paidAmount?:number}|null }
export interface BillHeadOption { key:string; label:string }
/** `source`: 'service' = Services list (same as the OP bill); 'charge' = older Charge master item. */
export interface PriceListItem { id:number; code:string; name:string; category:string; unitPrice:number; source?:'service'|'charge' }
export interface RoomTariff { id:number; wardId:number; wardName:string; bedId:number|null; bedNumber:string|null; dailyRate:number; effectiveFrom:string; isActive:boolean; gstRate?:string|number|null; nursingRate?:string|number|null; housekeepingRate?:string|number|null; admissionFee?:string|number|null }
export interface MedicationOption { id:number;code:string;name:string }
export interface WardRequest { id:number;requestNumber:string;admissionId:number;status:string;requestedAt:string;lines?:Array<{id:number;medicationId:number;medicationName:string;requestedQuantity:number;issuedQuantity:number}>;issues?:Array<{id:number;issueNumber:string;status:string;allocations:Array<{id:number;quantity:number;returnedQuantity:number;unitPrice:number}>}> }
const root='/inpatient-billing';const get=async<T,>(path:string,params?:object)=>(await api.get<{data:T}>(root+path,{params})).data.data;const post=async<T,>(path:string,body:object={})=>(await api.post<{data:T}>(root+path,body)).data.data;
/** A medicine from the list with the rate from the last stock import (null if never imported). */
export interface MedicineRate { id:number; name:string; genericName:string|null; strength:string|null; form:string|null; rate:number|null }
export const inpatientApi={
  medicines:(search='')=>get<MedicineRate[]>('/medicines',{search}),
  admissions:()=>get<Admission[]>('/admissions',{status:'all'}),billHeads:()=>get<BillHeadOption[]>('/bill-heads'),priceList:(search='')=>get<PriceListItem[]>('/charge-items',{search}),bill:(id:number)=>get<Bill>(`/admissions/${id}/bill`),tariffs:()=>get<RoomTariff[]>('/tariffs'),wards:()=>get<Array<{id:number;name:string;beds:Array<{id:number;number:string}>}>>('/wards'),
  createTariff:(v:object)=>post('/tariffs',v),updateCharge:async(id:number,lineId:number,v:object)=>(await api.patch(`${root}/admissions/${id}/charges/${lineId}`,v)).data,updateTariff:async(id:number,v:object)=>(await api.patch(`${root}/tariffs/${id}`,v)).data,doctors:(search='')=>get<Array<{id:number;doctorCode:string;name:string}>>('/doctors',{search}),roomCharges:(id:number)=>post<{accrual:RoomRentResult;bill:Bill}>(`/admissions/${id}/room-charges`),addCharge:(id:number,v:object)=>post<Bill>(`/admissions/${id}/charges`,v),cancelCharge:(id:number,chargeId:number,reason:string)=>post<Bill>(`/admissions/${id}/charges/${chargeId}/cancel`,{reason}),advance:(id:number,v:object)=>post<Bill>(`/admissions/${id}/advances`,v),finalize:(id:number,v:object)=>post<Bill>(`/admissions/${id}/finalize`,v),
  medications:(search='')=>get<MedicationOption[]>('/medications',{search}),requests:()=>get<WardRequest[]>('/ward-requests'),request:(id:number)=>get<WardRequest>(`/ward-requests/${id}`),createRequest:(v:object)=>post<WardRequest>('/ward-requests',v),issue:(id:number,v:object)=>post(`/ward-requests/${id}/issue`,v),receive:(id:number)=>post(`/ward-issues/${id}/receive`),returnMedicine:(id:number,v:object)=>post(`/ward-issues/${id}/return`,v),
};

/** What "Add room rent" did: days added, days already on the bill, and days with no room rate for the ward. */
export interface RoomRentResult { from: string | null; to: string | null; created: number; cancelled: number; unchanged: number; waived: number; missingTariffDays: string[] }

/** Whose running bill: an admission (inpatient) or an emergency (ER) case. Both use the same lines, advances and screens. */
export type BillTarget = { kind: 'ip' | 'er'; id: number };
/** The bill calls for one admission or ER case (ER: no room rent; its final bill takes payment straight away). */
export const billApi = (t: BillTarget) => {
  const base = t.kind === 'ip' ? `/admissions/${t.id}` : `/emergency/${t.id}`;
  return {
    bill: () => get<Bill>(`${base}/bill`),
    addCharge: (v: object) => post<Bill>(`${base}/charges`, v),
    updateCharge: async (lineId: number, v: object) => (await api.patch<{ data: Bill }>(`${root}${base}/charges/${lineId}`, v)).data.data,
    cancelCharge: (lineId: number, reason: string) => post<Bill>(`${base}/charges/${lineId}/cancel`, { reason }),
    advance: (v: object) => post<Bill>(`${base}/advances`, v),
    finalize: (v: object) => post<Bill>(`${base}/finalize`, v),
    roomCharges: () => post<{ accrual: RoomRentResult; bill: Bill }>(`${base}/room-charges`),
  };
};
/** One row of the Patient bills list (ER patients, admitted patients, discharged with the final bill pending). */
export interface PatientBillRow { kind: 'ip' | 'er'; id: number; number: string; patientId: number; mrdNumber: string; patientName: string; place: string; stayStatus: string; since: string; leftAt: string | null; billStatus: string; lineCount: number; charges: number; advances: number; balance: number; invoiceNumber: string | null }
export const patientBillsApi = { list: (show: 'open' | 'all', search = '') => get<PatientBillRow[]>('/patient-bills', { show, ...(search.trim() ? { search: search.trim() } : {}) }) };

/** A fixed-price treatment package (Price List → Packages). */
export interface TreatmentPackage { id:number; code:string; name:string; price:number; gstRate:number|null; includedDays:number; coveredHeads:string[]; coveredLabels:string[]; inclusions:string|null; exclusions:string|null; isActive:boolean }
/** The package applied to a bill: covered charges show "in package" and are not added to the total. */
export interface TreatmentPackageOnBill { id:number; packageId:number; name:string; price:number; includedDays:number; coveredHeads:string[]; coveredLines:number; coveredAmount:number; appliedAt:string }
export const packagesApi = {
  list: async (all = false) => (await api.get<{ data: TreatmentPackage[] }>('/inpatient-billing/packages', { params: { all: all ? '1' : '0' } })).data.data,
  create: async (body: Omit<TreatmentPackage, 'id' | 'coveredLabels' | 'isActive'> & { isActive?: boolean }) => (await api.post<{ data: TreatmentPackage }>('/inpatient-billing/packages', body)).data.data,
  update: async (id: number, body: Partial<Omit<TreatmentPackage, 'id' | 'code' | 'coveredLabels'>>) => (await api.patch<{ data: TreatmentPackage }>(`/inpatient-billing/packages/${id}`, body)).data.data,
  apply: async (admissionId: number, packageId: number) => (await api.post<{ data: Bill }>(`/inpatient-billing/admissions/${admissionId}/package`, { packageId })).data.data,
  remove: async (admissionId: number, reason: string) => (await api.post<{ data: Bill }>(`/inpatient-billing/admissions/${admissionId}/package/remove`, { reason })).data.data,
};

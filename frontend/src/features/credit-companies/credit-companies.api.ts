import { api } from '../../lib/api';
export interface Company { id:number; code:string; name:string; companyType:string; contactPerson:string|null; phone:string|null; email:string|null; address:string|null; creditLimit:number|null; creditDays:number; isActive:boolean; outstanding?:number }
export interface Coverage { id:number; companyId:number; patientId:number; companyName:string; patientName:string; memberNumber:string; validFrom:string; validTo:string|null; coveragePercent:number; isActive:boolean }
export interface Bill { id:number; billNumber:string; companyId:number; companyName:string; invoiceNumber:string; patientName:string; amount:number; outstandingAmount:number; status:string; dueDate:string }
export interface Invoice { id:number; invoiceNumber:string; patientName:string; assignableAmount:number }
export interface Settlement { id:number; receiptNumber:string; companyId:number; companyName:string; receivedOn:string; method:string; referenceNumber:string|null; amount:number; status:string; realizedAt:string|null; allocations?:{creditBillId:number; billNumber:string; amount:number}[] }
export interface Adjustment { id:number; adjustmentNumber:string; billNumber:string; companyId:number; adjustmentType:string; amount:number; reason:string; status:string }
export interface Statement { company:Company; from:string; to:string; openingBalance:number; closingBalance:number; totalDebit:number; totalCredit:number; lines:{date:string; kind:string; sourceId:number; reference:string; description:string; debit:number; credit:number; balance:number}[] }
export interface Dues { rows:{id:number; name:string; outstanding:number; overdue:number}[]; totalOutstanding:number }
export interface Aging { rows:{companyId:number; name:string; '0_30':number; '31_60':number; '61_90':number; '90_plus':number; total:number}[] }
const base='/credit-companies';
const get=async<T>(path:string,params:Record<string,string|number|undefined>={})=>(await api.get<{data:T}>(base+path,{params:Object.fromEntries(Object.entries(params).filter(([,v])=>v!==''&&v!==undefined))})).data.data;
const post=async<T>(path:string,body:object={})=>(await api.post<{data:T}>(base+path,body)).data.data;
const patch=async<T>(path:string,body:object)=>(await api.patch<{data:T}>(base+path,body)).data.data;
export const creditCompaniesApi={
 companies:()=>get<Company[]>('/companies'),saveCompany:(id:number|null,body:object)=>id?patch<Company>(`/companies/${id}`,body):post<Company>('/companies',body),
 coverages:()=>get<Coverage[]>('/coverages'),createCoverage:(body:object)=>post('/coverages',body),updateCoverage:(id:number,body:object)=>patch(`/coverages/${id}`,body),
 invoices:(search:string)=>get<Invoice[]>('/invoices',{search}),bills:()=>get<Bill[]>('/bills'),createBill:(body:object)=>post('/bills',body),cancelBill:(id:number,reason:string)=>post(`/bills/${id}/cancel`,{reason}),
 settlements:()=>get<Settlement[]>('/settlements'),settlement:(id:number)=>get<Settlement>(`/settlements/${id}`),createSettlement:(body:object)=>post<Settlement>('/settlements',body),cancelSettlement:(id:number,reason:string)=>post(`/settlements/${id}/cancel`,{reason}),realize:(id:number)=>post(`/settlements/${id}/realize`),
 adjustments:()=>get<Adjustment[]>('/adjustments'),requestAdjustment:(body:object)=>post('/adjustments',body),decide:(id:number,decision:string,note?:string)=>post(`/adjustments/${id}/decision`,{decision,note}),
 dues:()=>get<Dues>('/reports/dues'),aging:()=>get<Aging>('/reports/aging'),statement:(companyId:number,from:string,to:string)=>get<Statement>('/reports/statement',{companyId,from,to}),history:(from:string,to:string)=>get<{rows:Settlement[];total:number}>('/reports/settlements',{from,to,includeCancelled:'true'}),
};

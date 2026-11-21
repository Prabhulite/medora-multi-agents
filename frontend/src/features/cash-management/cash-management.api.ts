import { api } from '../../lib/api';

export type Method = 'cash' | 'cheque' | 'card' | 'slip';
export interface Drawer { id:number; code:string; name:string; location:string|null; status:string; custodianUserId:number|null; custodianName:string|null; cashBalance:number; chequeBalance:number; cardBalance:number; slipBalance:number }
export interface UserOption { id:number; fullName:string; username:string }
export interface Transaction { id:number; txnNo:string; drawerId:number; drawerCode:string|null; txnType:'cash_in'|'cash_out'; method:Method; amount:number; category:string; reason:string; counterparty:string|null; status:string; createdAt:string; createdByName:string|null; cancelRequestedByUserId:number|null }
export interface Transfer { id:number; transferNo:string; fromDrawerCode:string|null; toDrawerCode:string|null; fromDrawerId:number; toDrawerId:number; method:Method; amount:number; status:string; createdAt:string }
export interface Adjustment { id:number; drawerCode:string|null; method:Method; amount:number; newBalance:number; reason:string; status:string; requestedByUserId:number|null }
export interface Voucher { id:number; voucherNo:string; payeeName:string; category:string; purpose:string; amount:number; returnedAmount:number; status:string; drawerCode:string|null; requestedByUserId:number|null; cancelRequestedByUserId:number|null; createdAt:string }
export interface OpenItems { adjustments:Adjustment[]; cashOutCancellations:Transaction[]; transfersInTransit:Transfer[]; pettyCash:Voucher[] }
export interface Ledger { opening:Record<Method,number>; closing:Record<Method,number>; entries:Array<{id:number;createdAt:string;method:Method;amount:number;referenceNo:string;narration:string;running:Record<Method,number>}> }
export interface CategoryRow { category:string; vouchers:number; pending:number; paid:number; returned:number; net:number }
const root='/cash-management';
const get=async<T,>(path:string,params?:object)=>(await api.get<{data:T}>(root+path,{params})).data.data;
const post=async<T,>(path:string,body:object={})=>(await api.post<{data:T}>(root+path,body)).data.data;
export const cashApi={
  users:()=>get<UserOption[]>('/users'),drawers:()=>get<Drawer[]>('/drawers'),createDrawer:(v:object)=>post<Drawer>('/drawers',v),
  handover:(id:number,v:object)=>post(`/drawers/${id}/handover`,v),
  transactions:()=>get<Transaction[]>('/transactions'),createTransaction:(v:object)=>post<Transaction>('/transactions',v),
  cancelTransaction:(id:number,reason:string)=>post(`/transactions/${id}/cancel`,{reason}),approveTransactionCancel:(id:number)=>post(`/transactions/${id}/cancel/approve`),rejectTransactionCancel:(id:number)=>post(`/transactions/${id}/cancel/reject`,{note:null}),
  adjustments:()=>get<Adjustment[]>('/adjustments'),createAdjustment:(v:object)=>post('/adjustments',v),approveAdjustment:(id:number)=>post(`/adjustments/${id}/approve`),rejectAdjustment:(id:number)=>post(`/adjustments/${id}/reject`,{note:null}),
  transfers:()=>get<Transfer[]>('/transfers'),createTransfer:(v:object)=>post<Transfer>('/transfers',v),receiveTransfer:(id:number)=>post(`/transfers/${id}/receive`),cancelTransfer:(id:number,reason:string)=>post(`/transfers/${id}/cancel`,{reason}),
  vouchers:()=>get<Voucher[]>('/petty-cash'),createVoucher:(v:object)=>post<Voucher>('/petty-cash',v),approveVoucher:(id:number)=>post(`/petty-cash/${id}/approve`,{note:null}),rejectVoucher:(id:number)=>post(`/petty-cash/${id}/reject`,{note:null}),payVoucher:(id:number,drawerId:number)=>post(`/petty-cash/${id}/pay`,{drawerId}),returnVoucher:(id:number,amount:number)=>post(`/petty-cash/${id}/return`,{amount,note:null}),cancelVoucher:(id:number,reason:string)=>post(`/petty-cash/${id}/cancel`,{reason}),decideVoucherCancel:(id:number,approve:boolean)=>post(`/petty-cash/${id}/cancel/${approve?'approve':'reject'}`,approve?{}:{note:null}),
  openItems:()=>get<OpenItems>('/reports/open-items'),ledger:(drawerId:number,from:string,to:string)=>get<Ledger>('/reports/drawer-ledger',{drawerId,from,to}),categories:(from:string,to:string)=>get<CategoryRow[]>('/reports/petty-cash-by-category',{from,to}),
};

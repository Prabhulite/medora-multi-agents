import { api } from '../../lib/api';
export interface Option {id:number;code:string;name:string;isActive?:boolean}
export interface Item extends Option {categoryId:number;categoryName:string;unit:string;make:string|null;reorderLevel:number;totalStock:number}
export interface Location extends Option {storeType:string;departmentId:number|null}
export interface Batch {id:number;storeId:number;storeName:string;itemId:number;itemName:string;batchNo:string|null;quantity:number;unitCost:number;expiryDate:string|null}
export interface Document {id:number;status:string;grnNumber?:string;issueNumber?:string;requestNumber?:string;storeName?:string;fromStoreName?:string;toStoreName?:string;departmentName?:string;issueType?:string;totalAmount?:number;totalValue?:number;lines?:DocumentLine[]}
export interface DocumentLine {id:number;itemName:string;itemId:number;quantity:number;returnedQty:number;requestedQty:number;issuedQty:number;pendingQty:number;unitCost:number;lineTotal:number}
export interface Lookups {departments:Option[];suppliers:Option[];stores:Location[];categories:Option[];items:Item[]}
export type Row=Record<string,string|number|boolean|null>;
export const storesApi={
 async get<T>(path:string,params:Record<string,string|number|undefined>={}){return(await api.get<{data:T}>('/stores'+path,{params:Object.fromEntries(Object.entries(params).filter(([,v])=>v!==''&&v!==undefined))})).data.data;},
 async post<T=Document>(path:string,body:object){return(await api.post<{data:T}>('/stores'+path,body)).data.data;},
 async patch(path:string,body:object){return(await api.patch('/stores'+path,body)).data;},
};

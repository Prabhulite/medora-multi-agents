import {api} from '../../lib/api';
export type Row=Record<string,unknown>;
export const opticianApi={async get<T=Row[]>(path:string,params:object={}){return(await api.get<{data:T}>('/optician'+path,{params})).data.data;},async write<T=Row>(path:string,body:object={},method:'post'|'patch'='post'){return(await api[method]<{data:T}>('/optician'+path,body)).data.data;}};

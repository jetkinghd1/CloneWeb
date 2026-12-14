import {z} from "zod";
import type {BunSQLiteDatabase} from "drizzle-orm/bun-sqlite";
export {z};
type Contract = {request:z.ZodType;response:z.ZodType};
export interface Ctx {
  db<T extends Record<string,unknown>>(): BunSQLiteDatabase<T>;
  blobs:{
    put(key:string,bytes:Uint8Array,options:{contentType?:string}):Promise<void>;
    getUrl(key:string):Promise<string>;
  };
  invalidateQueries():void;
  executePrivileged<C extends Contract>(contract:C,args:z.input<C["request"]>):Promise<z.output<C["response"]>>;
  inference:{complete<T extends z.ZodType>(prompt:string,options:{schema:T;system:string;timeout_secs:number}):Promise<z.output<T>>};
}
type Action<Q extends z.ZodType,R extends z.ZodType> = {
 request:Q; response:R; description?:string; privileged?:Contract[];
 handler(ctx:Ctx,args:z.output<Q>):Promise<z.input<R>>;
};
export type ActionsModule=Record<string,Contract>;
export function defineAction<Q extends z.ZodType,R extends z.ZodType>(a:Action<Q,R>){return a}
export function definePrivilegedContracts<T extends Record<string,Contract>>(defs:T){return defs}
export function definePrivilegedHandlers<T extends Record<string,Contract>>(defs:T,handlers:{
 [K in keyof T]:(args:z.output<T[K]["request"]>)=>Promise<z.input<T[K]["response"]>>
}){
 const entries=Object.keys(defs).map(name=>({contract:{...defs[name],name},handler:handlers[name]}));
 return Object.assign(handlers,{entries});
}

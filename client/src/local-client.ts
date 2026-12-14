import {QueryClient} from "@tanstack/react-query";
import type {z} from "zod";
export const spaceQueryClient=new QueryClient();
export function bytesToBase64(bytes:Uint8Array){
 let binary="";
 for(let i=0;i<bytes.length;i+=16384) binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
 return btoa(binary);
}
export type ApiRequest<T,K extends keyof T>=T[K] extends (arg:infer R)=>unknown ? R : never;
export type ApiResponse<T,K extends keyof T>=T[K] extends (...args:never[])=>Promise<infer R> ? R : never;
type Client<T extends Record<string,{request:z.ZodType;response:z.ZodType}>>={
 [K in keyof T]:(args:z.input<T[K]["request"]>)=>Promise<z.output<T[K]["response"]>>
};
export function createActionClient<T extends Record<string,{request:z.ZodType;response:z.ZodType}>>(){
 return new Proxy({} as Client<T>,{get:(_,action)=>async(args:unknown)=>{
   const r=await fetch("/actions",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action,args:args??{}})});
   const result=await r.json();
   if(!r.ok||result.error)throw new Error(result.error||r.statusText);
   if(result.invalidate)void spaceQueryClient.invalidateQueries();
   return result.data;
 }});
}

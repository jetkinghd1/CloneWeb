import {ensureLocalSchema} from "./local-schema";
﻿import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { createHash } from "node:crypto";
import { Actions } from "./actions";
import { privileged, privilegedHandlers } from "./privileged";
import type { Ctx } from "./contracts";
import { BUILD_ID } from "../../client/src/build-info";

const app = new Database("app.db", {create:false,readwrite:true});
ensureLocalSchema(app);
const index = new Database("blobs/index.sqlite", {create:false,readwrite:true});
const hash=(data:string|Uint8Array)=>createHash("sha256").update(data).digest("hex");
const objectPath=(id:string)=>"blobs/objects/"+id.slice(0,2)+"/"+id;
const blobs:Ctx["blobs"]={
 async put(key,bytes,{contentType}){
   const id=hash(key),now=Date.now();
   await Bun.write(objectPath(id),bytes,{createPath:true});
   index.run(`INSERT INTO blobs (key,content_type,size_bytes,etag,visibility,created_at_ms,updated_at_ms,object_id)
    VALUES (?,?,?,?,'private',?,?,?) ON CONFLICT(key) DO UPDATE SET
    content_type=excluded.content_type,size_bytes=excluded.size_bytes,etag=excluded.etag,
    updated_at_ms=excluded.updated_at_ms,object_id=excluded.object_id`,
    [key,contentType||"application/octet-stream",bytes.byteLength,hash(bytes),now,now,id]);
 },
 async getUrl(key){return "./blobs/"+Buffer.from(key).toString("base64url")}
};
const origin="http://127.0.0.1:5173";
const assets=new Set([...new Bun.Glob("*.{js,css}").scanSync("client/dist")]);
Bun.serve({hostname:"127.0.0.1",port:5173,idleTimeout:0,async fetch(req,server){
 const url=new URL(req.url),path=url.pathname;
 if(req.headers.get("host")!==url.host||url.origin!==origin)return new Response(null,{status:403});
 if(req.method==="POST"&&path==="/actions"&&req.headers.get("origin")===origin){
   server.timeout(req,0);
   try{
     const {action,args}=await req.json();
     if(typeof action!=="string"||!Object.hasOwn(Actions,action))throw Error("Unknown action");
     const def=Actions[action as keyof typeof Actions];
     let invalidate=false;
     const ctx:Ctx={
       db:()=>drizzle(app),blobs,invalidateQueries(){invalidate=true},
       inference:{async complete(){throw Error("AI chưa cấu hình trên máy này")}},
       async executePrivileged(contract,input){
         const key=(Object.keys(privileged) as (keyof typeof privileged)[]).find(k=>Object.is(privileged[k],contract));
         if(!key||!("privileged" in def)||!def.privileged?.includes(contract))throw Error("Unsupported handler");
         const value=await privilegedHandlers[key](contract.request.parse(input) as never);
         return contract.response.parse(value) as never;
       }
     };
     const data=await def.handler(ctx,def.request.parse(args) as never);
     return Response.json({data:def.response.parse(data),invalidate});
   }catch(e){return Response.json({error:e instanceof Error?e.message:String(e)},{status:400})}
 }
 if(req.method==="GET"){
   const headers={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY"};
   if(path==="/health")return Response.json({app:"clone-studio-local",buildId:BUILD_ID});
   if(path==="/"||assets.has(path.slice(1)))return new Response(Bun.file("client/dist/"+(path==="/"?"index.html":path.slice(1))),{headers});
   if(/^\/blobs\/[\w-]+$/.test(path)){
     const key=Buffer.from(path.slice(7),"base64url").toString();
     const row=index.query<{content_type:string},[string]>("SELECT content_type FROM blobs WHERE key=?").get(key);
     if(row)return new Response(Bun.file(objectPath(hash(key))),{headers:{...headers,"Content-Type":row.content_type,"Content-Security-Policy":"default-src 'none'; sandbox","Cross-Origin-Resource-Policy":"same-site"}});
   }
   }
   return new Response(null,{status:404});
   }});

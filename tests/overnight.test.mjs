import {expect,test} from "bun:test";
import {startPreviewBridge,pushPreviewToBridge} from "../scripts/overnight-test.mjs";
test("preview upload replaces all files atomically",async()=>{
 const server=startPreviewBridge(0);
 try {
 const base=server.url.origin;
 const file=(path,text)=>({path,data:new TextEncoder().encode(text)});
 for(const text of ["first","second"]){
 const files=[file("index.html",text)];
 if(text==="first")files.push(file("old.png","old"));
 expect((await pushPreviewToBridge(files,base)).ok).toBe(true);
 expect(await (await fetch(base)).text()).toBe(text);
 }
 expect((await fetch(base+"/old.png")).status).toBe(404);
 expect((await pushPreviewToBridge([],base)).ok).toBe(false);
 expect(await (await fetch(base)).text()).toBe("second");
 }finally{server.stop(true)}
});

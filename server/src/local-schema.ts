import {Database} from "bun:sqlite";
import {readFileSync} from "node:fs";

// Apply only additive statements to an existing handover database.
export function ensureLocalSchema(db:Database){
 const files=[...new Bun.Glob("drizzle/00*.sql").scanSync(".")].sort();
 const sql=files.filter(f=>!f.includes("0001_")).flatMap(f=>readFileSync(f,"utf8").split("--> statement-breakpoint"));
 db.transaction(()=>{
   for(const statement of sql){
     const text=statement.replace(/^--.*$/gm,"").trim();
     if(!text||text==="DROP TABLE entries;")continue;
     if(/^CREATE (TABLE|(?:UNIQUE )?INDEX) /i.test(text)){
       db.exec(text.replace(/^CREATE (TABLE|(?:UNIQUE )?INDEX) /i,"CREATE $1 IF NOT EXISTS "));
       continue;
     }
     if(/^ALTER TABLE/i.test(text)){
       for(const addition of text.split(";").filter(t=>t.trim())){
         const match=addition.match(/^\s*ALTER TABLE `(\w+)` ADD (?:COLUMN )?`(\w+)`/i);
         if(!match)throw Error("Unsupported schema change: "+addition);
         if(!db.query("SELECT 1 FROM pragma_table_info(?) WHERE name=?").get(match[1]!,match[2]!))db.exec(addition);
       }
       continue;
     }
     throw Error("Unknown migration "+text);
   }
 })();
}

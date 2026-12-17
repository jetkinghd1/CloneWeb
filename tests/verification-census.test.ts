import {test, expect} from "bun:test";
import {buildVerificationCensus,runCensusCheck,proseFloor} from "../client/src/verification-census";
test("no vacuous pass or partial population",()=>{
 expect(runCensusCheck([],()=>1).state).toBe("NOT_APPLICABLE");
 for(const area of [0,10]){
 const r=runCensusCheck(["a","b"],id=>id==="a"?10:area);
 expect(r.state).toBe(area?"PASS":"TARGET_UNPAINTED_OR_UNPAIRED");
 }
 expect(proseFloor(5,2)).toBe("DEGENERATE_SAMPLE_POPULATION");
 expect(proseFloor(5,3)).toBe("PASS");
});
test("countdown subtree needs measured motion before a second claim",()=>{
 for(const dx of [0,12]){
 const c=buildVerificationCensus({countdown:{present:true},marqueeStrips:["clock"],trackEvidence:[{countdown:true,x0:0,x1:dx}]} as any,[{id:"capability_video"}]);
 expect(c.marquees.length).toBe(dx?1:0);
 expect(c.videos.length).toBe(1);
 }
});

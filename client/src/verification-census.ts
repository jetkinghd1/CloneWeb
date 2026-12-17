import type {SourceBehaviorManifest} from "./verification";

type Source = SourceBehaviorManifest & {
  trackEvidence?: { countdown: boolean; x0: number; x1: number }[];
};
export function buildVerificationCensus(source: Source, ledger: readonly {id:string}[] = []) {
  const has = (id:string) => Number(ledger.some(u => u.id === "capability_"+id));
  const ids = (kind:string,n:number) => Array.from({length:n},(_,i)=>kind+":"+i);
  const boxes = (source.roleBoxes ?? []).filter(b=>!b.appSlot);
  const sections = [...new Set(boxes.map(b=>b.sourceSectionId || b.sectionId || b.key))];
  const texts = Object.values(source.sectionTextPools ?? {}).filter(s=>s.trim());
  const strips = source.marqueeStrips?.length || Number(!!source.marqueePresent);
  const tracks = ids("marquee",Math.max(strips,has("marquee"))).filter((_,i)=>{
    const e=source.trackEvidence?.[i];
    return !e?.countdown || Math.abs(e.x1-e.x0)>0;
  });
  return {
    sections,
    rails: boxes.filter(b=>b.items?.axis==="x" && b.items.count>1).map(b=>b.sourceSectionId||b.sectionId||b.key),
    videos: ids("video", Math.max(source.videosScoped?.total ?? source.videos?.length ?? 0,has("video"))),
    galleries: ids("gallery", Number(!!source.gallery?.present)),
    disclosures: ids("disclosure",source.accordions?.itemCount ?? 0),
    marquees: tracks,
    countdowns: ids("countdown",Math.max(Number(!!source.countdown?.present),has("countdown"))),
    stickyBars: ids("sticky",has("sticky_atc")),
    pageTextStats: {words:texts.join(" ").match(/\S+/g)?.length ?? 0, proseBlocks:texts.length},
  };
}
export type VerificationCensus=ReturnType<typeof buildVerificationCensus>;
export function runCensusCheck(targets:string[],area:(id:string,index:number)=>number) {
  const missing=targets.filter((id,i)=>!(area(id,i)>0));
  return {state:!targets.length?"NOT_APPLICABLE":missing.length?"TARGET_UNPAINTED_OR_UNPAIRED":"PASS",
    missing, expected:targets.length, passed:targets.length-missing.length};
}
export function proseFloor(source:number, measured:number) {
  return source===0?"NOT_APPLICABLE":measured>=Math.ceil(source/2)?"PASS":"DEGENERATE_SAMPLE_POPULATION";
}

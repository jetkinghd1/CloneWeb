import type {SourceBehaviorManifest} from "./verification";

export type Source = SourceBehaviorManifest & {
  trackEvidence?: { countdown: boolean; x0: number; x1: number }[];
};
export function buildVerificationCensus(source: Source, ledger: readonly {id:string}[] = []) {
  const has = (id:string) => Number(ledger.some(u => u.id === "capability_"+id));
  const ids = (kind:string,n:number) => Array.from({length:n},(_,i)=>kind+":"+i);
  const boxes = (source.roleBoxes ?? []).filter(b=>!b.appSlot);
  const sections = [...new Set(boxes.map(b=>b.sourceSectionId || b.sectionId || b.key))];
  const texts = Object.values(source.sectionTextPools ?? {}).filter(s=>s.trim());
  const strips = source.marqueeStrips?.length || Number(!!source.marqueePresent);
  
  // Cross-domain exclusion: countdown vs marquee
  // trackEvidence contains {countdown: boolean, x0: number, x1: number}
  // For marquee: movement means x1-x0 > threshold (e.g., >10px)
  // For countdown: no movement means x1-x0 <= threshold
  const MOVEMENT_THRESHOLD = 10;
  const evidence = source.trackEvidence ?? [];
  
  // Count actual marquees (movement > threshold) and countdowns (no movement)
  const actualMarquees = evidence.filter(e => Math.abs(e.x1 - e.x0) > MOVEMENT_THRESHOLD).length;
  const actualCountdowns = evidence.filter(e => e.countdown && Math.abs(e.x1 - e.x0) <= MOVEMENT_THRESHOLD).length;
  
  // Fallback to legacy detection if no trackEvidence
  const legacyMarquees = Math.max(strips, has("marquee"));
  const legacyCountdowns = Math.max(Number(!!source.countdown?.present), has("countdown"));
  
  const tracks = ids("marquee", evidence.length > 0 ? actualMarquees : legacyMarquees);
  const countdowns = ids("countdown", actualCountdowns > 0 ? actualCountdowns : legacyCountdowns);
  
  return {
    sections,
    rails: boxes.filter(b=>b.items?.axis==="x" && b.items.count>1).map(b=>b.sourceSectionId||b.sectionId||b.key),
    videos: ids("video", Math.max(source.videosScoped?.total ?? source.videos?.length ?? 0,has("video"))),
    galleries: ids("gallery", Number(!!source.gallery?.present)),
    disclosures: ids("disclosure",source.accordions?.itemCount ?? 0),
    marquees: tracks,
    countdowns,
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

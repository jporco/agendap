/** A drop on a named free interval uses its precise bounds; dates keep duration. */
export function moveProposal(start:Date,durationMs:number,freeEnd?:string){
 const limit=freeEnd?Date.parse(freeEnd)-start.getTime():durationMs;
 const duration=Number.isFinite(limit)&&limit>=60000?Math.min(durationMs,Math.floor(limit/60000)*60000):durationMs;
 return {end:new Date(start.getTime()+duration),adjusted:duration<durationMs};
}

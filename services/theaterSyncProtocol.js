// Pure, clock-aware helpers for the silent stage remote. Never schedule audio.
export const clockNow = () => typeof performance!=='undefined' && Number.isFinite(performance.timeOrigin) ? performance.timeOrigin+performance.now() : Date.now();
const clamp=(v,lo,hi)=>Math.min(hi,Math.max(lo,v));
export class ClockSync {
  samples=[];
  add(t0,t1,t2,t3) {
    if(![t0,t1,t2,t3].every(Number.isFinite)||t3<t0||t2<t1)return;
    const rtt=(t3-t0)-(t2-t1);
    if(rtt<0||rtt>5000)return;
    this.samples.push({rtt,offset:((t1-t0)+(t2-t3))/2});
    if(this.samples.length>20)this.samples.shift();
  }
  get estimate() {
    if(!this.samples.length)return null;
    // Prefer the lowest-delay samples; asymmetric congestion otherwise distorts clock offset.
    const sorted=[...this.samples].sort((a,b)=>a.rtt-b.rtt);
    const best=sorted.filter(x=>x.rtt<=sorted[0].rtt+Math.max(3,sorted[0].rtt*.25)).slice(0,5);
    const offsets=best.map(x=>x.offset).sort((a,b)=>a-b);
    return {offset:offsets[Math.floor(offsets.length/2)],rtt:best[0].rtt};
  }
}
export function projectTimeline(state, receivedAt, now, estimatedOffset=null, cloudServerAt=null) {
  if(!state)return {elapsed:0,transitionMs:0,transitioning:false};
  // Use measured clock offset when available; without a direct handshake only
  // count bounded cloud transit and local elapsed time rather than trust skewed clocks.
  const transit=Number.isFinite(estimatedOffset)?clamp(receivedAt+estimatedOffset-state.hostTime,0,3000):Number.isFinite(cloudServerAt)?clamp(receivedAt-cloudServerAt,0,650):0;
  const age=Math.max(0,now-receivedAt)+transit;
  return {elapsed:clamp(state.elapsed+(state.advancing?age/1000:0),0,state.duration),transitionMs:Math.max(0,state.transitionMs-(state.advancing?age:0)),transitioning:state.transitioning&&state.transitionMs>(state.advancing?age:0)};
}
export function validateNext(command,state) {
  if(!command||command.sessionId!==state.sessionId||typeof command.id!=='string'||command.id.length>120)return 'invalid';
  if(!Number.isFinite(command.hostIssuedAt)||state.hostTime-command.hostIssuedAt>1800||command.hostIssuedAt-state.hostTime>1200)return 'expired';
  if(command.expectedCue!==state.cueIndex||command.expectedRevision!==state.revision)return 'stale';
  if(!state.armed||state.status==='loading'||state.cueIndex>=state.total-1)return 'unavailable';
  return 'accepted';
}
export class CommandLedger {
  constructor(limit=128){this.limit=limit;this.results=new Map();}
  get(id){return this.results.get(id);}
  set(id,result){this.results.set(id,result);while(this.results.size>this.limit)this.results.delete(this.results.keys().next().value);}
}

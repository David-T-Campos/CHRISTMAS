// A separate Firestore document; no existing event, countdown or voice state changes.
import { doc, onSnapshot, runTransaction, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from './firebase';
import { TheaterPlayer } from './theaterPlayer';

const channel = doc(db, 'state', 'theater_playback');
const ONLINE_MS = 90000;
export type RemoteState = {
  sessionId: string; cueIndex: number; total: number; status: string;
  nextRequest: number; nextAck: number; requestFromIndex?: number;
  lastSeen?: {toMillis():number}; result?: string;
};
export const isOnline = (state: RemoteState | null, now = Date.now()) => !!state?.sessionId && typeof state.lastSeen?.toMillis === 'function' && now - state.lastSeen.toMillis() < ONLINE_MS;
export const subscribeRemote = (observe:(state:RemoteState|null)=>void, fail:()=>void) => onSnapshot(channel, {includeMetadataChanges:true}, snapshot => {
  if (snapshot.metadata.fromCache) {observe(null);return;}
  observe(snapshot.exists() ? snapshot.data() as RemoteState : null);
},fail);
export async function requestNext(expected: RemoteState) {
  return runTransaction(db, async tx => {
    const snap = await tx.get(channel);
    if (!snap.exists()) return false;
    const state = snap.data() as RemoteState;
    if (!isOnline(state) || state.sessionId !== expected.sessionId || state.cueIndex !== expected.cueIndex || state.status === 'loading' || state.cueIndex >= state.total-1 || state.nextRequest !== state.nextAck) return false;
    tx.update(channel,{nextRequest:state.nextRequest+1,requestFromIndex:state.cueIndex,result:'pending'});
    return true;
  });
}

export class TheaterRemoteHost {
  id = globalThis.crypto?.randomUUID?.() || `theater-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  engine: TheaterPlayer;
  total: number;
  onConnection: (connected:boolean)=>void;
  owned=false;
  claiming=false;
  closed=false;
  busy=false;
  syncing=false;
  seen:RemoteState|null=null;
  lastKey='';
  lastWrite=0;
  unsubscribe:()=>void;
  timer: ReturnType<typeof setInterval>;
  constructor(engine:TheaterPlayer, total:number, onConnection:(connected:boolean)=>void) {
    this.engine=engine;this.total=total;this.onConnection=onConnection;
    this.unsubscribe=subscribeRemote(state=>{
      this.seen=state;
      if (!state) {this.onConnection(false);return;}
      if (state.sessionId !== this.id) {
        if(this.owned && !this.claiming){this.owned=false;this.onConnection(false);}
        return;
      }
      if(this.owned) void this.receive(state);
    },()=>{this.onConnection(false);});
    this.timer=setInterval(()=>{if(this.owned){if(this.seen)void this.receive(this.seen);void this.sync();}},500);
  }
  async claim() {
    if(this.closed || this.owned || this.claiming) return;
    this.claiming=true;
    const s=this.engine.snapshot();
    try {
      await setDoc(channel,{sessionId:this.id,cueIndex:s.index,total:this.total,status:s.status,nextRequest:0,nextAck:0,lastSeen:serverTimestamp(),result:'ready'});
      if(this.closed)return;
      this.owned=true;this.lastKey=`${s.index}:${s.status}`;this.lastWrite=Date.now();this.onConnection(true);
      if(this.seen?.sessionId===this.id)void this.receive(this.seen);
    } catch { if(!this.closed)this.onConnection(false); }
    finally {this.claiming=false;}
  }
  async sync() {
    if(!this.owned || this.closed || this.syncing || this.busy)return;
    const s=this.engine.snapshot(), key=`${s.index}:${s.status}`;
    if(key===this.lastKey && Date.now()-this.lastWrite<12000)return;
    this.syncing=true;
    try {
      const ok=await runTransaction(db,async tx=>{
        const snap=await tx.get(channel);
        if(!snap.exists()||snap.data().sessionId!==this.id||this.closed)return false;
        tx.update(channel,{cueIndex:s.index,status:s.status,lastSeen:serverTimestamp()});return true;
      });
      if(this.closed)return;
      if(ok){this.lastKey=key;this.lastWrite=Date.now();this.onConnection(true);}else{this.owned=false;this.onConnection(false);}
    }catch{if(!this.closed)this.onConnection(false);}
    finally{this.syncing=false;}
  }
  async receive(state: RemoteState) {
    if(this.closed || !this.owned || this.busy || this.syncing || state.sessionId!==this.id || state.nextRequest<=state.nextAck)return;
    this.busy=true;
    const seq=state.nextRequest;
    let result='already-changed';
    try {
      if (state.requestFromIndex===this.engine.snapshot().index) {
        result=await this.engine.next()?'advanced':'failed';
      }
      if(this.closed)return;
      const s=this.engine.snapshot();
      await runTransaction(db,async tx=>{
        const snap=await tx.get(channel);
        if(!snap.exists() || snap.data().sessionId!==this.id || snap.data().nextRequest!==seq || this.closed)return;
        tx.update(channel,{nextAck:seq,cueIndex:s.index,status:s.status,lastSeen:serverTimestamp(),result});
      });
      this.lastKey=`${s.index}:${s.status}`;this.lastWrite=Date.now();this.onConnection(true);
    }catch{if(!this.closed)this.onConnection(false);}
    finally{this.busy=false;}
  }
  close() {
    this.closed=true;this.unsubscribe();clearInterval(this.timer);
    if(this.owned) {
      // Best-effort expiration, conditional on still owning this session.
      void runTransaction(db,async tx=>{
        const snap=await tx.get(channel);
        if(snap.exists()&&snap.data().sessionId===this.id)tx.update(channel,{sessionId:'',status:'offline'});
      }).catch(()=>{});
    }
  }
}

// Silent, clock-aligned theater remote. Direct WebRTC commands/state are preferred;
// independent Firestore session documents provide an always-on live backup.
// Local playback never awaits a network round trip.
import { doc, onSnapshot, runTransaction, serverTimestamp, setDoc } from 'firebase/firestore';
import { Peer, type DataConnection } from 'peerjs';
import {db} from './firebase';
import {TheaterPlayer} from './theaterPlayer';
import {clockNow,ClockSync,projectTimeline,validateNext,CommandLedger} from './theaterSyncProtocol';
const discovery=doc(db,'state','theater_sync_v2');
const liveDoc=(id:string)=>doc(db,'state',`theater_live_${id}`);
const commandDoc=(id:string)=>doc(db,'state',`theater_command_${id}`);
const newId=()=>crypto.randomUUID().replace(/-/g,'');
const peerOptions={debug:0,config:{iceServers:[]}}; // same-home-network direct connection, as elsewhere in NPCC
const onlineFor=(state:LiveState|null)=>state?.status==='playing'||state?.status==='loading'?1800:3800;
export type LiveState={sessionId:string;seq:number;revision:number;cueIndex:number;total:number;status:string;elapsed:number;duration:number;transitioning:boolean;transitionMs:number;fromIndex:number;advancing:boolean;armed:boolean;hostTime:number;lastCommandId:string;lastCommandResult:string;serverAt?:{toMillis():number}};
type NextCommand={id:string;sessionId:string;expectedCue:number;expectedRevision:number;createdAt:number;hostIssuedAt:number};
type Discovery={sessionId:string;peerId:string;lastSeen?:{toMillis():number}};
export type RemoteView={state:LiveState|null;online:boolean;direct:boolean;rtt:number|null;elapsed:number;transitionMs:number;transitioning:boolean;pending:boolean;retry:boolean;result:string;hasHost:boolean};
const emptyView:RemoteView={state:null,online:false,direct:false,rtt:null,elapsed:0,transitionMs:0,transitioning:false,pending:false,retry:false,result:'',hasHost:false};
const validSession=(id:unknown):id is string=>typeof id==='string'&&/^[a-zA-Z0-9]{16,64}$/.test(id);
const validState=(s:any):s is LiveState=>!!s&&validSession(s.sessionId)&&Number.isFinite(s.seq)&&Number.isFinite(s.revision)&&Number.isInteger(s.cueIndex)&&s.cueIndex>=0&&s.cueIndex<s.total&&Number.isFinite(s.elapsed)&&Number.isFinite(s.duration)&&s.duration>0&&Number.isFinite(s.hostTime)&&Number.isFinite(s.transitionMs);

export class TheaterRemoteHost {
  id=newId();peerId=`npcc-theater-${this.id}`;
  engine:TheaterPlayer;total:number;onConnection:(c:boolean)=>void;
  owned=false;claiming=false;forceClaim=false;closed=false;processing=false;enabled=true;wantClaim=false;lastClaim=0;
  seq=0;lastKey='';lastCloud=0;lastHeartbeat=0;heartbeatBusy=false;
  lastCommandId='';lastCommandResult='';ledger=new CommandLedger();
  peer:Peer|null=null;connections=new Set<DataConnection>();
  cloudWriting=false;cloudLatest:LiveState|null=null;
  unsubDiscovery:()=>void;unsubCommand:()=>void;timer:ReturnType<typeof setInterval>;
  constructor(engine:TheaterPlayer,total:number,onConnection:(connected:boolean)=>void){
    this.engine=engine;this.total=total;this.onConnection=onConnection;
    this.unsubDiscovery=onSnapshot(discovery,{includeMetadataChanges:true},snap=>{
      if(snap.metadata.fromCache)return;
      if(this.owned&&!this.claiming&&snap.data()?.sessionId!==this.id){this.owned=false;this.onConnection(false);this.closeConnections();}
    },()=>{});
    this.unsubCommand=onSnapshot(commandDoc(this.id),{includeMetadataChanges:true},snap=>{
      if(snap.metadata.fromCache||!snap.exists())return;
      void this.receive(snap.data() as NextCommand);
    },()=>{});
    this.openPeer();
    this.timer=setInterval(()=>{if(this.owned){this.publish(false);void this.heartbeat();}else if(this.wantClaim&&!this.claiming&&clockNow()-this.lastClaim>3000)void this.claim(false);},100);
  }
  private openPeer(){
    try{
      const p=new Peer(this.peerId,peerOptions);this.peer=p;
      p.on('connection',conn=>{
        this.connections.add(conn);
        conn.on('open',()=>{if(this.owned)this.send(conn,{type:'state',state:this.capture()});});
        conn.on('data',(msg:any)=>{
          if(this.closed||!this.owned||!msg||typeof msg!=='object')return;
          if(msg.type==='ping'&&Number.isFinite(msg.t0)){const t1=clockNow();this.send(conn,{type:'pong',t0:msg.t0,t1,t2:clockNow()});}
          if(msg.type==='next')void this.receive(msg.command,conn);
        });
        conn.on('close',()=>this.connections.delete(conn));conn.on('error',()=>this.connections.delete(conn));
      });
      p.on('error',()=>{});
      p.on('disconnected',()=>{if(!this.closed&&!p.destroyed){try{p.reconnect();}catch{}}});
    }catch{this.peer=null;}
  }
  private send(conn:DataConnection,msg:any){try{if(conn.open)conn.send(msg);}catch{}}
  private broadcast(msg:any){for(const conn of this.connections)this.send(conn,msg);}
  private closeConnections(){for(const conn of this.connections)try{conn.close();}catch{}this.connections.clear();}
  private capture():LiveState{
    const s=this.engine.snapshot();return {sessionId:this.id,seq:++this.seq,revision:s.revision,cueIndex:s.index,total:this.total,status:s.status,elapsed:s.elapsed,duration:s.duration,transitioning:s.transitioning,transitionMs:s.transitionMs,fromIndex:s.fromIndex,advancing:s.advancing,armed:s.armed&&this.enabled,hostTime:clockNow(),lastCommandId:this.lastCommandId,lastCommandResult:this.lastCommandResult};
  }
  async claim(force=true){
    if(this.closed||this.owned)return;
    this.wantClaim=true;this.lastClaim=clockNow();
    if(this.claiming){this.forceClaim=this.forceClaim||force;return;}
    this.claiming=true;
    try{
      const ok=await runTransaction(db,async tx=>{
        const snap=await tx.get(discovery),d=snap.data() as Discovery|undefined;
        if(this.closed)return false;
        const fresh=typeof d?.lastSeen?.toMillis==='function'&&Date.now()-d.lastSeen.toMillis()<13000;
        if(!force&&d?.sessionId&&d.sessionId!==this.id&&fresh)return false;
        tx.set(discovery,{sessionId:this.id,peerId:this.peerId,protocol:2,lastSeen:serverTimestamp()});return true;
      });
      if(this.closed)return;
      if(ok){this.owned=true;this.lastHeartbeat=clockNow();this.onConnection(true);this.publish(true);}else this.onConnection(false);
    }catch{if(!this.closed)this.onConnection(false);}
    finally{this.claiming=false;if(this.forceClaim&&!this.owned&&!this.closed){this.forceClaim=false;void this.claim(true);}else this.forceClaim=false;}
  }
  setEnabled(enabled:boolean){this.enabled=enabled;this.sync();}
  sync(){if(this.owned)this.publish(true);}
  private publish(force:boolean){
    if(!this.owned||this.closed)return;
    const state=this.capture();this.broadcast({type:'state',state});
    const key=`${state.cueIndex}:${state.revision}:${state.status}:${state.transitioning}:${state.armed}:${state.advancing}:${state.lastCommandId}:${state.lastCommandResult}`;
    const period=state.status==='playing'||state.status==='loading'?750:2400;
    if(force||key!==this.lastKey||clockNow()-this.lastCloud>=period){
      this.lastKey=key;this.lastCloud=clockNow();this.cloudLatest=state;this.flushCloud();
    }
  }
  private flushCloud(){
    if(this.cloudWriting||!this.owned||this.closed||!this.cloudLatest)return;
    const state=this.cloudLatest;this.cloudLatest=null;this.cloudWriting=true;
    void setDoc(liveDoc(this.id),{...state,serverAt:serverTimestamp()}).catch(()=>{}).finally(()=>{this.cloudWriting=false;if(this.cloudLatest)this.flushCloud();});
  }
  private async heartbeat(){
    if(this.heartbeatBusy||clockNow()-this.lastHeartbeat<5000||!this.owned||this.closed)return;
    this.heartbeatBusy=true;this.lastHeartbeat=clockNow();
    try{
      const ok=await runTransaction(db,async tx=>{const s=await tx.get(discovery);if(this.closed||s.data()?.sessionId!==this.id)return false;tx.update(discovery,{lastSeen:serverTimestamp()});return true;});
      if(!ok&&!this.closed){this.owned=false;this.onConnection(false);this.closeConnections();}
    }catch{/* Direct connection and local music continue if the cloud is temporarily unavailable. */}
    finally{this.heartbeatBusy=false;}
  }
  private finishCommand(command:NextCommand,result:string,conn?:DataConnection){
    this.ledger.set(command.id,result);this.lastCommandId=command.id;this.lastCommandResult=result;
    this.broadcast({type:'ack',id:command.id,result});this.publish(true);
  }
  private async receive(command:NextCommand,conn?:DataConnection){
    if(!this.owned||this.closed||!command||command.sessionId!==this.id||typeof command.id!=='string'||command.id.length>120)return;
    const known=this.ledger.get(command.id);
    if(known!==undefined){if(known!=='pending'&&conn)this.send(conn,{type:'ack',id:command.id,result:known});return;}
    const snapshot=this.capture(),verdict=validateNext(command,snapshot);
    if(verdict!=='accepted'||this.processing){this.finishCommand(command,verdict==='accepted'?'busy':verdict,conn);return;}
    this.processing=true;this.ledger.set(command.id,'pending');
    // Critical path: start the local crossfade immediately. No cloud reads/writes first.
    const started=this.engine.next();this.publish(true);
    let result='failed';try{if(await started)result='advanced';}catch{}
    this.processing=false;if(!this.closed)this.finishCommand(command,result,conn);
  }
  close(){
    this.closed=true;clearInterval(this.timer);this.unsubDiscovery();this.unsubCommand();this.closeConnections();try{this.peer?.destroy();}catch{}
    if(this.owned)void runTransaction(db,async tx=>{const s=await tx.get(discovery);if(s.data()?.sessionId===this.id)tx.update(discovery,{sessionId:'',peerId:'',lastSeen:serverTimestamp()});}).catch(()=>{});
  }
}

// The phone never creates an audio element or AudioContext. It extrapolates only
// display data and sends idempotent next commands over the fastest available path.
export class TheaterRemoteClient {
  observe:(view:RemoteView)=>void;closed=false;host:Discovery|null=null;
  peer:Peer|null=null;conn:DataConnection|null=null;connecting=false;lastConnect=0;lastDirect=0;lastCloud=0;lastPing=0;
  state:LiveState|null=null;receivedAt=0;cloudServerAt:number|null=null;clock=new ClockSync();
  pending:NextCommand|null=null;pendingAt=0;lastSend=0;attempts=0;result='';
  unsubPointer:()=>void;unsubLive:(()=>void)|null=null;timer:ReturnType<typeof setInterval>;
  constructor(observe:(view:RemoteView)=>void){
    this.observe=observe;observe(emptyView);
    this.unsubPointer=onSnapshot(discovery,{includeMetadataChanges:true},snap=>{
      if(snap.metadata.fromCache)return;
      const d=snap.data() as Discovery|undefined;
      this.selectHost(d&&validSession(d.sessionId)?d:null);
    },()=>{});
    this.openPeer();this.timer=setInterval(()=>this.tick(),100);
  }
  private openPeer(){
    try{
      const p=new Peer(peerOptions);this.peer=p;
      p.on('open',()=>this.connect());
      p.on('error',()=>{this.connecting=false;});
      p.on('disconnected',()=>{if(!this.closed&&!p.destroyed){try{p.reconnect();}catch{}}});
    }catch{this.peer=null;}
  }
  private selectHost(host:Discovery|null){
    if(this.closed)return;
    if(this.host?.sessionId===host?.sessionId){this.host=host;return;}
    try{this.conn?.close();}catch{}this.conn=null;this.connecting=false;this.lastConnect=0;this.lastDirect=0;this.lastCloud=0;this.lastPing=0;
    this.unsubLive?.();this.unsubLive=null;this.host=host;this.state=null;this.clock=new ClockSync();this.receivedAt=0;this.cloudServerAt=null;this.pending=null;this.result='';
    if(host){
      this.unsubLive=onSnapshot(liveDoc(host.sessionId),{includeMetadataChanges:true},snap=>{
        if(snap.metadata.fromCache||!snap.exists())return;
        const data=snap.data() as LiveState;this.accept(data,'cloud');
      },()=>{});
      this.connect();
    }
    this.emit();
  }
  private connect(){
    if(this.closed||!this.host?.peerId||!this.peer?.open||this.conn?.open||this.connecting||clockNow()-this.lastConnect<900)return;
    this.lastConnect=clockNow();this.connecting=true;const session=this.host.sessionId;
    try{
      this.conn?.close();const conn=this.peer.connect(this.host.peerId,{reliable:true,serialization:'json'});this.conn=conn;
      conn.on('open',()=>{if(this.closed||this.conn!==conn||this.host?.sessionId!==session){conn.close();return;}this.connecting=false;this.lastPing=0;this.ping();this.emit();});
      conn.on('data',(msg:any)=>{
        if(this.closed||this.conn!==conn||this.host?.sessionId!==session||!msg||typeof msg!=='object')return;
        if(msg.type==='state')this.accept(msg.state,'direct');
        if(msg.type==='pong'){this.clock.add(msg.t0,msg.t1,msg.t2,clockNow());this.emit();}
        if(msg.type==='ack'&&this.pending?.id===msg.id&&msg.result!=='pending'){this.pending=null;this.result=msg.result;this.emit();}
      });
      const lost=()=>{if(this.conn===conn){this.conn=null;this.connecting=false;this.emit();}};conn.on('close',lost);conn.on('error',lost);
    }catch{this.connecting=false;}
  }
  private send(msg:any){try{if(this.conn?.open)this.conn.send(msg);}catch{}}
  private ping(){if(!this.conn?.open)return;this.lastPing=clockNow();this.send({type:'ping',t0:this.lastPing});}
  private accept(state:LiveState,source:'cloud'|'direct'){
    if(!validState(state)||state.sessionId!==this.host?.sessionId)return;
    const now=clockNow();if(source==='direct')this.lastDirect=now;else this.lastCloud=now;
    if(!this.state||state.seq>this.state.seq){this.state=state;this.receivedAt=now;this.cloudServerAt=source==='cloud'&&typeof state.serverAt?.toMillis==='function'?state.serverAt.toMillis():null;}
    if(this.pending&&state.lastCommandId===this.pending.id&&state.lastCommandResult){this.result=state.lastCommandResult;this.pending=null;}
    else if(this.pending&&this.state===state&&state.status!=='loading'&&state.revision!==this.pending.expectedRevision&&state.cueIndex!==this.pending.expectedCue){this.pending=null;this.result='advanced';}
    this.emit();
  }
  private online(){return !!this.state&&clockNow()-this.receivedAt<onlineFor(this.state);}
  private direct(){return !!this.conn?.open&&clockNow()-this.lastDirect<1500;}
  private emit(){
    if(this.closed)return;
    const now=clockNow(),estimate=this.clock.estimate;
    const displayNow=this.online()?now:Math.min(now,this.receivedAt+onlineFor(this.state));
    const projection=projectTimeline(this.state,this.receivedAt,displayNow,estimate?.offset??null,this.cloudServerAt);
    this.observe({state:this.state,online:this.online(),direct:this.direct(),rtt:this.direct()&&estimate?Math.round(estimate.rtt):null,...projection,pending:!!this.pending,retry:!!this.pending&&now-this.pendingAt>=2500,result:this.result,hasHost:!!this.host});
  }
  private deliver(command:NextCommand){
    this.lastSend=clockNow();this.attempts++;
    // Race the same unique request over both transports. The host executes once.
    this.send({type:'next',command});
    void setDoc(commandDoc(command.sessionId),{...command,requestedAt:serverTimestamp()}).catch(()=>{});
  }
  advance(){
    if(!this.online()||!this.state)return false;
    if(this.pending){this.pendingAt=clockNow();this.attempts=0;this.deliver(this.pending);this.emit();return true;}
    const state=this.state;if(!state.armed||state.status==='loading'||state.cueIndex>=state.total-1)return false;
    const now=clockNow(),estimate=this.clock.estimate;
    const hostIssuedAt=estimate?now+estimate.offset:state.hostTime+Math.max(0,now-this.receivedAt);
    this.pending={id:newId(),sessionId:state.sessionId,expectedCue:state.cueIndex,expectedRevision:state.revision,createdAt:now,hostIssuedAt};this.pendingAt=clockNow();this.lastSend=0;this.attempts=0;this.result='';this.deliver(this.pending);this.emit();return true;
  }
  private tick(){
    if(this.closed)return;const now=clockNow();
    if(this.connecting&&now-this.lastConnect>5000){try{this.conn?.close();}catch{}this.conn=null;this.connecting=false;}
    if(this.conn?.open&&now-this.lastConnect>5000&&now-this.lastDirect>3500){try{this.conn.close();}catch{}this.conn=null;this.connecting=false;}
    if(this.host&&!this.conn?.open)this.connect();
    if(this.conn?.open&&now-this.lastPing>(this.clock.samples.length<5?200:1000))this.ping();
    if(this.pending&&this.online()&&this.attempts<3&&now-this.lastSend>=700)this.deliver(this.pending);
    this.emit();
  }
  close(){this.closed=true;clearInterval(this.timer);this.unsubPointer();this.unsubLive?.();try{this.conn?.close();this.peer?.destroy();}catch{}}
}

import { doc, getDocFromServer, onSnapshot, runTransaction, serverTimestamp, setDoc, updateDoc, arrayUnion, deleteField, FieldPath } from 'firebase/firestore';
import {db} from './firebase';
import {normalizeCode, validCode, makeCode, freshRoom, candidateKey, retryDelay, validSession, validCommand, CommandIds} from './elfCameraProtocol';

// Firestore carries the signaling only. Camera video/audio travels encrypted
// directly between the browser WebRTC peers, not through the database.
const PREFIX='elfcam_v4_';
const roomDoc=(code:string)=>doc(db,'state',`${PREFIX}${code}`);
const signalDoc=(session:string,id:string)=>doc(db,'state',`${PREFIX}signal_${session}_${id}`);
const uid=()=>crypto.randomUUID().replace(/-/g,'');
const rtcConfig:RTCConfiguration={iceServers:[{urls:'stun:stun.l.google.com:19302'},{urls:'stun:stun.cloudflare.com:3478'}],bundlePolicy:'max-bundle'};
const description=(d:RTCSessionDescription|null)=>d?{type:d.type,sdp:d.sdp}:null;
const failure=(err:any)=>err?.message||'Connection failed';
const closePC=(pc:RTCPeerConnection)=>{try{pc.close();}catch{}};
const peerConnected=(pc:RTCPeerConnection)=>pc.connectionState==='connected'||pc.iceConnectionState==='connected'||pc.iceConnectionState==='completed';
const peerFailed=(pc:RTCPeerConnection)=>pc.connectionState==='failed'||pc.iceConnectionState==='failed';
function timed<T>(p:Promise<T>,ms:number,message:string):Promise<T>{return new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error(message)),ms);p.then(v=>{clearTimeout(timer);resolve(v)},e=>{clearTimeout(timer);reject(e)});});}
class Serialized {
  private task:Promise<void>=Promise.resolve();
  push(fn:()=>Promise<void>){this.task=this.task.then(fn).catch(()=>{});}
}
class CandidateReceiver {
  private seen=new Set<string>();
  async apply(pc:RTCPeerConnection,value:unknown){if(!pc.remoteDescription||!Array.isArray(value))return;for(const c of value){const key=candidateKey(c);if(!key||this.seen.has(key))continue;this.seen.add(key);try{await pc.addIceCandidate(c);}catch{/* obsolete/unsupported candidate */}}}
}
function candidateWriter(pc:RTCPeerConnection,ref:ReturnType<typeof signalDoc>,field:string,live:()=>boolean){
  pc.onicecandidate=(event)=>{if(!event.candidate||!live())return;const c=event.candidate.toJSON();void setDoc(ref,{[field]:arrayUnion({candidate:c.candidate??'',sdpMid:c.sdpMid??null,sdpMLineIndex:c.sdpMLineIndex??null,usernameFragment:c.usernameFragment??null})},{merge:true}).catch(()=>{});};
}
export type ScoutStatus={code:string;ready:boolean;message:string;viewers:number};
type HostLink={id:string;pc:RTCPeerConnection;channel:RTCDataChannel|null;unsub:()=>void;serial:Serialized;candidates:CandidateReceiver;answered:boolean;closed:boolean;active:boolean;created:number;lastSeen:number;commands:CommandIds};
export class ElfCameraHost {
  readonly session=uid();code='';closed=false;ready=false;stream:MediaStream;private links=new Map<string,HostLink>();private seen=new Set<string>();private unsubscribe:()=>void=()=>{};private timer:ReturnType<typeof setInterval>|null=null;private starting=false;
  constructor(stream:MediaStream,private observe:(status:ScoutStatus)=>void,private onCommand:(command:{type:string;text?:string})=>void){this.stream=stream;}
  private show(message=''){if(!this.closed)this.observe({code:this.code,ready:this.ready,message,viewers:[...this.links.values()].filter(x=>x.active).length});}
  async start(){if(this.starting||this.closed)return;this.starting=true;this.show('Preparing secure feed…');
    try{
      for(let attempt=0;attempt<6;attempt++){
        const code=makeCode();const ok=await timed(runTransaction(db,async tx=>{const snap=await tx.get(roomDoc(code));if(this.closed)return false;if(freshRoom(snap.data(),Date.now()))return false;tx.set(roomDoc(code),{sessionId:this.session,active:true,lastSeen:serverTimestamp(),viewers:{},version:4});return true;}),10000,'Could not register camera. Check internet and retry.');
        if(this.closed){if(ok)void this.endRoom(code);return;}if(ok){this.code=code;break;}
      }
      if(!this.code)throw Error('Could not allocate camera code. Try again.');
      this.ready=true;this.show('Ready to connect');this.unsubscribe=onSnapshot(roomDoc(this.code),snap=>{
        if(this.closed||snap.metadata.fromCache)return;const data=snap.data();if(data?.sessionId!==this.session||!data?.active){this.ready=false;this.show('Feed registration expired. Restart Scout Elf.');return;}
        const requests=data.viewers||{};for(const [id,value] of Object.entries(requests)){const stamp=(value as any)?.toMillis?.();if(validSession(id)&&!this.links.has(id)&&!this.seen.has(id)&&this.links.size<12&&Number.isFinite(stamp)&&Date.now()-stamp<45000)this.accept(id);}
        for(const [id,link] of this.links){if(!(id in requests))this.drop(link);}
      },()=>{this.ready=false;this.show('Cloud connection interrupted. Retrying…');});
      this.timer=setInterval(()=>{if(this.closed)return;void this.heartbeat();for(const link of this.links.values()){if(!link.active&&Date.now()-link.created>45000)this.drop(link);else if(Date.now()-link.lastSeen>65000)this.drop(link);}},5000);
    }catch(err){this.ready=false;this.show(failure(err));}finally{this.starting=false;}
  }
  private async heartbeat(){if(!this.code||this.closed)return;try{await updateDoc(roomDoc(this.code),{lastSeen:serverTimestamp()});if(!this.closed&&!this.ready){this.ready=true;this.show('Ready to connect');}}catch{if(!this.closed){this.ready=false;this.show('Cloud connection interrupted. Retrying…');}}}
  private accept(id:string){if(this.closed)return;this.seen.add(id);const ref=signalDoc(this.session,id);let pc:RTCPeerConnection;try{pc=new RTCPeerConnection(rtcConfig);}catch{this.show('WebRTC is not available on this device.');return;}
    const link:HostLink={id,pc,channel:null,unsub:()=>{},serial:new Serialized(),candidates:new CandidateReceiver(),answered:false,closed:false,active:false,created:Date.now(),lastSeen:Date.now(),commands:new CommandIds()};this.links.set(id,link);
    candidateWriter(pc,ref,'scoutCandidates',()=>!link.closed&&!this.closed);
    const checkState=()=>{if(link.closed)return;link.active=peerConnected(pc);this.show();if(peerFailed(pc)||pc.connectionState==='closed')this.drop(link,true);};pc.onconnectionstatechange=checkState;pc.oniceconnectionstatechange=checkState;
    pc.ondatachannel=e=>{if(link.closed||e.channel.label!=='elf-control'){e.channel.close();return;}link.channel=e.channel;e.channel.onmessage=event=>{try{const data=JSON.parse(event.data);if(data?.type==='PING'){link.lastSeen=Date.now();e.channel.send(JSON.stringify({type:'PONG'}));}else this.command(link,data);}catch{}};};
    link.unsub=onSnapshot(ref,snap=>{if(this.closed||link.closed||snap.metadata.fromCache)return;const data=snap.data();if(!data)return;link.lastSeen=Date.now();link.serial.push(async()=>{
      if(this.closed||link.closed)return;if(data.closed){this.drop(link);return;}
      if(!link.answered&&data.offer?.type==='offer'&&typeof data.offer.sdp==='string'){
        try{await pc.setRemoteDescription(data.offer);if(link.closed||this.closed)return;for(const track of this.stream.getTracks())if(track.readyState==='live')pc.addTrack(track,this.stream);const answer=await pc.createAnswer();await pc.setLocalDescription(answer);link.answered=true;await setDoc(ref,{answer:description(pc.localDescription),answeredAt:serverTimestamp()},{merge:true});}catch{this.drop(link);return;}
      }
      await link.candidates.apply(pc,data.viewerCandidates);if(link.answered&&data.command)this.command(link,data.command);
    });},()=>this.drop(link));
  }
  private command(link:HostLink,data:any){if(!link.answered||!validCommand(data,Date.now())||!link.commands.add(data.id))return;try{this.onCommand(data);if(link.channel?.readyState==='open')link.channel.send(JSON.stringify({type:'ACK',id:data.id}));}catch{}}
  private drop(link:HostLink,notify=false){if(link.closed)return;link.closed=true;if(notify&&!this.closed)void setDoc(signalDoc(this.session,link.id),{scoutReset:true},{merge:true}).catch(()=>{});this.links.delete(link.id);link.unsub();try{link.channel?.close();}catch{}closePC(link.pc);this.show();}
  async replaceStream(stream:MediaStream){this.stream=stream;const tasks=[...this.links.values()].map(async link=>{if(link.closed||!link.answered)return;try{for(const sender of link.pc.getSenders()){const kind=sender.track?.kind;if(kind){const replacement=stream.getTracks().find(x=>x.kind===kind);if(replacement&&replacement!==sender.track)await sender.replaceTrack(replacement);}}}catch{this.drop(link,true);}});await Promise.allSettled(tasks);}
  private async endRoom(code:string){try{await runTransaction(db,async tx=>{const snap=await tx.get(roomDoc(code));if(snap.data()?.sessionId===this.session)tx.update(roomDoc(code),{active:false,lastSeen:serverTimestamp(),viewers:{}});});}catch{}}
  close(){if(this.closed)return;this.closed=true;if(this.timer)clearInterval(this.timer);this.unsubscribe();for(const link of [...this.links.values()])this.drop(link);if(this.code)void this.endRoom(this.code);}
}
export type ViewerUpdate={state:'locating'|'requesting'|'live'|'reconnecting'|'error';message:string;stream:MediaStream|null;control:boolean;previewUrl?:string;backup?:boolean};
export class ElfCameraViewer {
  private code:string;private closed=false;private pc:RTCPeerConnection|null=null;private channel:RTCDataChannel|null=null;private session='';private id='';private stream:MediaStream|null=null;private unsub:()=>void=()=>{};private unsubRoom:()=>void=()=>{};private attempt=0;private token=0;private retryTimer:ReturnType<typeof setTimeout>|null=null;private connectTimer:ReturnType<typeof setTimeout>|null=null;private lostTimer:ReturnType<typeof setTimeout>|null=null;private heartbeat:ReturnType<typeof setInterval>|null=null;private state:ViewerUpdate['state']='locating';private connected=false;
  constructor(code:string,private observe:(status:ViewerUpdate)=>void){this.code=normalizeCode(code);}
  private emit(state:ViewerUpdate['state'],message:string){if(this.closed)return;this.state=state;this.observe({state,message,stream:this.stream,control:this.channel?.readyState==='open'||this.connected});}
  start(){if(!validCode(this.code)){this.emit('error','Enter the four-character Sleigh Code.');return;}void this.connect();}
  private async connect(){if(this.closed)return;const token=++this.token;this.clearAttempt();this.emit(this.attempt?'reconnecting':'locating',this.attempt?'Reconnecting camera…':'Finding Scout Elf…');
    try{
      const snap=await timed(getDocFromServer(roomDoc(this.code)),8500,'Could not reach the camera registry. Check your internet.');if(this.closed||token!==this.token)return;const room=snap.data();if(!freshRoom(room,Date.now())||!validSession(room?.sessionId))throw Error('Scout Elf is offline or code is wrong. Keep its camera open.');
      const session=room!.sessionId,id=uid(),ref=signalDoc(session,id);this.session=session;this.id=id;
      const pc=new RTCPeerConnection(rtcConfig);this.pc=pc;const current=()=>!this.closed&&token===this.token&&this.pc===pc;
      const remote=new MediaStream();this.stream=remote;this.connected=false;
      const serial=new Serialized(),candidates=new CandidateReceiver();let answered=false;
      const live=()=>{if(!current())return;const hasVideo=remote.getVideoTracks().some(t=>t.readyState==='live');if(peerConnected(pc)&&hasVideo){if(this.connectTimer)clearTimeout(this.connectTimer);if(this.lostTimer)clearTimeout(this.lostTimer);this.connected=true;this.attempt=0;this.emit('live','Feed connected');}};
      pc.ontrack=event=>{if(!current())return;const track=event.track;if(!remote.getTracks().some(t=>t.id===track.id))remote.addTrack(track);track.addEventListener('ended',()=>{if(current()&&track.kind==='video')this.retry('Camera stream ended');});live();};
      const checkState=()=>{if(!current())return;const state=pc.connectionState;if(peerConnected(pc)){live();return;}if(peerFailed(pc)){this.retry('Direct connection failed. Check same Wi-Fi.');return;}if(state==='disconnected'||pc.iceConnectionState==='disconnected'){this.connected=false;this.emit('reconnecting','Connection interrupted…');if(this.lostTimer)clearTimeout(this.lostTimer);this.lostTimer=setTimeout(()=>{if(current()&&!peerConnected(pc))this.retry('Camera connection interrupted');},3500);}};pc.onconnectionstatechange=checkState;pc.oniceconnectionstatechange=checkState;
      candidateWriter(pc,ref,'viewerCandidates',current);
      pc.addTransceiver('video',{direction:'recvonly'});pc.addTransceiver('audio',{direction:'recvonly'});
      const channel=pc.createDataChannel('elf-control',{ordered:true});this.channel=channel;channel.onopen=()=>{if(current()&&this.connected)this.emit('live','Feed connected');};channel.onclose=()=>{if(current()&&this.connected)this.emit('live','Feed connected · cloud controls');};
      this.unsub=onSnapshot(ref,s=>{if(!current()||s.metadata.fromCache)return;const data=s.data();if(!data)return;serial.push(async()=>{if(!current())return;if(data.scoutReset){this.retry('Scout connection reset');return;}if(data.answer?.type==='answer'&&!answered){try{await pc.setRemoteDescription(data.answer);answered=true;}catch{this.retry('Camera answer could not be applied');return;}}await candidates.apply(pc,data.scoutCandidates);});},()=>{if(current())this.retry('Signaling interrupted');});
      this.unsubRoom=onSnapshot(roomDoc(this.code),s=>{if(!current()||s.metadata.fromCache)return;const r=s.data();if(!r?.active||r.sessionId!==session)this.retry('Scout Elf stopped the feed');},()=>{});
      const offer=await pc.createOffer();if(!current())return;await pc.setLocalDescription(offer);if(!current())return;
      await timed(setDoc(ref,{sessionId:session,viewerId:id,offer:description(pc.localDescription),createdAt:serverTimestamp(),lastSeen:serverTimestamp()},{merge:true}),8000,'Could not send camera request');if(!current())return;
      await timed(runTransaction(db,async tx=>{const r=await tx.get(roomDoc(this.code));if(!current()||!r.data()?.active||r.data()?.sessionId!==session)throw Error('Scout Elf went offline');tx.update(roomDoc(this.code),new FieldPath('viewers',id),serverTimestamp());}),8000,'Could not register viewer');if(!current())return;
      this.emit('requesting','Connecting video and audio…');if(peerConnected(pc))live();
      this.connectTimer=setTimeout(()=>{if(current()&&!this.connected)this.retry('No video received. Use the same Wi-Fi and keep Scout open.');},15000);
      this.heartbeat=setInterval(()=>{if(!current())return;void setDoc(ref,{lastSeen:serverTimestamp()},{merge:true}).catch(()=>{});try{if(channel.readyState==='open')channel.send(JSON.stringify({type:'PING'}));}catch{}},8000);
    }catch(err){if(!this.closed&&token===this.token)this.retry(failure(err));}
  }
  private retry(message:string){if(this.closed)return;++this.token;this.clearAttempt();if(this.attempt>=3){this.emit('error',message);return;}this.attempt++;this.emit('reconnecting',`${message} · Retry ${this.attempt}/3`);this.retryTimer=setTimeout(()=>void this.connect(),retryDelay(this.attempt));}
  retryNow(){if(this.closed)return;this.attempt=0;void this.connect();}
  send(command:{type:string;text?:string}){if(this.closed||!this.id||!this.session||!this.connected)return false;const msg={...command,id:uid(),issuedAt:Date.now()};try{if(this.channel?.readyState==='open')this.channel.send(JSON.stringify(msg));}catch{}void setDoc(signalDoc(this.session,this.id),{command:msg},{merge:true}).catch(()=>{});return true;}
  private clearAttempt(){if(this.retryTimer)clearTimeout(this.retryTimer);if(this.connectTimer)clearTimeout(this.connectTimer);if(this.lostTimer)clearTimeout(this.lostTimer);if(this.heartbeat)clearInterval(this.heartbeat);this.retryTimer=this.connectTimer=this.lostTimer=this.heartbeat=null;this.unsub();this.unsubRoom();this.unsub=this.unsubRoom=()=>{};this.connected=false;
    try{this.channel?.close();}catch{}this.channel=null;if(this.pc)closePC(this.pc);this.pc=null;
    const session=this.session,id=this.id,code=this.code;this.session='';this.id='';if(session&&id){void setDoc(signalDoc(session,id),{closed:true,lastSeen:serverTimestamp()},{merge:true}).catch(()=>{});void runTransaction(db,async tx=>{const s=await tx.get(roomDoc(code));if(s.data()?.sessionId===session)tx.update(roomDoc(code),new FieldPath('viewers',id),deleteField());}).catch(()=>{});}
  }
  close(){if(this.closed)return;this.closed=true;++this.token;this.clearAttempt();this.stream=null;}
}

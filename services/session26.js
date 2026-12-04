import { Peer } from 'peerjs';
import { canChat, groups, validRole, voiceTarget } from './show26.js';
const safe = (x,n=500) => typeof x==='string'?x.trim().slice(0,n):'';
const packet = (kind,fields={})=>({kind,...fields});
const roomCode=()=> 'npcc26-'+crypto.randomUUID().replaceAll('-','');
const newId=()=>crypto.randomUUID();
export class EventSession {
  constructor(onChange,onLog=()=>{},onNotice=()=>{}){
    this.onChange=onChange;this.onLog=onLog;this.onNotice=onNotice;
    this.peer=null;this.role=null;this.room='';this.state='idle';this.error='';
    this.connections=new Map();this.devices=[];this.hostConn=null;
    this.history=[];this.announcements=[];this.signals=[];this.schedule=null;
    this.incoming=new Map();this.outgoing=new Map();this.local={voice:null,camera:null};
    this.approved=false;this.label='';this.counter=0;this.targets='all';this.lastSignal=0;this.lastMessage=0;
    this.closed=false;
  }
  emit(){
    this.onChange({role:this.role,room:this.room,state:this.state,error:this.error,
      devices:this.devices.map(d=>({...d})),approved:this.approved,label:this.label,
      messages:this.history.filter(m=>canChat(this.role,m.channel)).map(m=>({...m,acks:[...(m.acks||[])]})),
      announcements:[...this.announcements],signals:[...this.signals],schedule:this.schedule,
      incoming:[...this.incoming.values()].map(x=>({...x})),camera:this.local.camera,voice:!!this.local.voice,targets:this.targets});
  }
  fail(err){this.error=String(err?.message||err);this.emit();}
  startHost(){
    this.close();this.closed=false;this.role='operator';this.room=roomCode();this.label='Operator';this.approved=true;this.state='connecting';this.emit();
    const peer=new Peer(this.room);this.peer=peer;
    peer.on('open',()=>{if(this.peer!==peer)return;this.state='online';this.emit();});
    peer.on('connection',conn=>{if(this.peer!==peer){conn.close();return;}this.acceptConnection(conn);});
    peer.on('call',call=>this.receiveCall(call));
    peer.on('error',e=>{if(this.peer===peer)this.fail(e);});
    peer.on('disconnected',()=>{if(this.peer===peer&&!this.closed){this.state='disconnected';this.emit();}});
  }
  join(role,room){
    if(!validRole(role)||!/^npcc26-[a-f0-9]{32}$/i.test(room))throw Error('Enter a valid event session link or code.');
    this.close();this.closed=false;this.role=role;this.room=room;this.state='connecting';this.emit();
    const peer=new Peer();this.peer=peer;
    peer.on('open',()=>{
      if(this.peer!==peer)return;
      const conn=peer.connect(room,{reliable:true,metadata:{role}});this.hostConn=conn;
      conn.on('open',()=>{this.state='pending';this.emit();});
      conn.on('data',data=>this.fromHost(data));
      conn.on('close',()=>{if(this.hostConn===conn){this.approved=false;this.state='disconnected';this.stopMedia();this.emit();}});
      conn.on('error',e=>this.fail(e));
    });
    peer.on('call',call=>this.receiveCall(call));
    peer.on('error',e=>{if(this.peer===peer)this.fail(e);});
    peer.on('disconnected',()=>{if(this.peer===peer){this.state='disconnected';this.emit();}});
  }
  acceptConnection(conn){
    const role=conn.metadata?.role;
    if(!validRole(role)||this.connections.size>=24){conn.on('open',()=>conn.close());return;}
    if(this.connections.has(conn.peer)){conn.close();return;}
    const device={id:conn.peer,role,label:role==='Guest'?'Camera '+(++this.counter):role,status:'pending'};
    this.devices.push(device);this.connections.set(conn.peer,conn);
    conn.on('open',()=>{this.send(conn,packet('waiting'));this.emit();});
    conn.on('data',data=>{if(device.status==='approved')this.fromDevice(device,data);});
    conn.on('close',()=>this.removeDevice(conn.peer));
    conn.on('error',()=>this.removeDevice(conn.peer));this.emit();
  }
  approve(id,allow){
    const d=this.devices.find(x=>x.id===id);const c=this.connections.get(id);
    if(!d||!c||d.status!=='pending')return;
    if(!allow){this.send(c,packet('denied'));setTimeout(()=>c.close(),300);return;}
    if(d.role!=='Guest'&&this.devices.some(x=>x.id!==id&&x.role===d.role&&x.status==='approved')){this.fail(new Error('This profile already has an approved device. Disconnect it first.'));return;}
    d.status='approved';this.send(c,packet('approved',{label:d.label,
      messages:this.history.filter(m=>canChat(d.role,m.channel)),schedule:d.role==='Guest'?null:this.schedule}));
    this.onLog('device-connected',d.label);this.syncVoice();this.emit();
  }
  removeDevice(id){
    const d=this.devices.find(x=>x.id===id);if(!d)return;
    this.devices=this.devices.filter(x=>x.id!==id);const conn=this.connections.get(id);this.connections.delete(id);
    try{conn?.close();}catch{}
    for(const [k,v] of [...this.incoming])if(v.peer===id){this.incoming.delete(k);try{v.call.close();}catch{}}
    for(const [k,v] of [...this.outgoing])if(v.peer===id){this.outgoing.delete(k);try{v.close();}catch{}}
    if(d.status==='approved')this.onLog('device-disconnected',d.label);this.emit();
  }
  send(conn,data){if(conn?.open)try{conn.send(data);return true;}catch{}return false;}
  sendHost(data){return this.approved&&this.send(this.hostConn,data);}
  relay(data,roles,exclude=null){
    for(const d of this.devices)if(d.status==='approved'&&roles.includes(d.role)&&d.id!==exclude)this.send(this.connections.get(d.id),data);
  }
  setSchedule(schedule){
    this.schedule=schedule;
    if(this.role==='operator')this.relay(packet('schedule',{schedule}),['Diana','Carolina','Audience']);
  }
  fromDevice(d,p){
    if(!p||typeof p!=='object')return;
    if(p.kind==='message'&&canChat(d.role,p.channel)){
      const now=Date.now();if(now-(d.lastMessage||0)<250)return;d.lastMessage=now;
      const text=safe(p.text);if(!text)return;
      this.addMessage({id:newId(),channel:p.channel,from:d.role,text,time:now,urgent:false,requireAck:false,acks:[]},true);
    }else if(p.kind==='ack'){
      const m=this.history.find(x=>x.id===p.id);
      if(m&&canChat(d.role,m.channel)&&!m.acks.includes(d.role)){m.acks.push(d.role);this.relay(packet('ack',{id:m.id,role:d.role}),groups[m.channel]);this.emit();}
      const a=this.announcements.find(x=>x.id===p.id&&x.recipients?.includes(d.id));
      if(a&&!a.acks.includes(d.label)){a.acks.push(d.label);this.send(this.connections.get(d.id),packet('announcement-ack',{id:a.id}));this.onLog('announcement-ack',d.label);this.emit();}
    }else if(p.kind==='signal'&&d.role==='Audience'){
      if(!['quiet','calm','happy','excited','break','ready'].includes(p.mood)||Date.now()-(d.lastSignal||0)<1000)return;
      d.lastSignal=Date.now();const s={id:newId(),mood:p.mood,time:Date.now(),seen:false};
      this.signals=[...this.signals.slice(-99),s];this.send(this.connections.get(d.id),packet('signal-received',{signal:s}));
      this.onLog('audience-signal',p.mood);this.onNotice({text:'Audience: '+p.mood,urgent:false,kind:'signal'});this.emit();
    }
  }
  fromHost(p){
    if(!p||typeof p!=='object')return;
    if(p.kind==='waiting'){this.state='pending';this.emit();return;}
    if(p.kind==='denied'){this.state='denied';this.approved=false;this.emit();return;}
    if(p.kind==='approved'){
      this.approved=true;this.state='online';this.label=safe(p.label,50);
      this.history=Array.isArray(p.messages)?p.messages.filter(m=>canChat(this.role,m.channel)):[];
      this.schedule=p.schedule;this.emit();return;
    }
    if(!this.approved)return;
    if(p.kind==='message'&&canChat(this.role,p.message?.channel)){
      if(!this.history.some(m=>m.id===p.message.id)){
        this.history.push(p.message);if(p.message.from!==this.role)this.onNotice({...p.message,kind:'message'});
      }
    }else if(p.kind==='ack'){
      const m=this.history.find(x=>x.id===p.id);if(m&&!m.acks.includes(p.role))m.acks.push(p.role);
    }else if(p.kind==='announcement'){
      this.announcements.push(p.announcement);this.onNotice({...p.announcement,kind:'announcement'});
    }else if(p.kind==='announcement-ack'){this.announcements=this.announcements.map(a=>a.id===p.id?{...a,acknowledged:true}:a);}
    else if(p.kind==='schedule'&&this.role!=='Guest')this.schedule=p.schedule;
    else if(p.kind==='signal-received'&&this.role==='Audience')this.signals.push(p.signal);
    else if(p.kind==='signal-seen'&&this.role==='Audience')this.signals=this.signals.map(s=>s.id===p.id?{...s,seen:true}:s);
    this.emit();
  }
  addMessage(message,notify=false){
    this.history.push(message);this.relay(packet('message',{message}),groups[message.channel]);
    this.onLog('message',message.channel+' / '+message.from);
    if(notify&&canChat(this.role,message.channel))this.onNotice({...message,kind:'message'});
    this.emit();
  }
  message(channel,text,{urgent=false,requireAck=false}={}){
    text=safe(text);if(!text||!canChat(this.role,channel)||!this.approved)return false;
    if(this.role==='operator'){
      this.addMessage({id:newId(),channel,from:'operator',text,time:Date.now(),urgent:!!urgent,requireAck:!!requireAck||!!urgent,acks:[]});return true;
    }
    return this.sendHost(packet('message',{channel,text}));
  }
  acknowledge(id){
    const m=this.history.find(x=>x.id===id);
    if(!m||!canChat(this.role,m.channel)){if(this.announcements.some(a=>a.id===id)&&this.role!=='operator')this.sendHost(packet('ack',{id}));return;}
    if(this.role==='operator'){
      if(!m.acks.includes(this.role))m.acks.push(this.role);
      this.relay(packet('ack',{id,role:this.role}),groups[m.channel]);this.emit();
    }else this.sendHost(packet('ack',{id}));
  }
  announce(text,target='all',urgent=false){
    text=safe(text);if(this.role!=='operator'||!text)return;
    const recipients=this.devices.filter(d=>d.status==='approved'&&d.role!=='Audience'&&(target==='all'||(target==='staff'&&['Diana','Carolina'].includes(d.role))||d.id===target));
    const announcement={id:newId(),from:'operator',text,time:Date.now(),urgent:!!urgent,requireAck:!!urgent,recipients:recipients.map(d=>d.id),acks:[]};
    this.announcements.push(announcement);
    const {recipients:internal,acks,...publicMessage}=announcement;
    for(const d of recipients)this.send(this.connections.get(d.id),packet('announcement',{announcement:publicMessage}));
    this.onLog('announcement',target);this.emit();
  }
  signal(mood){return this.role==='Audience'&&this.sendHost(packet('signal',{mood}));}
  seen(id){
    if(this.role!=='operator')return;
    const s=this.signals.find(x=>x.id===id);if(!s||s.seen)return;s.seen=true;
    this.relay(packet('signal-seen',{id}),['Audience']);this.onLog('signal-seen',s.mood);this.emit();
  }
  async startCamera(facing='environment',quality='balanced',withAudio=false){
    if(!this.approved||!['Diana','Carolina','Guest'].includes(this.role))throw Error('Join and get approval first.');
    this.stop('camera');const peer=this.peer;
    const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:facing},width:{ideal:quality==='high'?1920:1280},height:{ideal:quality==='high'?1080:720},frameRate:{ideal:30,max:30}},audio:withAudio?{echoCancellation:true,noiseSuppression:true,autoGainControl:true}:false});
    if(this.peer!==peer||!this.approved){stream.getTracks().forEach(t=>t.stop());return;}
    this.local.camera=stream;this.dial(this.room,stream,'camera');this.emit();
  }
  async startVoice(){
    if(!this.approved||!['operator','Diana','Carolina','Guest'].includes(this.role))throw Error('Join and get approval first.');
    if(this.role==='Guest')throw Error('Guest devices receive announcements only.');
    if(this.local.voice)return;
    const peer=this.peer;
    const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false});
    if(this.peer!==peer||!this.approved){stream.getTracks().forEach(t=>t.stop());return;}
    this.local.voice=stream;if(this.role==='operator')this.syncVoice();else this.dial(this.room,stream,'voice-up');this.emit();
  }
  setTargets(target){this.targets=target;this.syncVoice();this.emit();}
  syncVoice(){
    if(this.role!=='operator'||!this.local.voice)return;
    for(const [key,c] of [...this.outgoing])if(key.startsWith('voice-down:')){
      const d=this.devices.find(x=>x.id===c.peer);
      if(!d||!voiceTarget(this.targets,d)){this.outgoing.delete(key);try{c.close();}catch{}}
    }
    for(const d of this.devices)if(voiceTarget(this.targets,d)&&!this.outgoing.has('voice-down:'+d.id))this.dial(d.id,this.local.voice,'voice-down');
  }
  dial(id,stream,kind){
    if(!this.peer||!stream)return;
    const key=kind+':'+id;this.outgoing.get(key)?.close();
    const call=this.peer.call(id,stream,{metadata:{kind}});if(!call){this.fail(new Error('Media connection failed.'));return;}
    this.outgoing.set(key,call);
    if(kind==='camera'&&call.peerConnection){
      const sender=call.peerConnection.getSenders().find(s=>s.track?.kind==='video');
      if(sender){try{const p=sender.getParameters();if(p.encodings?.length){p.encodings[0].maxBitrate=stream.getVideoTracks()[0]?.getSettings().height>=1080?3500000:1800000;sender.setParameters(p).catch(()=>{})}}catch{}}
    }
    call.on('close',()=>{if(this.outgoing.get(key)===call){this.outgoing.delete(key);this.emit();}});
    call.on('error',e=>this.fail(e));
  }
  receiveCall(call){
    const kind=call.metadata?.kind;
    const d=this.devices.find(x=>x.id===call.peer&&x.status==='approved');
    const allowed=this.role==='operator'?!!d&&((kind==='camera'&&['Guest','Diana','Carolina'].includes(d.role))||(kind==='voice-up'&&['Diana','Carolina'].includes(d.role))):this.approved&&call.peer===this.room&&kind==='voice-down'&&this.role!=='Audience';
    if(!allowed){call.close();return;}
    const key=kind+':'+call.peer;this.incoming.get(key)?.call.close();
    call.answer();
    call.on('stream',stream=>{
      this.incoming.set(key,{id:key,peer:call.peer,kind,label:d?.label||'Operator',stream,call});
      if(kind==='camera')this.onLog('camera-live',d.label);
      for(const track of stream.getTracks())track.addEventListener('ended',()=>{if(this.incoming.get(key)?.call===call){this.incoming.delete(key);this.emit();}});
      this.emit();
    });
    call.on('close',()=>{if(this.incoming.get(key)?.call===call){this.incoming.delete(key);this.emit();}});
    call.on('error',e=>this.fail(e));
  }
  stop(kind){
    if(!this.local[kind])return;
    this.local[kind].getTracks().forEach(t=>t.stop());this.local[kind]=null;
    for(const [key,c] of [...this.outgoing])if(key.startsWith(kind==='camera'?'camera:':'voice-')){this.outgoing.delete(key);try{c.close();}catch{}}
    this.emit();
  }
  stopMedia(){this.stop('voice');this.stop('camera');}
  close(){
    this.closed=true;this.approved=false;this.stopMedia();
    for(const c of this.outgoing.values())try{c.close();}catch{}
    for(const v of this.incoming.values())try{v.call.close();}catch{}
    this.outgoing.clear();this.incoming.clear();
    const peer=this.peer;this.peer=null;this.hostConn=null;
    this.connections.clear();this.devices=[];
    try{peer?.destroy();}catch{}
    this.state='idle';this.error='';this.role=null;this.room='';this.history=[];this.announcements=[];this.signals=[];this.schedule=null;this.label='';this.targets='all';this.emit();
  }
}

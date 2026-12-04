import { Peer } from 'peerjs';
import { canChat, groups, validRole, voiceTarget } from './show26.js';
import {createSecret,pushApi} from './push26.js';
import {validSubscription} from './pushValidation.js';
const HOST_KEY='npcc26-host-session';
const participantKey=(room,role)=>'npcc26-device:'+room+':'+role;
const readLocal=k=>{try{return JSON.parse(localStorage.getItem(k)||'null')}catch{return null}};
const saveLocal=(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v))}catch{}};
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
    this.closed=false;this.pushSecret='';this.pushKey='';this.pushStatus='off';this.pushError='';this.approvedDevices=new Map();this.deviceToken='';this.expires=0;
  }
  emit(){
    this.onChange({role:this.role,room:this.room,state:this.state,error:this.error,
      devices:this.devices.map(d=>({...d})),approved:this.approved,label:this.label,
      messages:this.history.filter(m=>canChat(this.role,m.channel)).map(m=>({...m,acks:[...(m.acks||[])]})),
      announcements:[...this.announcements],signals:[...this.signals],schedule:this.schedule,
      pushKey:this.pushKey,pushStatus:this.pushStatus,pushError:this.pushError,pushCount:[...this.approvedDevices.values()].filter(d=>d.subscription).length,canResume:!!this.savedHost(),
      incoming:[...this.incoming.values()].map(x=>({...x})),camera:this.local.camera,voice:!!this.local.voice,targets:this.targets});
  }
  fail(err){this.error=String(err?.message||err);this.emit();}
  savedHost(){
    const x=readLocal(HOST_KEY);return x?.room&&x?.expires>Date.now()?x:null;
  }
  persist(){
    if(this.role!=='operator'||!this.room||!this.expires)return;
    saveLocal(HOST_KEY,{room:this.room,expires:this.expires,pushSecret:this.pushSecret,pushKey:this.pushKey,history:this.history.slice(-2000),announcements:this.announcements.slice(-500),signals:this.signals.slice(-100),counter:this.counter,devices:[...this.approvedDevices.values()]});
  }
  startHost(resume=false){
    const saved=resume?this.savedHost():null;
    this.close(false);this.closed=false;this.role='operator';this.room=saved?.room||roomCode();this.label='Operator';this.approved=true;this.state='connecting';
    this.expires=saved?.expires||Date.now()+86400000;
    this.pushSecret=saved?.pushSecret||createSecret();this.pushKey=saved?.pushKey||'';this.pushStatus=this.pushKey?'ready':'off';
    this.history=saved?.history||[];this.announcements=saved?.announcements||[];this.signals=saved?.signals||[];this.counter=saved?.counter||0;
    this.approvedDevices=new Map((saved?.devices||[]).map(d=>[d.token,d]));
    this.persist();this.emit();
    const peer=new Peer(this.room);this.peer=peer;
    peer.on('open',()=>{if(this.peer!==peer)return;this.state='online';this.emit();});
    peer.on('connection',conn=>{if(this.peer!==peer){conn.close();return;}this.acceptConnection(conn);});
    peer.on('call',call=>this.receiveCall(call));
    peer.on('error',e=>{if(this.peer===peer)this.fail(e);});
    peer.on('disconnected',()=>{if(this.peer===peer&&!this.closed){this.state='disconnected';this.emit();}});
  }
  join(role,room){
    if(!validRole(role)||!/^npcc26-[a-f0-9]{32}$/i.test(room))throw Error('Enter a valid event session link or code.');
    this.close(false);this.closed=false;this.role=role;this.room=room;this.state='connecting';
    this.deviceToken=readLocal(participantKey(room,role))||createSecret();saveLocal(participantKey(room,role),this.deviceToken);this.emit();
    const peer=new Peer();this.peer=peer;
    peer.on('open',()=>{
      if(this.peer!==peer)return;
      const conn=peer.connect(room,{reliable:true,metadata:{role,token:this.deviceToken}});this.hostConn=conn;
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
    const role=conn.metadata?.role,token=conn.metadata?.token;
    if(!validRole(role)||typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token)||this.connections.size>=24){conn.on('open',()=>conn.close());return;}
    if(this.connections.has(conn.peer)){conn.close();return;}
    const known=this.approvedDevices.get(token);
    const device={id:conn.peer,role,token,label:known?.role===role?known.label:role==='Guest'?'Camera '+(++this.counter):role,status:'pending'};
    this.devices.push(device);this.connections.set(conn.peer,conn);
    conn.on('open',()=>{this.send(conn,packet('waiting'));if(known?.role===role)this.approve(conn.peer,true);else this.emit();});
    conn.on('data',data=>{if(device.status==='approved')this.fromDevice(device,data);});
    conn.on('close',()=>this.removeDevice(conn.peer));
    conn.on('error',()=>this.removeDevice(conn.peer));this.emit();
  }
  approve(id,allow){
    const d=this.devices.find(x=>x.id===id);const c=this.connections.get(id);
    if(!d||!c||d.status!=='pending')return;
    if(!allow){this.send(c,packet('denied'));setTimeout(()=>c.close(),300);return;}
    if(d.role!=='Guest'&&this.devices.some(x=>x.id!==id&&x.role===d.role&&x.status==='approved')){this.fail(new Error('This profile already has an approved device. Disconnect it first.'));return;}
    const old=this.approvedDevices.get(d.token);
    if(d.role!=='Guest')for(const [token,x] of this.approvedDevices)if(x.role===d.role&&token!==d.token)this.approvedDevices.delete(token);
    this.approvedDevices.set(d.token,{token:d.token,role:d.role,label:d.label,subscription:old?.subscription||null});
    d.status='approved';this.send(c,packet('approved',{label:d.label,
      messages:this.history.filter(m=>canChat(d.role,m.channel)),announcements:this.announcements.filter(a=>a.recipientTokens?.includes(d.token)).map(({recipientTokens,recipients,acks,...a})=>({...a,acknowledged:acks?.includes(d.label)})),
      signals:d.role==='Audience'?this.signals:[],pushKey:d.role==='Audience'?'':this.pushKey,schedule:d.role==='Guest'?null:this.schedule}));
    this.persist();
    this.onLog('device-connected',d.label);this.syncVoice();this.emit();
  }
  removeDevice(id,revoke=false){
    const d=this.devices.find(x=>x.id===id);if(!d)return;
    if(revoke){this.approvedDevices.delete(d.token);this.persist();}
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
    if(p.kind==='push-subscription'&&d.role!=='Audience'){
      if(!validSubscription(p.subscription))return;
      const rec=this.approvedDevices.get(d.token);if(!rec)return;rec.subscription=p.subscription;this.persist();this.send(this.connections.get(d.id),packet('push-enabled'));this.emit();return;
    }else if(p.kind==='push-unsubscribe'){
      const rec=this.approvedDevices.get(d.token);if(rec){rec.subscription=null;this.persist();}this.emit();return;
    }else if(p.kind==='message'&&canChat(d.role,p.channel)){
      const now=Date.now();if(now-(d.lastMessage||0)<250)return;d.lastMessage=now;
      const text=safe(p.text);if(!text)return;
      this.addMessage({id:newId(),channel:p.channel,from:d.role,text,time:now,urgent:false,requireAck:false,acks:[]},true);
    }else if(p.kind==='ack'){
      const m=this.history.find(x=>x.id===p.id);
      if(m&&canChat(d.role,m.channel)&&!m.acks.includes(d.role)){m.acks.push(d.role);this.relay(packet('ack',{id:m.id,role:d.role}),groups[m.channel]);this.persist();this.emit();}
      const a=this.announcements.find(x=>x.id===p.id&&x.recipientTokens?.includes(d.token));
      if(a&&!a.acks.includes(d.label)){a.acks.push(d.label);this.send(this.connections.get(d.id),packet('announcement-ack',{id:a.id}));this.onLog('announcement-ack',d.label);this.persist();this.emit();}
    }else if(p.kind==='signal'&&d.role==='Audience'){
      if(!['quiet','calm','happy','excited','break','ready'].includes(p.mood)||Date.now()-(d.lastSignal||0)<1000)return;
      d.lastSignal=Date.now();const s={id:newId(),mood:p.mood,time:Date.now(),seen:false};
      this.signals=[...this.signals.slice(-99),s];this.send(this.connections.get(d.id),packet('signal-received',{signal:s}));
      this.persist();this.onLog('audience-signal',p.mood);this.onNotice({text:'Audience: '+p.mood,urgent:false,kind:'signal'});this.emit();
    }
  }
  fromHost(p){
    if(!p||typeof p!=='object')return;
    if(p.kind==='waiting'){this.state='pending';this.emit();return;}
    if(p.kind==='denied'){this.state='denied';this.approved=false;this.emit();return;}
    if(p.kind==='approved'){
      this.approved=true;this.state='online';this.label=safe(p.label,50);
      this.history=Array.isArray(p.messages)?p.messages.filter(m=>canChat(this.role,m.channel)):[];
      this.announcements=Array.isArray(p.announcements)?p.announcements:[];this.signals=Array.isArray(p.signals)?p.signals:[];
      this.pushKey=safe(p.pushKey,200);this.pushStatus=this.pushKey?'available':'off';
      this.schedule=p.schedule;this.emit();return;
    }
    if(!this.approved)return;
    if(p.kind==='push-key'){this.pushKey=safe(p.key,200);this.pushStatus='available';}
    else if(p.kind==='push-enabled'){this.pushStatus='enabled';}
    else if(p.kind==='message'&&canChat(this.role,p.message?.channel)){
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
    this.persist();this.onLog('message',message.channel+' / '+message.from);
    this.notifyPush(message,[...this.approvedDevices.values()].filter(d=>d.role!==message.from&&canChat(d.role,message.channel)));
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
      this.relay(packet('ack',{id,role:this.role}),groups[m.channel]);this.persist();this.emit();
    }else this.sendHost(packet('ack',{id}));
  }
  announce(text,target='all',urgent=false){
    text=safe(text);if(this.role!=='operator'||!text)return;
    const recipients=this.devices.filter(d=>d.status==='approved'&&d.role!=='Audience'&&(target==='all'||(target==='staff'&&['Diana','Carolina'].includes(d.role))||d.id===target));
    const registered=[...this.approvedDevices.values()].filter(d=>d.role!=='Audience'&&(target==='all'||(target==='staff'&&['Diana','Carolina'].includes(d.role))||recipients.some(r=>r.token===d.token)||target==='device:'+d.token));
    const announcement={id:newId(),from:'operator',text,time:Date.now(),urgent:!!urgent,requireAck:!!urgent,recipients:recipients.map(d=>d.id),recipientTokens:registered.map(d=>d.token),acks:[]};
    this.announcements.push(announcement);
    const {recipients:internal,recipientTokens:internalTokens,acks,...publicMessage}=announcement;
    for(const d of recipients)this.send(this.connections.get(d.id),packet('announcement',{announcement:publicMessage}));
    this.persist();this.notifyPush(announcement,registered);this.onLog('announcement',target.startsWith('device:')?'Selected registered device':target);this.emit();
  }
  signal(mood){return this.role==='Audience'&&this.sendHost(packet('signal',{mood}));}
  seen(id){
    if(this.role!=='operator')return;
    const s=this.signals.find(x=>x.id===id);if(!s||s.seen)return;s.seen=true;
    this.relay(packet('signal-seen',{id}),['Audience']);this.persist();this.onLog('signal-seen',s.mood);this.emit();
  }
  async enablePush(){
    if(this.role!=='operator'||!this.room)return;
    const room=this.room,secret=this.pushSecret;
    this.pushStatus='connecting';this.pushError='';this.emit();
    try{const r=await pushApi(room,secret,'setup');if(this.room!==room)return;
      this.pushKey=r.publicKey;this.pushStatus='ready';this.persist();
      this.relay(packet('push-key',{key:this.pushKey}),['Diana','Carolina','Guest']);this.emit();
    }catch(e){if(this.room===room){this.pushStatus='unavailable';this.pushError=String(e.message||e);this.emit();}}
  }
  async notifyPush(message,devices){
    if(this.role!=='operator'||!this.pushKey||!this.pushSecret)return;
    const subs=devices.map(d=>d.subscription).filter(validSubscription);if(!subs.length)return;
    const room=this.room,secret=this.pushSecret;
    try{for(let i=0;i<subs.length;i+=8){const r=await pushApi(room,secret,'notify',{subscriptions:subs.slice(i,i+8),urgent:message.urgent,id:message.id});if(this.room!==room)return;if(r.results.some(x=>!x.accepted)){this.pushError='One or more push providers declined the notification.';}else this.pushError='';this.emit()}}
    catch(e){if(this.room===room){this.pushError=String(e.message||e);this.emit();}}
  }
  registerPush(sub){return validSubscription(sub)&&this.sendHost(packet('push-subscription',{subscription:sub}));}
  unregisterPush(){this.pushStatus=this.pushKey?'available':'off';this.sendHost(packet('push-unsubscribe'));this.emit();}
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
  close(end=false){
    if(end&&this.role==='operator'){
      if(this.pushKey&&this.pushSecret)pushApi(this.room,this.pushSecret,'end').catch(()=>{});
      try{localStorage.removeItem(HOST_KEY)}catch{}
    }else if(this.role==='operator')this.persist();
    this.closed=true;this.approved=false;this.stopMedia();
    for(const c of this.outgoing.values())try{c.close();}catch{}
    for(const v of this.incoming.values())try{v.call.close();}catch{}
    this.outgoing.clear();this.incoming.clear();
    const peer=this.peer;this.peer=null;this.hostConn=null;
    this.connections.clear();this.devices=[];
    try{peer?.destroy();}catch{}
    this.state='idle';this.error='';this.role=null;this.room='';this.history=[];this.announcements=[];this.signals=[];this.schedule=null;this.label='';this.targets='all';this.pushKey='';this.pushSecret='';this.pushStatus='off';this.pushError='';this.approvedDevices.clear();this.expires=0;this.emit();
  }
}

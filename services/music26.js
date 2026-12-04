// Independent two-deck music transport. Inject time/audio in tests.
export const LIBRARIES = ['background','performance','theatre'];
export const libraryOf = f => LIBRARIES.includes(f.library) ? f.library : 'performance';
export function orderedTracks(files,library){
 return files.filter(f=>f.kind==='music'&&(!library||libraryOf(f)===library)).sort((a,b)=>
  (Number.isFinite(a.order)?a.order:0)-(Number.isFinite(b.order)?b.order:0) ||
  a.name.localeCompare(b.name,undefined,{numeric:true,sensitivity:'base'}) || a.id.localeCompare(b.id));
}
export function nextTrackId(queue,id,repeat=true,direction=1){
 const i=queue.findIndex(f=>f.id===id);
 if(!queue.length)return null;
 if(i<0)return queue[direction<0?queue.length-1:0].id;
 const n=i+direction;
 return queue[n]?.id ?? (repeat?queue[(n+queue.length)%queue.length].id:null);
}
export const clamp=(n,min,max,fallback=min)=>Number.isFinite(+n)?Math.max(min,Math.min(max,+n)):fallback;
export function readMusicPreferences(storage){
 const defaults={volume:.65,fade:2,repeat:true,sink:'default',sinkLabel:''};
 try{
  const x=JSON.parse(storage.getItem('npcc26-music-preferences')||'{}');
  return {volume:clamp(x.volume,0,1,.65),fade:clamp(x.fade,0,12,2),repeat:x.repeat!==false,
   sink:typeof x.sink==='string'&&x.sink?x.sink:'default',sinkLabel:typeof x.sinkLabel==='string'?x.sinkLabel:''};
 }catch{return defaults}
}
export class MusicTransport{
 constructor({makeAudio,makeUrl,revokeUrl,route,files,settings,now=()=>performance.now(),onLog=()=>{},onError=()=>{}}){
  Object.assign(this,{makeAudio,makeUrl,revokeUrl,route,files,settings,now,onLog,onError});
  this.active=null;this.outgoing=null;this.pending=null;this.transition=null;this.epoch=0;this.closed=false;this.autoBlocked=false;this.background=null;
 }
 dispose(d){
  if(!d||d.disposed)return;
  d.disposed=true;d.audio.pause();d.audio.removeEventListener('ended',d.ended);d.audio.removeEventListener('error',d.failed);
  d.audio.removeAttribute('src');d.audio.load();this.revokeUrl(d.url);
 }
 cancelPending(){this.epoch++;this.dispose(this.pending);this.pending=null;}
 clearOutgoing(){this.dispose(this.outgoing);this.outgoing=null;this.transition=null;}
 cancelTransition(){this.cancelPending();this.clearOutgoing();}
 remember(){
  const d=this.active;
  if(d?.mode==='background')this.background={id:d.id,position:d.audio.ended?0:d.audio.currentTime||0};
 }
 snapshot(){
  const d=this.active,a=d?.audio;
  return {id:d?.id??null,mode:d?.mode??null,paused:!a||a.paused||a.ended,position:a?.currentTime||0,
   duration:Number.isFinite(a?.duration)?a.duration:0,pending:!!this.pending,transition:this.transition?.kind??null,
   backgroundId:this.background?.id??null,backgroundPosition:this.background?.position??0};
 }
 async play(id,{mode='manual',seconds=this.settings().fade,position=0,automatic=false}={}){
  if(this.closed)return false;
  const f=this.files().find(x=>x.kind==='music'&&x.id===id);
  if(!f)return false;
  this.remember();
  this.cancelTransition();
  const token=this.epoch,old=this.active;
  this.autoBlocked=false;
  const audio=this.makeAudio(),url=this.makeUrl(f);
  const d={id,mode,audio,url,disposed:false};
  d.ended=()=>{if(this.active===d)this.tick()};
  d.failed=()=>{if(this.active===d){this.autoBlocked=true;this.onError(new Error('Audio playback failed: '+f.name));}};
  audio.addEventListener('ended',d.ended);audio.addEventListener('error',d.failed);
  this.pending=d;audio.preload='auto';audio.src=url;audio.volume=0;
  try{
   if(position>0)audio.currentTime=position;
   await this.route(audio);
   if(token!==this.epoch||this.closed){this.dispose(d);return false}
   await audio.play();
   if(token!==this.epoch||this.closed){this.dispose(d);return false}
   this.pending=null;this.active=d;
   if(mode==='background')this.background={id,position:audio.currentTime||0};
   const ms=clamp(seconds,0,12,2)*1000;
   const previous=old&&!old.audio.paused&&!old.audio.ended?old:null;
   if(old&&!previous)this.dispose(old);
   this.outgoing=previous;
   this.transition={kind:'in',start:this.now(),ms,oldVolume:previous?.audio.volume||0};
   this.onLog('music',f.name);
   this.tick();
   return true;
  }catch(e){
   this.dispose(d);
   if(token===this.epoch){
    this.pending=null;this.autoBlocked=automatic;
    if(old&&!old.audio.paused&&!old.audio.ended)old.audio.volume=this.settings().volume;
    this.onError(e);
   }
   return false;
  }
 }
 tick(){
  if(this.closed)return;
  const d=this.active,a=d?.audio,t=this.transition,volume=clamp(this.settings().volume,0,1,.65);
  if(t){
   const p=t.ms===0?1:Math.min(1,Math.max(0,(this.now()-t.start)/t.ms));
   if(t.kind==='in'){
    if(a)a.volume=volume*p;
    if(this.outgoing)this.outgoing.audio.volume=t.oldVolume*(1-p);
    if(p===1){this.clearOutgoing();if(a)a.volume=volume}
   }else{
    if(a)a.volume=t.activeVolume*(1-p);
    if(this.outgoing)this.outgoing.audio.volume=t.oldVolume*(1-p);
    if(p===1){if(a)a.pause();this.clearOutgoing();this.remember();this.onLog('music-fade','Fade out')}
   }
   return;
  }
  if(!d||this.pending)return;
  if(!a.paused&&!a.ended)a.volume=volume;
  if(d.mode!=='background'||this.autoBlocked||(!a.ended&&a.paused))return;
  const queue=orderedTracks(this.files(),'background');
  if(!queue.some(f=>f.id===d.id))return;
  const next=nextTrackId(queue,d.id,this.settings().repeat);
  if(!next)return;
  const remaining=a.duration-a.currentTime;
  // For very short recordings, limit overlap to half a track.
  const lead=Number.isFinite(a.duration)?Math.min(clamp(this.settings().fade,0,12,2),Math.max(0,a.duration/2)):0;
  if(a.ended||(lead>0&&Number.isFinite(remaining)&&remaining<=lead&&remaining>=0)){
   void this.play(next,{mode:'background',seconds:a.ended?0:Math.min(lead,remaining),automatic:true});
  }
 }
 fadeOut(seconds=this.settings().fade){
  this.cancelPending();
  if(!this.active){this.clearOutgoing();return}
  this.transition={kind:'out',start:this.now(),ms:clamp(seconds,0,12,2)*1000,
   activeVolume:this.active.audio.volume,oldVolume:this.outgoing?.audio.volume||0};
  this.tick();
 }
 pause(){
  this.cancelTransition();this.active?.audio.pause();this.remember();
 }
 stop(){
  this.pause();
  if(this.active){try{this.active.audio.currentTime=0}catch{}}
  this.remember();this.onLog('music-stop','Stopped');
 }
 resume(){
  const d=this.active;
  if(!d)return false;
  if(!d.audio.paused&&!d.audio.ended&&!this.transition)return true;
  return this.play(d.id,{mode:d.mode,position:d.audio.ended?0:d.audio.currentTime||0});
 }
 startBackground(resume=true){
  const q=orderedTracks(this.files(),'background');
  const saved=resume&&q.find(f=>f.id===this.background?.id);
  const id=saved?.id||q[0]?.id;
  if(!id)return false;
  return this.play(id,{mode:'background',position:saved?this.background.position:0});
 }
 advance(direction=1){
  const q=orderedTracks(this.files(),'background'),id=nextTrackId(q,this.active?.mode==='background'?this.active.id:this.background?.id,this.settings().repeat,direction);
  return id?this.play(id,{mode:'background'}):false;
 }
 seek(value){
  if(!this.active)return;
  this.cancelTransition();
  const a=this.active.audio;
  if(Number.isFinite(a.duration)){a.currentTime=clamp(value,0,a.duration);this.remember()}
 }
 remove(id){
  if(this.active?.id===id||this.outgoing?.id===id||this.pending?.id===id){
   this.cancelTransition();this.dispose(this.active);this.active=null;
  }
  if(this.background?.id===id)this.background=null;
 }
 close(){
  this.closed=true;this.cancelTransition();this.dispose(this.active);this.active=null;
 }
}

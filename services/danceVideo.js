// Audio-only MP4/MOV remuxer for ordinary, non-fragmented camera/export files.
// Reads just the movie metadata, then slices audio samples directly from the
// original Blob. Video resolution/frame rate do not affect decoded memory use.
export const MAX_DANCE_SOURCE_BYTES = 2 * 1024 ** 3;
export const MAX_DANCE_BYTES = 100 * 1024 ** 2;
const MAX_METADATA = 64 * 1024 ** 2;
const types = b => String.fromCharCode(...b);
const view = b => new DataView(b.buffer,b.byteOffset,b.byteLength);
const get32 = (b,p) => view(b).getUint32(p);
const get64 = (b,p) => {const n=Number(view(b).getBigUint64(p));if(!Number.isSafeInteger(n))throw Error('format');return n;};
function header(bytes,start,end){
  if(bytes.length<8)throw Error('format');
  let size=get32(bytes,0), head=8;const type=types(bytes.subarray(4,8));
  if(size===1){if(bytes.length<16)throw Error('format');size=get64(bytes,8);head=16;}
  else if(size===0)size=end-start;
  if(size<head||!Number.isSafeInteger(size)||start+size>end)throw Error('format');
  return {type,start,end:start+size,size,head};
}
function children(b,from=0,to=b.length){
  const out=[];for(let p=from;p<to;){const h=header(b.subarray(p,p+16),p,to);out.push(h);p=h.end;}return out;
}
function find(list,type){const box=list.find(b=>b.type===type);if(!box)throw Error('format');return box;}
const inner=(b,box)=>children(b,box.start+box.head,box.end);
const raw=(b,box)=>b.subarray(box.start,box.end);
function pack(type,parts){
  const size=8+parts.reduce((s,p)=>s+p.length,0);if(size>0xffffffff)throw Error('size');
  const b=new Uint8Array(size);view(b).setUint32(0,size);for(let i=0;i<4;i++)b[4+i]=type.charCodeAt(i);
  let p=8;for(const part of parts){b.set(part,p);p+=part.length;}return b;
}
function table(b,box,width){const p=box.start+box.head;if(p+8>box.end)throw Error('format');const count=get32(b,p+4);if(count>(box.end-p-8)/width)throw Error('format');return {count,p:p+8};}
const defaultFtyp=Uint8Array.of(0,0,0,24,102,116,121,112,105,115,111,109,0,0,2,0,105,115,111,109,109,112,52,49);
export const isMP4Source = file => /\.(mp4|mov|m4v|m4a|3gp|3g2|qt)$/i.test(file.name||'') || /\b(mp4|quicktime|3gpp|x-m4v)\b/i.test(file.type||'');
export const isVideoSource = file => /^video\//i.test(file.type||'') || /\.(mp4|mov|m4v|3gp|3g2|qt|webm|mkv|avi|mpeg|mpg)$/i.test(file.name||'');

export async function extractMP4Audio(file){
  if(!file.size||file.size>MAX_DANCE_SOURCE_BYTES)throw Error('source-size');
  const top=[];for(let p=0;p<file.size;){const h=header(new Uint8Array(await file.slice(p,p+16).arrayBuffer()),p,file.size);top.push(h);p=h.end;if(top.length>10000)throw Error('format');}
  if(top.some(x=>x.type==='moof'))throw Error('format');
  const moov=find(top,'moov');if(moov.size>MAX_METADATA)throw Error('format');
  const media=top.filter(x=>x.type==='mdat');if(!media.length)throw Error('format');
  const b=new Uint8Array(await file.slice(moov.start,moov.end).arrayBuffer());
  const root=children(b)[0], all=inner(b,root), mvhd=find(all,'mvhd');
  if(all.some(x=>x.type==='mvex'))throw Error('format');
  let track,mdia,minf,stbl,trakChildren,mdiaChildren,minfChildren,stblChildren;
  for(const t of all.filter(x=>x.type==='trak')){
    const tc=inner(b,t), m=tc.find(x=>x.type==='mdia');if(!m)continue;const mc=inner(b,m),handler=mc.find(x=>x.type==='hdlr');
    if(!handler||handler.start+handler.head+12>handler.end||types(b.subarray(handler.start+handler.head+8,handler.start+handler.head+12))!=='soun')continue;
    track=t;mdia=m;trakChildren=tc;mdiaChildren=mc;minf=find(mc,'minf');minfChildren=inner(b,minf);stbl=find(minfChildren,'stbl');stblChildren=inner(b,stbl);break;
  }
  if(!track)throw Error('no-audio');
  const offsets=stblChildren.find(x=>x.type==='stco'||x.type==='co64');if(!offsets)throw Error('format');
  const sz=find(stblChildren,'stsz'),sc=find(stblChildren,'stsc');
  const ot=table(b,offsets,offsets.type==='co64'?8:4),ct=table(b,sc,12);if(!ot.count||!ct.count)throw Error('format');
  const sp=sz.start+sz.head;if(sp+12>sz.end)throw Error('format');const fixed=get32(b,sp+4),sampleCount=get32(b,sp+8);
  if(!sampleCount||(!fixed&&sampleCount>(sz.end-sp-12)/4))throw Error('format');
  let sample=0,rule=0,total=0;const chunks=[];
  if(get32(b,ct.p)!==1)throw Error('format');
  for(let i=0;i<ot.count;i++){
    while(rule+1<ct.count&&get32(b,ct.p+(rule+1)*12)<=i+1)rule++;
    const count=get32(b,ct.p+rule*12+4);if(!count||count>sampleCount-sample)throw Error('format');
    let length=0;
    if(fixed)length=fixed*count;else for(let j=0;j<count;j++)length+=get32(b,sp+12+(sample+j)*4);
    sample+=count;const from=offsets.type==='co64'?get64(b,ot.p+8*i):get32(b,ot.p+4*i);
    if(!Number.isSafeInteger(length)||!Number.isSafeInteger(from+length)||!media.some(m=>from>=m.start+m.head&&from+length<=m.end))throw Error('format');
    total+=length;if(total>MAX_DANCE_BYTES)throw Error('size');chunks.push({from,length});
  }
  if(sample!==sampleCount||!total)throw Error('format');
  const ftop=top.find(x=>x.type==='ftyp');const ftyp=ftop&&ftop.size<=65536?new Uint8Array(await file.slice(ftop.start,ftop.end).arrayBuffer()):defaultFtyp;
  // Rebuild only the audio track, preserving sample descriptions, timing, and
  // edit lists. Rewrite chunk offsets to the new audio-only media-data box.
  const entries=new Uint8Array(8+4*chunks.length);view(entries).setUint32(4,chunks.length);
  const rebuild=()=>{
    const ns=pack('stbl',stblChildren.map(x=>x===offsets?pack('stco',[entries]):raw(b,x)));
    const nm=pack('minf',minfChildren.map(x=>x===stbl?ns:raw(b,x)));
    const nd=pack('mdia',mdiaChildren.map(x=>x===minf?nm:raw(b,x)));
    const nt=pack('trak',trakChildren.filter(x=>x.type!=='tref').map(x=>x===mdia?nd:raw(b,x)));
    return pack('moov',[raw(b,mvhd),nt]);
  };
  let metadata=rebuild(),cursor=ftyp.length+metadata.length+8;
  if(cursor+total>MAX_DANCE_BYTES)throw Error('size');
  for(let i=0;i<chunks.length;i++){view(entries).setUint32(8+4*i,cursor);cursor+=chunks[i].length;}
  metadata=rebuild();const mdat=new Uint8Array(8);view(mdat).setUint32(0,total+8);mdat.set([109,100,97,116],4);
  return new Blob([ftyp,metadata,mdat,...chunks.map(c=>file.slice(c.from,c.from+c.length))],{type:'audio/mp4'});
}

// Compatibility fallback: use the browser's decoded audio (never video frames)
// for smaller unsupported containers, writing ordinary 16-bit PCM WAV.
export function pcmWave(audio){
  const channels=Math.min(audio.numberOfChannels,2),frames=audio.length,rate=audio.sampleRate;
  const size=44+frames*channels*2;
  if(!channels||!frames||!Number.isFinite(rate)||size>MAX_DANCE_BYTES)throw Error('size');
  const out=new Uint8Array(size),v=view(out);const str=(offset,s)=>{for(let i=0;i<s.length;i++)out[offset+i]=s.charCodeAt(i);};
  str(0,'RIFF');v.setUint32(4,size-8,true);str(8,'WAVE');str(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,channels,true);v.setUint32(24,rate,true);v.setUint32(28,rate*channels*2,true);v.setUint16(32,channels*2,true);v.setUint16(34,16,true);str(36,'data');v.setUint32(40,size-44,true);
  const source=Array.from({length:channels},(_,i)=>audio.getChannelData(i));let p=44;
  for(let frame=0;frame<frames;frame++)for(const channel of source){const s=Math.max(-1,Math.min(1,channel[frame]||0));v.setInt16(p,Math.round(s*(s<0?32768:32767)),true);p+=2;}
  return new Blob([out],{type:'audio/wav'});
}

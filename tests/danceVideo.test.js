import {test} from 'node:test';
import assert from 'node:assert/strict';
import {extractMP4Audio,isMP4Source,isVideoSource,MAX_DANCE_SOURCE_BYTES,MAX_DANCE_BYTES,pcmWave} from '../services/danceVideo.js';
const B=(...values)=>Uint8Array.from(values),ascii=s=>B(...Array.from(s,c=>c.charCodeAt(0)));
const u32=(...values)=>{const a=new Uint8Array(values.length*4);values.forEach((v,i)=>new DataView(a.buffer).setUint32(i*4,v));return a;};
const merge=(...parts)=>{let a=new Uint8Array(parts.reduce((n,p)=>n+p.length,0)),p=0;for(let part of parts){a.set(part,p);p+=part.length;}return a;};
const box=(type,...parts)=>merge(u32(8+parts.reduce((n,p)=>n+p.length,0)),ascii(type),...parts);
function fixture({audio=true,broken=false,wide=false,large=false}={}){
 const ftyp=box('ftyp',ascii('isom'),u32(0),ascii('isom'));
 const track=(tag,body)=>box('trak',box('mdia',box('hdlr',u32(0,0),ascii(tag)),box('minf',box('stbl',...body))));
 // A sparse virtual 350 MB source whose only audio lives in 2 small chunks.
 const videoPadding=large?350*1024*1024:8,mediaLength=videoPadding+9;
 const start=ftyp.length+8;
 const first=start+videoPadding,second=first+5;
 const offsetTable=wide?box('co64',u32(0,2,0,first,0,broken?second+100:second)):box('stco',u32(0,2,first,broken?second+100:second));
 const metadata=box('moov',box('mvhd',u32(0)),track('vide',[]),...(audio?[track('soun',[box('stsc',u32(0,1,1,2,1)),box('stsz',u32(0,0,4,2,2,1,2)),offsetTable])]:[]));
 const mdatHeader=merge(u32(mediaLength+8),ascii('mdat'));
 const audioData=B(1,2,3,4,99,5,6,7,88);
 if(!large)return new Blob([ftyp,mdatHeader,new Uint8Array(videoPadding),audioData,metadata]);
 const metaOffset=start+mediaLength, total=metaOffset+metadata.length;
 const sections=[{start:0,bytes:merge(ftyp,mdatHeader)},{start:first,bytes:audioData},{start:metaOffset,bytes:metadata}];
 const reads=[];const virtual={size:total,slice(from,to){const length=Math.max(0,Math.min(to,total)-from);reads.push(length);assert.ok(length<1024*1024,'must not read full video');const a=new Uint8Array(length);for(let {start,bytes} of sections){const lo=Math.max(from,start),hi=Math.min(from+length,start+bytes.length);if(hi>lo)a.set(bytes.subarray(lo-start,hi-start),lo-from);}return new Blob([a]);}};
 return {virtual,reads};
}
for(const wide of [false,true])test(`remux ${wide?'64':'32'}-bit offsets without video`,async()=>{
 const {virtual,reads}=fixture({wide,large:true});const out=await extractMP4Audio(virtual);const data=new Uint8Array(await out.arrayBuffer());assert.equal(out.type,'audio/mp4');assert.ok(out.size<1024);assert.deepEqual([...data.slice(-7)],[1,2,3,4,5,6,7]);assert.ok(reads.reduce((a,b)=>a+b,0)<4096);const text=Buffer.from(data).toString('latin1');assert.ok(!text.includes('vide'));assert.ok(text.includes('soun'));const stco=text.indexOf('stco');const v=new DataView(data.buffer);assert.equal(v.getUint32(stco+12),data.length-7);assert.equal(v.getUint32(stco+16),data.length-3);
});
test('reject no-audio and missing sample data without reconstructing',async()=>{await assert.rejects(extractMP4Audio(fixture({audio:false})),/no-audio/);await assert.rejects(extractMP4Audio(fixture({broken:true})),/format/);});
test('accept large video independently of stored audio cap',()=>{assert.equal(MAX_DANCE_SOURCE_BYTES,2*1024**3);assert.equal(MAX_DANCE_BYTES,100*1024**2);assert.ok(isMP4Source({name:'dance.MOV'}));assert.ok(isVideoSource({name:'dance.mp4'}));assert.ok(!isVideoSource({name:'dance.m4a',type:'audio/mp4'}));});
test('PCM fallback contains only existing decoded samples',async()=>{const samples=new Float32Array([-1,0,1]);const out=pcmWave({numberOfChannels:1,length:3,sampleRate:48000,getChannelData:()=>samples});const b=new DataView(await out.arrayBuffer());assert.equal(out.size,50);assert.equal(out.type,'audio/wav');assert.equal(b.getUint32(40,true),6);assert.equal(b.getInt16(44,true),-32768);assert.equal(b.getInt16(46,true),0);assert.equal(b.getInt16(48,true),32767);});

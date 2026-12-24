import { MAX_DANCE_BYTES, MAX_DANCE_SOURCE_BYTES, isMP4Source, isVideoSource, extractMP4Audio, pcmWave } from './danceVideo.js';
import { waveform } from './opsAudio.js';

// Read and remux encoded audio without ever decoding video frames. A freshly
// muxed M4A is independent of the source MOV/MP4's video and QuickTime metadata.
// This also handles fragmented MP4/MOV and codecs outside the former parser.
async function mediaInput(blob){
  const m=await import('mediabunny');
  return {m,input:new m.Input({source:new m.BlobSource(blob,{useStreamReader:false,maxCacheSize:8*1024*1024}),formats:m.ALL_FORMATS})};
}
export async function audioInfo(blob){
  const {input}=await mediaInput(blob);
  try{const track=await input.getPrimaryAudioTrack();if(!track)throw Error('no-audio');const duration=await track.computeDuration();if(!Number.isFinite(duration)||duration<=0)throw Error('format');return {duration,codec:await track.getCodec()};}
  finally{input.dispose();}
}
export async function convertVideoAudio(file){
  const {m,input}=await mediaInput(file);
  try{
    const audio=await input.getPrimaryAudioTrack();if(!audio)throw Error('no-audio');
    const codec=await audio.getCodec();const duration=await audio.computeDuration();
    if(!Number.isFinite(duration)||duration<=0)throw Error('format');
    // AAC and MP3 are copied packet-for-packet into clean, universally useful
    // audio containers. For other codecs use PCM WAV if the browser can decode.
    let format,targetCodec,mime,copyMode;
    if(codec==='aac'){format=new m.Mp4OutputFormat();targetCodec='aac';mime='audio/mp4';copyMode='forced';}
    else if(codec==='mp3'){format=new m.Mp3OutputFormat();targetCodec='mp3';mime='audio/mpeg';copyMode='forced';}
    else if(codec==='opus'){format=new m.OggOutputFormat();targetCodec='opus';mime='audio/ogg';copyMode='forced';}
    else if(codec==='flac'){format=new m.FlacOutputFormat();targetCodec='flac';mime='audio/flac';copyMode='forced';}
    else{format=new m.WavOutputFormat();targetCodec='pcm-s16';mime='audio/wav';copyMode=codec===targetCodec?'forced':'preferred';const sampleRate=await audio.getSampleRate(),channels=Math.min(await audio.getNumberOfChannels(),2);if(duration*sampleRate*channels*2+44>MAX_DANCE_BYTES)throw Error('size');}
    const target=new m.BufferTarget();const output=new m.Output({format,target});
    const options={codec:targetCodec,...(mime==='audio/wav'&&copyMode!=='forced'?{numberOfChannels:Math.min(await audio.getNumberOfChannels(),2)}:{})};
    const conversion=await m.Conversion.init({input,output,tracks:'primary',video:{discard:true},audio:options,copy:{mode:copyMode},tags:{},showWarnings:false});
    if(!conversion.isValid)throw Error('video-format');await conversion.execute();
    const buffer=target.buffer;if(!buffer?.byteLength)throw Error('format');if(buffer.byteLength>MAX_DANCE_BYTES)throw Error('size');
    const blob=new Blob([buffer],{type:mime});return {blob,duration:(await audioInfo(blob)).duration};
  }finally{input.dispose();}
}
async function browserDecode(blob){
  const Ctx=typeof window!=='undefined'&&(window.AudioContext||window.webkitAudioContext);if(!Ctx)throw Error('decode-unavailable');
  let context;let timer;
  try{context=new Ctx();const bytes=await blob.arrayBuffer();return await Promise.race([context.decodeAudioData(bytes),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('decode-timeout')),7000);})]);}
  finally{clearTimeout(timer);try{const closing=context?.close();closing?.catch(()=>{});}catch{}}
}

// The waveform is optional enhancement. Safari sometimes rejects WebAudio
// decoding for perfectly playable media. Never make that failure block a
// valid, independently parsed audio file or its cloud upload.
export async function prepareDanceBlob(file,decode=browserDecode){
  if(!file.size||file.size>MAX_DANCE_SOURCE_BYTES)throw Error('source-size');
  const video=isVideoSource(file),mp4=isMP4Source(file);let blob=file,duration=0,decoded=null,needsAudioOnly=false;
  if(video||mp4){
    try{const result=await convertVideoAudio(file);blob=result.blob;duration=result.duration;}
    catch(e){
      if(e?.message==='size'||e?.message==='no-audio')throw e;
      try{if(!mp4)throw Error('not-mp4');blob=await extractMP4Audio(file);duration=(await audioInfo(blob)).duration;}
      catch(inner){if(inner?.message==='size'||inner?.message==='no-audio')throw inner;if(file.size>MAX_DANCE_BYTES)throw Error('video-format');blob=file;needsAudioOnly=video;}
    }
  }
  if(blob.size>MAX_DANCE_BYTES)throw Error('size');
  if(!duration&&!needsAudioOnly){try{duration=(await audioInfo(blob)).duration;}catch{}}
  try{decoded=await decode(blob);}catch{}
  if(needsAudioOnly){if(!decoded)throw Error('video-format');blob=pcmWave(decoded);}
  if(decoded&&Number.isFinite(decoded.duration)&&decoded.duration>0)duration=decoded.duration;
  if(!Number.isFinite(duration)||duration<=0)throw Error(video?'video-format':'format');
  const peaks=decoded?waveform(Array.from({length:Math.min(decoded.numberOfChannels,2)},(_,i)=>decoded.getChannelData(i)),96):Array(96).fill(0);
  // Materialize the final, small audio file once so iOS photo-provider File
  // handles are not needed during caching or background uploads.
  const bytes=await blob.arrayBuffer();if(!bytes.byteLength||bytes.byteLength>MAX_DANCE_BYTES)throw Error('size');
  const type=blob.type|| (mp4?'audio/mp4':'audio/mpeg');
  return {blob:new Blob([bytes],{type}),duration,peaks};
}

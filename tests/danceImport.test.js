import {test} from 'node:test';
import assert from 'node:assert/strict';
import {prepareDanceBlob,audioInfo} from '../services/danceImport.js';
import {pcmWave} from '../services/danceVideo.js';
const wav=()=>pcmWave({numberOfChannels:1,length:48000,sampleRate:48000,getChannelData:()=>new Float32Array(48000)});
const rejectDecode=async()=>{throw Error('WebAudio decoder unavailable');};
test('valid audio still imports when Safari-style waveform decoding fails',async()=>{
 const input=new File([wav()],'silence.wav',{type:'audio/wav'});const result=await prepareDanceBlob(input,rejectDecode);assert.equal(result.duration,1);assert.equal(result.blob.size,input.size);assert.equal(result.blob.type,'audio/wav');assert.equal(result.peaks.length,96);
});
test('video-path input is probed from its contents and remuxed even when WebAudio rejects',async()=>{
 const input=new File([wav()],'camera.mov',{type:'video/quicktime'});const result=await prepareDanceBlob(input,rejectDecode);assert.equal(result.blob.type,'audio/wav');assert.equal((await audioInfo(result.blob)).duration,1);assert.equal(result.peaks.length,96);
});
test('invalid media does not get uploaded just because the extension is audio',async()=>{
 const input=new File([new Uint8Array([0,1,2,3])],'invalid.m4a',{type:'audio/mp4'});await assert.rejects(prepareDanceBlob(input,rejectDecode),/format|no-audio/);
});

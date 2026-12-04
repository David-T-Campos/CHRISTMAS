import test from 'node:test';
import assert from 'node:assert/strict';
import {MusicTransport,orderedTracks,nextTrackId,libraryOf,readMusicPreferences} from '../services/music26.js';
const f=(id,library='background',order=0)=>({id,name:id,kind:'music',library,order});
class FakeAudio extends EventTarget{
 constructor(){super();this.paused=true;this.ended=false;this.currentTime=0;this.duration=100;this.volume=1;this.src='';this.released=false;}
 async play(){this.paused=false;this.ended=false}
 pause(){this.paused=true}
 removeAttribute(){this.src='';this.released=true}
 load(){}
 finish(){this.currentTime=this.duration;this.ended=true;this.paused=true;this.dispatchEvent(new Event('ended'))}
}
function setup(files=[f('a','background',1),f('b','background',2),f('p','performance'),f('t','theatre')]){
 let now=0;const audios=[],errors=[],released=[],logs=[],settings={volume:.8,fade:2,repeat:true};
 const m=new MusicTransport({makeAudio:()=>{const a=new FakeAudio();audios.push(a);return a},makeUrl:x=>'blob:'+x.id,revokeUrl:x=>released.push(x),route:async()=>{},files:()=>files,settings:()=>settings,now:()=>now,onLog:(...x)=>logs.push(x),onError:e=>errors.push(e)});
 const step=(ms=0)=>{now+=ms;m.tick()};
 const settle=async()=>{await Promise.resolve();await Promise.resolve();await Promise.resolve();await Promise.resolve()};
 return {m,settings,audios,errors,released,logs,step,settle,files};
}
test('legacy tracks stay manual and imported order is stable',()=>{
 const legacy={id:'old',name:'Old',kind:'music'};
 assert.equal(libraryOf(legacy),'performance');
 assert.deepEqual(orderedTracks([f('b','background',2),legacy,f('a','background',1)],'background').map(x=>x.id),['a','b']);
 assert.equal(nextTrackId([f('a'),f('b')],'b',true),'a');
 assert.equal(nextTrackId([f('a'),f('b')],'b',false),null);
 assert.equal(nextTrackId([f('a')],'a',true),'a');
});
test('background advances before ending, overlaps and wraps to first',async()=>{
 const {m,audios,step,settle,released}=setup();
 await m.startBackground();step(2000);assert.equal(audios[0].volume,.8);
 audios[0].currentTime=98;step();await settle();
 assert.equal(m.snapshot().id,'b');assert.equal(audios[0].paused,false);
 step(1000);assert.ok(Math.abs(audios[0].volume-.4)<1e-8);assert.ok(Math.abs(audios[1].volume-.4)<1e-8);
 step(1000);assert.equal(audios[0].paused,true);assert.ok(released.includes('blob:a'));
 audios[1].currentTime=98;step();await settle();step(2000);assert.equal(m.snapshot().id,'a');m.close();
});
test('single background file loops by overlapping two independent audio elements',async()=>{
 const {m,audios,step,settle}=setup([f('mix')]);await m.startBackground();step(2000);
 audios[0].currentTime=98;step();await settle();assert.equal(audios.length,2);
 assert.equal(m.snapshot().id,'mix');assert.equal(audios[0].paused,false);step(2000);assert.equal(audios[0].paused,true);m.close();
});
test('repeat off stops at the last track; zero fade uses ended event',async()=>{
 const {m,audios,step,settle,settings}=setup();settings.repeat=false;settings.fade=0;
 await m.startBackground();audios[0].finish();await settle();assert.equal(m.snapshot().id,'b');
 audios[1].finish();await settle();step(10000);assert.equal(audios.length,2);assert.equal(m.snapshot().paused,true);m.close();
});
test('manual performance interrupts background without auto-advance and resumes saved position',async()=>{
 const {m,audios,step,settle}=setup();await m.startBackground();step(2000);audios[0].currentTime=36;
 await m.play('p');step(2000);audios[1].finish();await settle();step(5000);
 assert.equal(m.snapshot().id,'p');assert.equal(audios.length,2);
 await m.startBackground(true);assert.equal(m.snapshot().id,'a');assert.equal(m.snapshot().position,36);m.close();
});
test('theatre cue never advances the background queue even if cue references a background file',async()=>{
 const {m,audios,step,settle}=setup();await m.play('a',{mode:'manual'});step(2000);
 audios[0].finish();await settle();step(5000);assert.equal(audios.length,1);m.close();
});
test('fade to silence during crossfade silences both decks; resume fades in',async()=>{
 const {m,audios,step,settle}=setup();await m.startBackground();step(2000);audios[0].currentTime=98;step();await settle();step(500);
 m.fadeOut();step(2000);assert.equal(audios.filter(a=>!a.paused).length,0);assert.equal(m.snapshot().paused,true);
 await m.resume();step(2000);assert.equal(m.snapshot().id,'b');assert.equal(audios[2].volume,.8);m.close();
});
test('stop cancels unresolved routing and cannot start playback after cancellation',async()=>{
 const {m,audios}=setup();let release; m.route=()=>new Promise(r=>release=r);
 const pending=m.startBackground();m.stop();release();assert.equal(await pending,false);
 assert.equal(audios[0].paused,true);assert.equal(audios[0].released,true);m.close();
});
test('new manual cue wins against unresolved automatic cue',async()=>{
 const {m,audios,step,settle}=setup();await m.startBackground();step(2000);let release;
 m.route=()=>new Promise(r=>release=r);audios[0].currentTime=98;step();
 const stale=release;m.route=async()=>{};await m.play('p');stale();await settle();step(2000);
 assert.equal(m.snapshot().id,'p');assert.equal(audios.filter(a=>!a.paused).length,1);m.close();
});
test('unavailable output fails without falling back or retrying automatic playback',async()=>{
 const {m,audios,step,settle,errors}=setup();await m.startBackground();step(2000);
 m.route=async()=>{throw Error('output disconnected')};audios[0].currentTime=98;step();await settle();
 assert.equal(errors.length,1);assert.equal(audios[1].paused,true);step(500);step(500);assert.equal(audios.length,2);m.close();
});
test('preferences clamp invalid numbers and retain selected output',()=>{
 const prefs=readMusicPreferences({getItem:()=>JSON.stringify({volume:2,fade:-1,repeat:false,sink:'speaker',sinkLabel:'Living room'})});
 assert.deepEqual(prefs,{volume:1,fade:0,repeat:false,sink:'speaker',sinkLabel:'Living room'});
 assert.equal(readMusicPreferences({getItem:()=>'{'}).fade,2);
});

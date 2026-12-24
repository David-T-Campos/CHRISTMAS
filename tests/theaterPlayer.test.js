import {test} from 'node:test';
import assert from 'node:assert/strict';
import {TheaterPlayer} from '../services/theaterPlayer.js';

class FakeAudio {
  paused=true; ended=false; currentTime=0; duration=50; error=null;
  play(){this.paused=false;return this.promise||Promise.resolve()}
  pause(){this.paused=true}
  removeAttribute(){} load(){}
}
class FakeParam {
  calls=[];
  cancelScheduledValues(...a){this.calls.push(['cancel',...a]);}
  setValueAtTime(...a){this.calls.push(['set',...a]);}
  linearRampToValueAtTime(...a){this.calls.push(['ramp',...a]);}
}
const node = () => ({connect(){},disconnect(){}});
class FakeContext {
  currentTime=0; state='running';destination={};
  createMediaElementSource(){return node()}
  createGain(){return {...node(),gain:new FakeParam()}}
  resume(){this.state='running';return Promise.resolve()}
  close(){return Promise.resolve()}
}
const setup = (factory=()=>new FakeAudio()) => {
  const ctx=new FakeContext(); const created=[];
  const transport=new TheaterPlayer([0,1,2].map(n=>({src:`/${n}.m4a`,duration:50})),{createContext:()=>ctx,createAudio:()=>{const a=factory();created.push(a);return a}});
  return {transport,ctx,created};
};

test('first play has no fade-in or scheduled fade-out',async()=>{
  const {transport:t}=setup();await t.play();assert.equal(t.snapshot().status,'playing');assert.equal(t.gainAt(t.active),1);assert.equal(t.active.gain.gain.calls.filter(x=>x[0]==='ramp').length,0);
});
test('manual Next while playing crossfades exactly two seconds',async()=>{
  const {transport:t,ctx,created}=setup();await t.play();const first=t.active;ctx.currentTime=12;await t.next();assert.equal(t.index,1);assert.deepEqual(first.ramp,{from:1,to:0,start:12,end:14});assert.deepEqual(t.active.ramp,{from:0,to:1,start:12,end:14});ctx.currentTime=13;assert.equal(t.gainAt(first),.5);assert.equal(t.gainAt(t.active),.5);ctx.currentTime=14;t.tick();assert.equal(created[0].paused,true);assert.equal(t.outgoing,null);assert.equal(t.gainAt(t.active),1);
});
test('natural end does not fade or autoplay',async()=>{
  const {transport:t,created}=setup();await t.play();t.active.audio.ended=true;t.active.audio.currentTime=50;t.tick();assert.equal(t.snapshot().status,'finished');assert.equal(t.index,0);assert.equal(created.length,1);assert.equal(t.active.gain.gain.calls.filter(x=>x[0]==='ramp').length,0);
});
test('manual next after natural ending fades in only',async()=>{
  const {transport:t,ctx}=setup();await t.play();const old=t.active;old.audio.ended=true;t.tick();ctx.currentTime=50;await t.next();assert.equal(t.outgoing,null);assert.equal(old.released,true);assert.deepEqual(t.active.ramp,{from:0,to:1,start:50,end:52});assert.equal(old.gain.gain.calls.filter(x=>x[0]==='ramp').length,0);
});
test('later natural ending stays finished and does not add fade-out',async()=>{
  const {transport:t,ctx,created}=setup();await t.play();await t.next();ctx.currentTime=3;t.tick();t.active.audio.ended=true;t.tick();assert.equal(t.index,1);assert.equal(t.snapshot().status,'finished');assert.equal(created.length,2);assert.equal(t.active.gain.gain.calls.filter(x=>x[0]==='ramp').length,1);
});
test('Stop cuts both tracks immediately and remains on selection',async()=>{
  const {transport:t,created}=setup();await t.play();await t.next();t.stop();assert.equal(t.index,1);assert.equal(t.snapshot().elapsed,0);assert.equal(t.snapshot().status,'stopped');assert.equal(created.every(a=>a.paused),true);assert.equal(t.outgoing,null);assert.equal(t.active,null);await t.play();assert.equal(t.gainAt(t.active),1);
});
test('restart returns to zero instantly, previous selects prior track',async()=>{
  const {transport:t}=setup();await t.play();await t.next();t.active.audio.currentTime=20;await t.restart();assert.equal(t.active.audio.currentTime,0);assert.equal(t.gainAt(t.active),1);await t.previous();assert.equal(t.index,0);assert.equal(await t.previous(),false);
});
test('final song cannot wrap or advance',async()=>{
  const {transport:t,created}=setup();await t.play();await t.next();await t.next();assert.equal(await t.next(),false);t.active.audio.ended=true;t.tick();assert.equal(t.index,2);assert.equal(t.snapshot().status,'finished');assert.equal(created.length,3);
});
test('stop cancels delayed playback, no ghost audio',async()=>{
  let finish;const {transport:t,created}=setup(()=>{const a=new FakeAudio();a.promise=new Promise(r=>finish=()=>{a.paused=false;r()});return a});const p=t.play();t.stop();finish();assert.equal(await p,false);assert.equal(created[0].paused,true);assert.equal(t.snapshot().status,'stopped');
});
test('prior track ending while next loads receives no fade-out',async()=>{
  let unblock;let number=0;const {transport:t,ctx}=setup(()=>{const a=new FakeAudio();if(number++===1)a.promise=new Promise(r=>unblock=r);return a});await t.play();const old=t.active;const p=t.next();old.audio.ended=true;ctx.currentTime=50;unblock();await p;assert.equal(old.gain.gain.calls.filter(x=>x[0]==='ramp').length,0);assert.equal(t.outgoing,null);assert.equal(t.active.ramp.end,52);
});
test('rapid skip disposes obsolete fades and starts only the desired cue',async()=>{
  const {transport:t,ctx,created}=setup();await t.play();await t.next();ctx.currentTime=1;await t.next();assert.equal(t.index,2);assert.equal(created[0].paused,true);assert.equal(t.outgoing.entry.index,1);assert.equal(t.outgoing.entry.ramp.from,.5);ctx.currentTime=3;t.tick();assert.equal(created[1].paused,true);assert.equal(created[2].paused,false);
});
test('failed next start keeps the prior song playing',async()=>{
  let n=0;const {transport:t}=setup(()=>{const a=new FakeAudio();if(n++===1)a.play=()=>Promise.reject(new Error('failed'));return a});await t.play();const old=t.active;assert.equal(await t.next(),false);assert.equal(t.active,old);assert.equal(t.index,0);assert.equal(t.snapshot().error,true);
});

test('chosen output is routed before playback and first cue stays full volume',async()=>{
  const {transport:t,ctx}=setup();const routed=[];ctx.setSinkId=async id=>{routed.push(id)};await t.configureOutput('living-room-speaker');assert.deepEqual(routed,['living-room-speaker']);await t.play();assert.equal(t.gainAt(t.active),1);assert.equal(t.active.gain.gain.calls.filter(x=>x[0]==='ramp').length,0);assert.equal(t.routedDevice,'living-room-speaker');
});
test('unavailable persisted output fails silently instead of playing on the wrong device',async()=>{
  const {transport:t,ctx,created}=setup();ctx.setSinkId=async()=>{throw new Error('device unavailable')};t.outputId='missing-speaker';assert.equal(await t.play(),false);assert.equal(t.snapshot().outputError,true);assert.ok(created.every(a=>a.paused));assert.equal(t.active,null);
});

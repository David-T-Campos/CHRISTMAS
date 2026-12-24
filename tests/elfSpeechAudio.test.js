import test from 'node:test';
import assert from 'node:assert/strict';
import {clampBoost,effectiveBoost,peakCurve,createElfSpeechAudio,NORMAL_BOOST_MAX,CLARITY_BOOST} from '../services/elfSpeechAudio.js';
test('normal boost retains the 800% limit; clarity is a separate 1000% mode',()=>{
  assert.equal(NORMAL_BOOST_MAX,8); assert.equal(CLARITY_BOOST,10);
  assert.equal(clampBoost(10),8); assert.equal(clampBoost(-2),0);assert.equal(clampBoost(NaN),1);
  assert.equal(effectiveBoost(6,false),6); assert.equal(effectiveBoost(6,true),10);assert.equal(effectiveBoost(6,false),6);
});
test('peak shaping is symmetric, bounded and linear at ordinary levels',()=>{
  const c=peakCurve();assert.equal(c[2048],0);
  for(let i=0;i<c.length;i++){assert.ok(Math.abs(c[i])<=.9);assert.ok(Math.abs(c[i]+c[c.length-1-i])<1e-6);if(i>0)assert.ok(c[i]>=c[i-1]);}
  assert.equal(c[3072],.5);
});
test('audio graph routes both modes through one output peak shaper while muting the unused branch',()=>{
  const param=()=>({value:0,cancelScheduledValues(){},setTargetAtTime(v){this.value=v;}});
  const node=type=>({type,connections:[],connect(n){this.connections.push(n);},disconnect(){this.connections=[];},gain:param(),frequency:param(),Q:param(),threshold:param(),knee:param(),ratio:param(),attack:param(),release:param()});
  const gain=[],filters=[],compressors=[],limiters=[],source=node('source'),ctx={currentTime:0,destination:node('destination'),createGain(){const n=node('gain');gain.push(n);return n;},createBiquadFilter(){const n=node('filter');filters.push(n);return n;},createDynamicsCompressor(){const n=node('comp');compressors.push(n);return n;},createWaveShaper(){const n=node('limit');limiters.push(n);return n;}};
  const graph=createElfSpeechAudio(ctx,source);
  graph.setMode(8,false,false);assert.equal(gain[0].gain.value,8);assert.equal(gain[1].gain.value,0);
  graph.setMode(8,true);assert.equal(gain[0].gain.value,0);assert.equal(gain[1].gain.value,10);
  assert.deepEqual(gain[0].connections,[limiters[0]]);assert.deepEqual(gain[1].connections,[compressors[0]]);assert.deepEqual(compressors[0].connections,[limiters[0]]);assert.deepEqual(limiters[0].connections,[ctx.destination]);
  graph.setMode(8,false);assert.equal(gain[0].gain.value,8);assert.equal(gain[1].gain.value,0);
  graph.disconnect();assert.equal(source.connections.length,0);
});

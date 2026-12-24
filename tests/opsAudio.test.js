import {test} from 'node:test';
import assert from 'node:assert/strict';
import {backAction,seekPosition,waveform,measure,calibratedGain} from '../services/opsAudio.js';
test('five second seeking clamps at beginning and end',()=>{assert.equal(seekPosition(3,-5,100),0);assert.equal(seekPosition(20,5,100),25);assert.equal(seekPosition(98,5,100),100);});
test('double left tap restarts but separate presses each seek back',()=>{const a=backAction(null,1000);assert.equal(a.restart,false);assert.equal(backAction(a.stamp,1200).restart,true);assert.equal(backAction(a.stamp,1400).restart,false);});
test('waveform uses actual peaks, including silence',()=>{const peaks=waveform([Float32Array.from([0,0,.25,.5,1,1,0,0])],4);assert.deepEqual(peaks,[0,.5,1,0]);});
test('mic metering uses RMS and peak',()=>{const m=measure(Float32Array.from([.5,-.5,.5,-.5]));assert.equal(m.rms,.5);assert.equal(m.peak,.5);});
test('calibration refuses silence',()=>{assert.equal(calibratedGain(Array(50).fill({rms:.001,peak:.003})),null);});
test('calibration adjusts gain and keeps sane limits',()=>{assert.equal(calibratedGain(Array(20).fill({rms:.05,peak:.2})),2.3);assert.equal(calibratedGain(Array(20).fill({rms:.008,peak:.04})),4);assert.ok(calibratedGain(Array(20).fill({rms:.5,peak:.95}))<.3);});

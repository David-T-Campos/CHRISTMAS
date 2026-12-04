import test from 'node:test';
import assert from 'node:assert/strict';
import {initialShow,applyShow,elapsed,canChat,channelsFor,unlock,groups,nextEvent,voiceTarget} from '../services/show26.js';
const start=(s,id,t)=>applyShow(s,{type:'start',id},t);
test('start, standby, resume, finish record actual active duration',()=>{
 let s=start(initialShow(),'arrival',1000);
 s=applyShow(s,{type:'standby'},3000);
 assert.equal(elapsed(s.events[0],8000),2000);
 s=applyShow(s,{type:'resume'},9000);
 s=applyShow(s,{type:'finish',id:'arrival'},12000);
 assert.equal(s.activeId,null);assert.equal(s.events[0].start,1000);assert.equal(s.events[0].end,12000);assert.equal(s.events[0].elapsed,5000);assert.equal(s.log.length,4);
});
test('reorder future activity leaves active identity unchanged',()=>{
 let s=start(initialShow(),'arrival',1000);
 s=applyShow(s,{type:'reorder',id:'act-02',before:'feast'},2000);
 assert.equal(s.activeId,'arrival');assert.equal(s.events[1].id,'act-02');
 assert.throws(()=>applyShow(s,{type:'reorder',id:'arrival',before:'feast'}));
});
test('only one active event; theatre prerequisite',()=>{
 let s=start(initialShow(),'arrival',1000);
 assert.throws(()=>start(s,'feast',2000));
 s=applyShow(s,{type:'finish',id:'arrival'},3000);
 assert.throws(()=>start(s,'gifts',4000));
 s=start(s,'theatre',5000);s=applyShow(s,{type:'finish',id:'theatre'},6000);
 assert.equal(start(s,'gifts',7000).activeId,'gifts');
});
test('postpone, skip, restore and insert preserve original IDs',()=>{
 let s=initialShow();const ids=s.events.map(e=>e.id);
 s=applyShow(s,{type:'skip',id:'karaoke'});s=applyShow(s,{type:'restore',id:'karaoke'});
 s=applyShow(s,{type:'postpone',id:'act-02'});
 s=applyShow(s,{type:'add',en:'Extra show',pt:'Espetáculo',time:'22:00'});
 assert.deepEqual(s.events.slice(0,ids.length).map(e=>e.id),ids);
 assert.equal(s.events.at(-1).en,'Extra show');
});
test('exact four chat channels, role boundaries and invalid prototype keys',()=>{
 assert.equal(Object.keys(groups).length,4);
 assert.deepEqual(channelsFor('Guest'),[]);assert.deepEqual(channelsFor('Audience'),[]);
 assert.equal(canChat('Diana','operator-carolina'),false);assert.equal(canChat('operator','diana-carolina'),false);
 assert.equal(canChat('Diana','diana-carolina'),true);assert.equal(canChat('Guest','all-staff'),false);
 assert.equal(canChat('Diana','toString'),false);
});
test('convenience PIN accepts exact configured input only',()=>{assert.equal(unlock('547700'),true);assert.equal(unlock('547701'),false);assert.equal(unlock(547700),false);});

test('postponement deprioritizes an activity; theatre remains required',()=>{
 let s=initialShow();s=applyShow(s,{type:'postpone',id:'arrival'});assert.equal(nextEvent(s).id,'feast');
 assert.throws(()=>applyShow(s,{type:'skip',id:'theatre'}));assert.throws(()=>start(s,'gifts',2000));
 s=start(s,'theatre',3000);s=applyShow(s,{type:'finish',id:'theatre'},4000);assert.equal(nextEvent(s).id,'gifts');assert.throws(()=>start(s,'feast',5000));
});
test('voice targets include approved staff only when staff is selected',()=>{
 const d={id:'d',role:'Diana',status:'approved'},c={id:'c',role:'Carolina',status:'approved'},g={id:'g',role:'Guest',status:'approved'},a={id:'a',role:'Audience',status:'approved'};
 assert.equal(voiceTarget('staff',d),true);assert.equal(voiceTarget('staff',c),true);assert.equal(voiceTarget('staff',g),false);assert.equal(voiceTarget('all',a),false);assert.equal(voiceTarget('d',c),false);assert.equal(voiceTarget('all',{...d,status:'pending'}),false);
});

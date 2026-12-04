import test from 'node:test';
import assert from 'node:assert/strict';
import {validSubscription,pushPayload} from '../services/pushValidation.js';
import {createHandler} from '../netlify/functions/event-push.mjs';
const room='npcc26-'+'a'.repeat(32),secret='b'.repeat(64),origin='https://npccp.netlify.app';
const sub={endpoint:'https://fcm.googleapis.com/fcm/send/example',keys:{p256dh:'A'.repeat(87),auth:'B'.repeat(22)}};
const fixture=()=>{const m=new Map(),sent=[];let time=1000;
const store={get:async k=>m.get(k)||null,setJSON:async(k,v)=>{if(!m.has(k))m.set(k,v)},delete:async k=>m.delete(k)};
const wp={generateVAPIDKeys:()=>({publicKey:'public',privateKey:'private'}),sendNotification:async(s,p,o)=>{sent.push({s,p,o});return {statusCode:201}}};
const handler=createHandler(()=>store,wp,()=>time);
const call=(b,from=origin)=>handler(new Request(origin+'/api/event-push',{method:'POST',headers:{'content-type':'application/json',origin:from},body:JSON.stringify({room,secret,...b})}));
return {call,sent,advance:()=>{time+=86400001}}};
test('only allow explicit HTTPS push service endpoints',()=>{
 assert.equal(validSubscription(sub),true);
 for(const endpoint of ['http://fcm.googleapis.com/x','https://fcm.googleapis.com.evil.test/x','https://127.0.0.1/x','https://evil.test/x','https://fcm.googleapis.com:444/x','https://u:p@fcm.googleapis.com/x'])assert.equal(validSubscription({...sub,endpoint}),false);
});
test('push session secrets isolate rooms; no private key returned',async()=>{
 const {call,sent}=fixture();let r=await call({action:'setup'});assert.equal(r.status,200);const j=await r.json();assert.equal(j.publicKey,'public');assert.equal(j.privateKey,undefined);
 r=await call({action:'notify',secret:'c'.repeat(64),subscriptions:[sub]});assert.equal(r.status,404);
 r=await call({action:'notify',subscriptions:[sub],urgent:true,id:'test',text:'PRIVATE'});assert.equal(r.status,200);assert.equal(sent.length,1);assert.equal(JSON.parse(sent[0].p).body,'Urgent event instruction. Open the staff portal.');assert.equal(sent[0].p.includes('PRIVATE'),false);
});
test('invalid origin, endpoint, expired and ended sessions are rejected',async()=>{
 const {call,advance,sent}=fixture();assert.equal((await call({action:'setup'},'https://evil.test')).status,403);
 await call({action:'setup'});assert.equal((await call({action:'notify',subscriptions:[{...sub,endpoint:'https://localhost/x'}]})).status,400);
 advance();assert.equal((await call({action:'notify',subscriptions:[sub]})).status,404);
 await call({action:'setup'});assert.equal((await call({action:'end'})).status,200);assert.equal((await call({action:'notify',subscriptions:[sub]})).status,404);assert.equal(sent.length,0);
});
test('duplicate subscriptions coalesce into one provider request',async()=>{
 const {call,sent}=fixture();await call({action:'setup'});assert.equal((await call({action:'notify',subscriptions:[sub,sub]})).status,200);assert.equal(sent.length,1);
});

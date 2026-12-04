import {createHash} from 'node:crypto';
import {getDeployStore} from '@netlify/blobs';
import webpush from 'web-push';
import {ROOM_PATTERN,SECRET_PATTERN,PUSH_WINDOW,validSubscription,pushPayload} from '../../services/pushValidation.js';
const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
export function createHandler(openStore=()=>getDeployStore({name:'npcc26-push-rooms',consistency:'strong'}),wp=webpush,now=()=>Date.now()){
 return async function(req){
  if(req.method==='GET')return json({service:'npcc26-push',version:1});
  if(req.method!=='POST')return json({error:'Method not allowed'},405);
  const origin=req.headers.get('origin');
  if(origin!==new URL(req.url).origin)return json({error:'Origin not allowed'},403);
  if(!req.headers.get('content-type')?.includes('application/json'))return json({error:'JSON required'},415);
  let b;
  try{const raw=await req.text();if(raw.length>25000)return json({error:'Request too large'},413);b=JSON.parse(raw)}catch{return json({error:'Invalid JSON'},400)}
  if(!b||!ROOM_PATTERN.test(b.room||'')||!SECRET_PATTERN.test(b.secret||''))return json({error:'Invalid session credentials'},400);
  const key=createHash('sha256').update(b.room+':'+b.secret).digest('hex');
  try{
   const store=openStore();
   let data=await store.get(key,{type:'json'});
   if(b.action==='setup'){
    if(data?.expires>now())return json({publicKey:data.publicKey,expires:data.expires});
    if(data)await store.delete(key);
    const keys=wp.generateVAPIDKeys();
    const candidate={...keys,expires:now()+PUSH_WINDOW};
    await store.setJSON(key,candidate,{onlyIfNew:true});
    data=await store.get(key,{type:'json'});
    if(!data)return json({error:'Unable to create push session'},503);
    return json({publicKey:data.publicKey,expires:data.expires});
   }
   if(!data||data.expires<=now()){if(data)await store.delete(key);return json({error:'Push session unavailable or expired'},404);}
   if(b.action==='end'){await store.delete(key);return json({ended:true})}
   if(b.action!=='notify'||!Array.isArray(b.subscriptions)||b.subscriptions.length<1||b.subscriptions.length>8||!b.subscriptions.every(validSubscription))return json({error:'Invalid notification request'},400);
   const payload=JSON.stringify(pushPayload(b.room,b.urgent,b.id));
   const seen=new Set(),subs=b.subscriptions.filter(s=>{if(seen.has(s.endpoint))return false;seen.add(s.endpoint);return true});
   const results=await Promise.all(subs.map(async s=>{
    try{const res=await wp.sendNotification({endpoint:s.endpoint,keys:{auth:s.keys.auth,p256dh:s.keys.p256dh}},payload,{TTL:180,urgency:b.urgent?'high':'normal',timeout:4500,contentEncoding:'aes128gcm',vapidDetails:{subject:'https://npccp.netlify.app',publicKey:data.publicKey,privateKey:data.privateKey}});return {accepted:true,status:res.statusCode};}
    catch(e){return {accepted:false,status:Number(e.statusCode)||0};}
   }));
   return json({results});
  }catch{return json({error:'Push service unavailable; live messaging remains available.'},503)}
 }
}
export default createHandler();
export const config={path:'/api/event-push',rateLimit:{action:'rate_limit',windowLimit:60,windowSize:60,aggregateBy:['ip','domain']}};

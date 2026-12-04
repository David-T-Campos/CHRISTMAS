export const ROOM_PATTERN=/^npcc26-[a-f0-9]{32}$/;
export const SECRET_PATTERN=/^[a-f0-9]{64}$/;
export const PUSH_WINDOW=86400000;
export function validSubscription(sub){
  if(!sub||typeof sub.endpoint!=='string'||sub.endpoint.length>2200||!sub.keys)return false;
  try{
    const u=new URL(sub.endpoint);
    const h=u.hostname.toLowerCase();
    const allowed=h==='fcm.googleapis.com'||h==='updates.push.services.mozilla.com'||h==='web.push.apple.com'||h.endsWith('.push.apple.com')||h==='wns.notify.windows.com'||h.endsWith('.notify.windows.com');
    if(u.protocol!=='https:'||u.port||u.username||u.password||!allowed||u.hash)return false;
    return /^[A-Za-z0-9_-]{80,100}$/.test(sub.keys.p256dh)&&/^[A-Za-z0-9_-]{20,30}$/.test(sub.keys.auth);
  }catch{return false;}
}
export const pushPayload=(room,urgent,id)=>({room,urgent:!!urgent,id:String(id||'notice').replace(/[^a-zA-Z0-9_-]/g,'').slice(0,70),body:urgent?'Urgent event instruction. Open the staff portal.':'New event instruction. Open the staff portal.'});

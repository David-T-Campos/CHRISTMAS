import {validSubscription} from './pushValidation.js';
const KEY='npcc26-push-key';
const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
export const createSecret=()=>hex(crypto.getRandomValues(new Uint8Array(32)));
export async function pushApi(room,secret,action,fields={}){
 const r=await fetch('/api/event-push',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify({room,secret,action,...fields})});
 let data;try{data=await r.json()}catch{throw Error('Push backend is not available.')}
 if(!r.ok)throw Error(data.error||'Push request failed');
 return data;
}
const decodeKey=k=>Uint8Array.from(atob(k.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(k.length/4)*4,'=')),x=>x.charCodeAt(0));
export async function subscribePush(publicKey){
 if(!('serviceWorker' in navigator)||!('PushManager' in window))throw Error('Background notifications unavailable. On iOS, add the website to Home Screen and reopen it.');
 if(!publicKey)throw Error('The operator has not enabled background notifications yet.');
 const reg=await navigator.serviceWorker.ready;
 let s=await reg.pushManager.getSubscription();
 if(s&&localStorage.getItem(KEY)!==publicKey){await s.unsubscribe();s=null;}
 if(!s)s=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:decodeKey(publicKey)});
 const sub=s.toJSON();if(!validSubscription(sub))throw Error('This browser push service is not supported.');
 localStorage.setItem(KEY,publicKey);return sub;
}
export async function unsubscribePush(){
 if(!('serviceWorker' in navigator))return;
 const reg=await navigator.serviceWorker.getRegistration();
 const sub=await reg?.pushManager?.getSubscription();if(sub)await sub.unsubscribe();
 localStorage.removeItem(KEY);
}

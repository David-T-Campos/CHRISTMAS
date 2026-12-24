import { Bytes, doc, getDoc, getDocFromServer, onSnapshot, runTransaction, serverTimestamp, setDoc, writeBatch } from 'firebase/firestore';
import { db } from './firebase';
import { MAX_DANCE_BYTES } from './danceVideo';
import { prepareDanceBlob } from './danceImport';
export { MAX_DANCE_BYTES, MAX_DANCE_SOURCE_BYTES, isVideoSource } from './danceVideo';

// The original Firebase project has Firestore but no configured Cloud Storage
// bucket. Keep each binary part comfortably below Firestore's document limit.
// Videos are remuxed locally; only audio is cached/synced to Firestore.
const PART=384*1024;
export type DanceTrack={id:string;label:string;mime:string;size:number;duration:number;peaks:number[];parts:number;createdAt:number;checksum?:string};
export type CachedDance={track:DanceTrack;blob:Blob;synced:boolean};
const indexDoc=doc(db,'state','dance_music_library');
const partDoc=(id:string,n:number)=>doc(db,'state',`dance_audio_${id}_${n}`);
const cacheName='npcc26-dance-audio';
let cachePromise:Promise<IDBDatabase>|null=null;
function openCache() {
  if(!cachePromise)cachePromise=new Promise((resolve,reject)=>{
    const req=indexedDB.open(cacheName,1);
    req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains('songs'))req.result.createObjectStore('songs',{keyPath:'track.id'});};
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>{cachePromise=null;reject(req.error);};
  });
  return cachePromise;
}
async function cacheRead<T>(operation:(store:IDBObjectStore)=>IDBRequest<T>):Promise<T> {
  const cache=await openCache();
  return new Promise((resolve,reject)=>{const tx=cache.transaction('songs','readonly');const request=operation(tx.objectStore('songs'));request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
}
export async function saveDance(record:CachedDance){
  const cache=await openCache();
  return new Promise<void>((resolve,reject)=>{const tx=cache.transaction('songs','readwrite');tx.objectStore('songs').put(record);tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});
}
export const getCachedDance=(id:string)=>cacheRead<CachedDance|undefined>(s=>s.get(id));
export const listCachedDance=()=>cacheRead<CachedDance[]>(s=>s.getAll());
async function checksum(blob:Blob):Promise<string>{
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()))].map(x=>x.toString(16).padStart(2,'0')).join('');
}
export async function inspectDance(file:File,label:string):Promise<{track:DanceTrack;blob:Blob}>{
  const trimmed=label.trim();if(!trimmed||trimmed.length>100)throw new Error('label');
  const {blob,duration,peaks}=await prepareDanceBlob(file);
  const track={id:crypto.randomUUID().replace(/-/g,''),label:trimmed,mime:blob.type,size:blob.size,duration,peaks,parts:Math.ceil(blob.size/PART),createdAt:Date.now(),checksum:await checksum(blob)};
  return {track,blob};
}
function validTracks(value:any):DanceTrack[]{return Array.isArray(value)?value.filter(t=>t&&/^[a-zA-Z0-9]{16,64}$/.test(t.id)&&typeof t.label==='string'&&Number.isFinite(t.duration)&&t.duration>0&&Number.isFinite(t.size)&&t.size>0&&t.size<=MAX_DANCE_BYTES&&Number.isInteger(t.parts)&&t.parts===Math.ceil(t.size/PART)&&Array.isArray(t.peaks)&&t.peaks.length===96):[];}
export function watchDanceLibrary(onTracks:(tracks:DanceTrack[],online:boolean)=>void,onError:()=>void){
  return onSnapshot(indexDoc,{includeMetadataChanges:true},snap=>onTracks(validTracks(snap.data()?.tracks),!snap.metadata.fromCache&&!snap.metadata.hasPendingWrites),onError);
}
export async function uploadDance(track:DanceTrack,blob:Blob,progress:(percent:number)=>void=()=>{}){
  if(blob.size!==track.size||blob.size>MAX_DANCE_BYTES)throw new Error('size');
  if(track.checksum&&await checksum(blob)!==track.checksum)throw new Error('checksum');
  // Reusing the same deterministic document IDs makes interrupted uploads retryable.
  for(let i=0;i<track.parts;i+=4){
    const batch=writeBatch(db);
    for(let n=i;n<Math.min(i+4,track.parts);n++){
      const data=new Uint8Array(await blob.slice(n*PART,(n+1)*PART).arrayBuffer());
      batch.set(partDoc(track.id,n),{data:Bytes.fromUint8Array(data),index:n,trackId:track.id});
    }
    await batch.commit();progress(Math.round(Math.min(i+4,track.parts)*95/track.parts));
  }
  // The song is visible to other devices only once all audio parts are committed.
  await runTransaction(db,async tx=>{
    const snapshot=await tx.get(indexDoc);const old=validTracks(snapshot.data()?.tracks);
    tx.set(indexDoc,{tracks:[...old.filter(x=>x.id!==track.id),track].sort((a,b)=>a.createdAt-b.createdAt),updatedAt:serverTimestamp()});
  });
  // The committed index is additionally read from the server, not a local
  // optimistic cache, before the upload is reported as complete.
  const confirmed=await getDocFromServer(indexDoc);if(!validTracks(confirmed.data()?.tracks).some(x=>x.id===track.id&&x.size===track.size))throw new Error('sync');
  try{await saveDance({track,blob,synced:true});}catch{}
  progress(100);
}
export async function loadDance(track:DanceTrack):Promise<Blob>{
  try{const local=await getCachedDance(track.id);if(local?.blob?.size===track.size&&(!track.checksum||await checksum(local.blob)===track.checksum))return local.blob;}catch{}
  const parts:Uint8Array[]=[];
  for(let i=0;i<track.parts;i+=6){
    const group=await Promise.all(Array.from({length:Math.min(6,track.parts-i)},(_,n)=>getDoc(partDoc(track.id,i+n))));
    for(const snap of group){const data=snap.data()?.data;if(!data||typeof data.toUint8Array!=='function')throw new Error('part missing');parts.push(data.toUint8Array());}
  }
  const blob=new Blob(parts as BlobPart[],{type:track.mime});if(blob.size!==track.size)throw new Error('size mismatch');if(track.checksum&&await checksum(blob)!==track.checksum)throw new Error('checksum');
  try{await saveDance({track,blob,synced:true});}catch{}
  return blob;
}
export async function removeDance(track:DanceTrack){
  await runTransaction(db,async tx=>{const snap=await tx.get(indexDoc);tx.set(indexDoc,{tracks:validTracks(snap.data()?.tracks).filter(x=>x.id!==track.id),updatedAt:serverTimestamp()});});
  // Remove binary parts after removing the library entry (bounded batch size).
  for(let i=0;i<track.parts;i+=20){const batch=writeBatch(db);for(let n=i;n<Math.min(i+20,track.parts);n++)batch.delete(partDoc(track.id,n));await batch.commit();}
  try{const cache=await openCache();await new Promise<void>((resolve,reject)=>{const tx=cache.transaction('songs','readwrite');tx.objectStore('songs').delete(track.id);tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);});}catch{}
}
export function announceDanceState(track:DanceTrack|null,state:string,position:number,sessionId:string){
  void setDoc(doc(db,'state','dance_music_playback'),{sessionId,trackId:track?.id||'',label:track?.label||'',state,position,updatedAt:serverTimestamp()}).catch(()=>{});
}

import {doc,onSnapshot,runTransaction,serverTimestamp,setDoc} from 'firebase/firestore';
import {db} from './firebase';
const stateDoc=doc(db,'state','pa_announcement');
export const PA_RECORDING='/pa/announcement.m4a';
export const PA_OUTPUT_KEY='npcc26_pa_output';
export type PAState={sessionId:string;mode:string;state:string;gain:number|null;updatedAt?:{toMillis():number}};
export const watchPA=(observe:(state:PAState|null,connected:boolean)=>void,onError:()=>void)=>onSnapshot(stateDoc,{includeMetadataChanges:true},snap=>observe(snap.exists()?snap.data() as PAState:null,!snap.metadata.fromCache),onError);
export function publishPA(sessionId:string,mode:string,state:string,gain:number|null=null){
  void setDoc(stateDoc,{sessionId,mode,state,gain,updatedAt:serverTimestamp()}).catch(()=>{});
}
export function clearPA(sessionId:string){
  void runTransaction(db,async tx=>{const snap=await tx.get(stateDoc);if(snap.exists()&&snap.data().sessionId===sessionId)tx.set(stateDoc,{sessionId,mode:'none',state:'idle',gain:null,updatedAt:serverTimestamp()});}).catch(()=>{});
}
export function newAudioContext():AudioContext{
  const Ctx=window.AudioContext||(window as any).webkitAudioContext;if(!Ctx)throw new Error('Audio unavailable');return new Ctx();
}
export function micConstraints(device:string):MediaStreamConstraints{
  return {audio:{...(device&&device!=='default'?{deviceId:{exact:device}}:{}),echoCancellation:true,noiseSuppression:true,autoGainControl:false},video:false};
}
export async function routeContext(ctx:AudioContext,device:string){
  if(device&&device!=='default'){
    const sink=(ctx as any).setSinkId;
    if(typeof sink!=='function')throw new Error('speaker');
    try{await sink.call(ctx,device);}catch{throw new Error('speaker');}
  }
}
export async function routeElement(audio:HTMLAudioElement,device:string){
  const sink=(audio as any).setSinkId;
  if(!device||device==='default'){
    if(typeof sink==='function'&&(audio as any).sinkId)await sink.call(audio,'');
    return;
  }
  if(typeof sink!=='function')throw new Error('speaker');
  try{await sink.call(audio,device);}catch{throw new Error('speaker');}
}

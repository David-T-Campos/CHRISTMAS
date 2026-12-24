import React,{useEffect,useState} from 'react';
import { Headphones, Loader2, RefreshCw, CheckCircle2 } from 'lucide-react';
import {useLanguage} from '../contexts/LanguageContext';
export const DANCE_OUTPUT='npcc26_dance_output';
export const THEATER_OUTPUT='npcc26_theater_output';
export const PA_OUTPUT='npcc26_pa_output';
export const supportsMediaOutput=()=>typeof (HTMLMediaElement.prototype as any).setSinkId==='function';
export const supportsContextOutput=()=>typeof (window.AudioContext||(window as any).webkitAudioContext)?.prototype?.setSinkId==='function';
export const savedOutput=(key:string)=>localStorage.getItem(key)||'default';
export const outputConfirmed=(key:string)=>localStorage.getItem(`${key}_confirmed`)==='true';
export const savedOutputLabel=(key:string)=>localStorage.getItem(`${key}_label`)||'';
export const rememberOutput=(key:string,id:string,label:string)=>{localStorage.setItem(key,id);localStorage.setItem(`${key}_label`,label);localStorage.setItem(`${key}_confirmed`,'true');};
type Choice={id:string;label:string};
const AudioOutputPicker:React.FC<{storageKey:string;supported:boolean;tone?:'gold'|'green'|'blue';onConfirm:(id:string)=>void|Promise<void>;onCancel?:()=>void}>=({storageKey,supported,tone='gold',onConfirm,onCancel})=>{
  const {language}=useLanguage();const pt=language==='pt';const T=(en:string,port:string)=>pt?port:en;
  const [choices,setChoices]=useState<Choice[]>([]),[value,setValue]=useState(supported?savedOutput(storageKey):'default'),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const refresh=async(probe=false)=>{
    setBusy(true);setError('');let stream:MediaStream|null=null;
    try{
      if(!navigator.mediaDevices?.enumerateDevices)return;
      if(probe){
        const select=(navigator.mediaDevices as any).selectAudioOutput;
        if(typeof select==='function'){
          const d=await select.call(navigator.mediaDevices);if(d?.deviceId){setChoices(old=>[...old.filter(x=>x.id!==d.deviceId),{id:d.deviceId,label:d.label||T('Selected speaker','Altifalante selecionado')}]);setValue(d.deviceId);return;}
        }
        // Chromium may need microphone permission to reveal output device names.
        // This brief probe is never connected to any speaker.
        stream=await navigator.mediaDevices.getUserMedia({audio:true,video:false});
      }
      const devices=(await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==='audiooutput'&&d.deviceId&&d.deviceId!=='default');
      const found=devices.map((d,i)=>({id:d.deviceId,label:d.label||`${T('Speaker','Altifalante')} ${i+1}`}));
      setChoices(found);if(value!=='default'&&!found.some(x=>x.id===value))setValue('default');
    }catch{setError(T('Could not list speakers. You can still select the system default.','Não foi possível listar os altifalantes. Podes usar a saída padrão.'));}
    finally{stream?.getTracks().forEach(t=>t.stop());setBusy(false);}
  };
  useEffect(()=>{if(supported)void refresh();},[supported]);
  const confirm=async()=>{setBusy(true);setError('');const id=supported?value:'default';try{await onConfirm(id);rememberOutput(storageKey,id,id==='default'?T('System default','Padrão do sistema'):choices.find(x=>x.id===id)?.label||T('Selected speaker','Altifalante selecionado'));}catch{setError(T('This output could not be opened. Select another speaker or system default.','Não foi possível abrir esta saída. Seleciona outro altifalante ou a saída padrão.'));}finally{setBusy(false);}};
  const palette=tone==='green'?{border:'border-green-500/30',heading:'text-green-100',action:'text-green-300/80'}:tone==='blue'?{border:'border-blue-500/30',heading:'text-blue-100',action:'text-blue-300/80'}:{border:'border-yellow-500/25',heading:'text-yellow-100',action:'text-yellow-300/80'};
  return <div className={`rounded-xl bg-black/35 border ${palette.border} p-3 flex flex-col gap-3`}>
    <h3 className={`${palette.heading} flex gap-2 items-center text-sm font-bold`}><Headphones className="w-4 h-4"/>{T('Select audio output','Seleciona a saída de áudio')}</h3>
    <label className="text-xs text-white/60">{T('Speaker / output device','Altifalante / dispositivo de saída')}<select aria-label={T('Output device','Dispositivo de saída')} disabled={busy} value={value} onChange={e=>setValue(e.target.value)} className="block w-full mt-1 bg-black border border-white/15 rounded-lg p-2.5 text-white text-sm"><option value="default">{T('System default','Padrão do sistema')}</option>{supported&&choices.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
    {!supported?<p className="text-[11px] text-white/50">{T('This browser uses your system output. Select the speaker in Windows settings or iPad Control Center, then confirm.','Este navegador usa a saída do sistema. Seleciona o altifalante no Windows ou no Centro de Controlo do iPad e confirma.')}</p>:<button type="button" disabled={busy} onClick={()=>void refresh(true)} className={`text-xs ${palette.action} flex items-center gap-1 self-start disabled:opacity-40`}><RefreshCw className="w-3.5 h-3.5"/>{T('Find connected speakers','Procurar altifalantes ligados')}</button>}
    <div className="flex gap-2">{onCancel&&<button type="button" onClick={onCancel} disabled={busy} className="rounded-lg border border-white/10 px-3 text-xs text-white/60">{T('Cancel','Cancelar')}</button>}<button type="button" disabled={busy} onClick={()=>void confirm()} className={`flex-1 rounded-lg min-h-[44px] border flex items-center justify-center gap-2 font-bold text-sm disabled:opacity-40 ${tone==='blue'?'bg-blue-600/75 border-blue-500/40 text-white':'bg-green-900/50 border-green-500/30 text-green-200'}`}>{busy?<Loader2 className="w-4 h-4 animate-spin"/>:<CheckCircle2 className="w-4 h-4"/>}{T('Confirm output','Confirmar saída')}</button></div>
    {error&&<p role="alert" className="text-xs text-red-300">{error}</p>}
  </div>;
};
export default AudioOutputPicker;

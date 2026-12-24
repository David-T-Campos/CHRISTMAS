import React,{useEffect,useRef,useState} from 'react';
import { ArrowLeft, Mic, MicOff, Radio, Volume2, Play, Square, Loader2, CheckCircle2 } from 'lucide-react';
import {useLanguage} from '../contexts/LanguageContext';
import AudioOutputPicker,{outputConfirmed,savedOutputLabel,supportsContextOutput,supportsMediaOutput} from './AudioOutputPicker';
import { calibratedGain, measure,clamp,PA_MIN_GAIN,PA_MAX_GAIN } from '../services/opsAudio';
import { clearPA,micConstraints,newAudioContext,PA_OUTPUT_KEY,PA_RECORDING,publishPA,routeContext,routeElement,watchPA,type PAState } from '../services/paMedia';
type Phase='choose'|'input'|'calibrate'|'live'|'recorded';
const button='min-h-[44px] rounded-lg border border-white/10 bg-black/40 hover:bg-white/10 transition-all flex items-center justify-center gap-2 font-bold text-sm disabled:opacity-40 disabled:cursor-not-allowed touch-manipulation';
const PAConsole:React.FC=()=>{
  const {language}=useLanguage();const pt=language==='pt';const T=(en:string,port:string)=>pt?port:en;
  const [phase,setPhase]=useState<Phase>('choose'),[inputs,setInputs]=useState<MediaDeviceInfo[]>([]),[input,setInput]=useState('default'),[output,setOutput]=useState(()=>localStorage.getItem(PA_OUTPUT_KEY)||'default');
  const [outputSetup,setOutputSetup]=useState(()=>!outputConfirmed(PA_OUTPUT_KEY));
  const [processingWarning,setProcessingWarning]=useState(false);
  const [gain,setGain]=useState<number|null>(null),[meter,setMeter]=useState(0),[remaining,setRemaining]=useState(5),[busy,setBusy]=useState(false),[active,setActive]=useState(false),[error,setError]=useState(''),[online,setOnline]=useState(false),[remote,setRemote]=useState<PAState|null>(null),[recordTime,setRecordTime]=useState(0),[recordDuration,setRecordDuration]=useState(19.75);
  const ctx=useRef<AudioContext|null>(null),stream=useRef<MediaStream|null>(null),timer=useRef<number|undefined>(undefined),gen=useRef(0),recording=useRef<HTMLAudioElement|null>(null),session=useRef(crypto.randomUUID()),mounted=useRef(false),hasPublished=useRef(false);
  const gainNode=useRef<GainNode|null>(null),gainValue=useRef<number|null>(null),gainSync=useRef<number|undefined>(undefined);
  const canRoute=supportsContextOutput()&&supportsMediaOutput();
  const status=(mode:string,state:string,nextGain:number|null=null)=>{hasPublished.current=true;publishPA(session.current,mode,state,nextGain);};
  const stopGraph=()=>{gen.current++;gainNode.current=null;window.clearTimeout(gainSync.current);window.clearInterval(timer.current);timer.current=undefined;const s=stream.current;stream.current=null;s?.getTracks().forEach(t=>t.stop());const c=ctx.current;ctx.current=null;if(c)void c.close().catch(()=>{});};
  const stopRecord=()=>{const a=recording.current;if(a){a.pause();try{a.currentTime=0;}catch{}}};
  const stopAll=()=>{stopGraph();stopRecord();setActive(false);setBusy(false);setMeter(0);setRecordTime(0);};
  useEffect(()=>{
    mounted.current=true;let live=true;const stop=watchPA((s,connected)=>{if(live){setRemote(s);setOnline(connected);}},()=>{if(live)setOnline(false);});
    const audio=new Audio(PA_RECORDING);audio.preload='auto';audio.loop=false;recording.current=audio;
    audio.ontimeupdate=()=>setRecordTime(audio.currentTime);
    audio.onloadedmetadata=()=>{if(Number.isFinite(audio.duration))setRecordDuration(audio.duration);};
    audio.onended=()=>{if(!mounted.current)return;setBusy(false);setActive(false);status('recorded','finished');};
    audio.onerror=()=>{if(mounted.current){setError('record');setActive(false);setBusy(false);if(hasPublished.current)status('recorded','error');}};
    return()=>{live=false;mounted.current=false;stop();stopGraph();audio.ontimeupdate=audio.onloadedmetadata=audio.onended=audio.onerror=null;audio.pause();audio.removeAttribute('src');audio.load();recording.current=null;if(hasPublished.current)clearPA(session.current);};
  },[]);
  const back=()=>{stopAll();setPhase('choose');setError('');if(hasPublished.current)clearPA(session.current);};
  const chooseLive=async()=>{
    stopAll();setPhase('input');setError('');setProcessingWarning(false);setGain(null);gainValue.current=null;setBusy(true);const token=gen.current;
    let probe:MediaStream|null=null;
    try{
      if(!navigator.mediaDevices?.getUserMedia)throw new Error('microphone');
      // Permission makes meaningful device labels available; the probe never plays audio.
      probe=await navigator.mediaDevices.getUserMedia(micConstraints('default'));
      if(token!==gen.current||!mounted.current)return;
      const devices=await navigator.mediaDevices.enumerateDevices();
      if(token!==gen.current||!mounted.current)return;
      const ins=devices.filter(x=>x.kind==='audioinput');
      if(!ins.length)throw new Error('microphone');setInputs(ins);
      const saved=localStorage.getItem('npcc26_pa_mic')||'default';setInput(ins.some(x=>x.deviceId===saved)?saved:(ins.find(x=>x.deviceId==='default')?.deviceId||ins[0].deviceId||'default'));
    }catch{if(token===gen.current&&mounted.current)setError('microphone');}
    finally{probe?.getTracks().forEach(t=>t.stop());if(token===gen.current&&mounted.current)setBusy(false);}
  };
  const confirmInput=()=>{if(!inputs.length||busy)return;localStorage.setItem('npcc26_pa_mic',input);setPhase('calibrate');setError('');setGain(null);gainValue.current=null;setRemaining(5);};
  const startCalibration=async()=>{
    stopGraph();const token=gen.current;setError('');setBusy(true);setMeter(0);setRemaining(5);
    let media:MediaStream|null=null;
    try{
      const c=newAudioContext();ctx.current=c;const unlocking=c.resume();unlocking.catch(()=>{});
      media=await navigator.mediaDevices.getUserMedia(micConstraints(input));
      if(token!==gen.current||!mounted.current){media.getTracks().forEach(t=>t.stop());return;}
      stream.current=media;const reported=media.getAudioTracks()[0]?.getSettings?.();setProcessingWarning(!!(reported?.echoCancellation||reported?.noiseSuppression||reported?.autoGainControl));await unlocking;
      if(token!==gen.current||!mounted.current)return;
      const src=c.createMediaStreamSource(media),analyser=c.createAnalyser(),silence=c.createGain();analyser.fftSize=2048;silence.gain.value=0;
      // The zero-gain destination keeps analyser processing active, but calibration is silent.
      src.connect(analyser);analyser.connect(silence);silence.connect(c.destination);
      const samples=new Float32Array(analyser.fftSize);const frames:{rms:number;peak:number}[]=[];
      const started=performance.now();status('live','calibrating');
      timer.current=window.setInterval(()=>{
        if(token!==gen.current)return;
        analyser.getFloatTimeDomainData(samples);const frame=measure(samples);frames.push(frame);setMeter(clamp(frame.rms*300,0,100));
        const left=Math.max(0,5-(performance.now()-started)/1000);setRemaining(Math.ceil(left));
        if(left<=0){const calibrated=calibratedGain(frames);stopGraph();setBusy(false);setMeter(0);if(calibrated===null){setError('quiet');status('live','calibration_failed');return;}
          gainValue.current=calibrated;setGain(calibrated);setPhase('live');status('live','ready',calibrated);
        }
      },80);
    }catch{media?.getTracks().forEach(t=>t.stop());if(token===gen.current&&mounted.current){stopGraph();setBusy(false);setError('microphone');}}
  };
  const toggleMic=async()=>{
    if(active||busy){stopGraph();setActive(false);setBusy(false);setMeter(0);status('live','ready',gain);return;}
    if(gain===null)return;stopGraph();const token=gen.current;setBusy(true);setError('');let media:MediaStream|null=null;
    try{
      const c=newAudioContext();ctx.current=c;const unlocking=c.resume();unlocking.catch(()=>{});
      media=await navigator.mediaDevices.getUserMedia(micConstraints(input));
      if(token!==gen.current||!mounted.current){media.getTracks().forEach(t=>t.stop());return;}
      stream.current=media;const reported=media.getAudioTracks()[0]?.getSettings?.();setProcessingWarning(!!(reported?.echoCancellation||reported?.noiseSuppression||reported?.autoGainControl));await unlocking;await routeContext(c,canRoute?output:'default');
      if(token!==gen.current||!mounted.current)return;
      const src=c.createMediaStreamSource(media),analyser=c.createAnalyser(),inputGain=c.createGain(),compressor=c.createDynamicsCompressor(),master=c.createGain();
      analyser.fftSize=1024;inputGain.gain.value=gainValue.current??gain;gainNode.current=inputGain;
      // A raw, continuously open microphone path. No gate, VAD, filter, or
      // suppression. The high-threshold compressor acts only on loud peaks.
      compressor.threshold.value=-5;compressor.knee.value=4;compressor.ratio.value=16;compressor.attack.value=0.003;compressor.release.value=0.12;master.gain.value=0.92;
      src.connect(analyser);analyser.connect(inputGain);inputGain.connect(compressor);compressor.connect(master);master.connect(c.destination);
      const samples=new Float32Array(analyser.fftSize);
      timer.current=window.setInterval(()=>{if(token!==gen.current)return;analyser.getFloatTimeDomainData(samples);setMeter(clamp(measure(samples).rms*(gainValue.current??gain)*300,0,100));},80);
      for(const track of media.getAudioTracks())track.onended=()=>{if(token===gen.current){stopGraph();setActive(false);setBusy(false);setMeter(0);setError('microphone');status('live','ready',gainValue.current??gain);}};
      setActive(true);setBusy(false);status('live','broadcasting',gain);
    }catch(err){media?.getTracks().forEach(t=>t.stop());if(token===gen.current&&mounted.current){stopGraph();setBusy(false);setActive(false);setError((err as Error)?.message==='speaker'?'speaker':'microphone');status('live','ready',gain);}}
  };
  const adjustGain=(requested:number)=>{
    const value=clamp(requested,PA_MIN_GAIN,PA_MAX_GAIN);gainValue.current=value;setGain(value);
    const c=ctx.current,node=gainNode.current;
    if(c&&node){const t=c.currentTime;node.gain.cancelScheduledValues(t);node.gain.setTargetAtTime(value,t,0.035);}
    window.clearTimeout(gainSync.current);gainSync.current=window.setTimeout(()=>status('live',active?'broadcasting':'ready',value),250);
  };
  const stopAnnouncement=()=>{stopGraph();stopRecord();setActive(false);setBusy(false);setRecordTime(0);status('recorded','ready');};
  const playAnnouncement=async()=>{
    stopAll();setPhase('recorded');setError('');setBusy(true);const token=gen.current;const audio=recording.current;
    if(!audio){setError('record');setBusy(false);return;}
    try{
      audio.currentTime=0;
      const sink=canRoute?output:'default';
      if((audio as any).sinkId!==(sink==='default'?'':sink)&&canRoute)await routeElement(audio,sink);
      if(token!==gen.current||!mounted.current)return;
      await audio.play();
      if(token!==gen.current||!mounted.current){audio.pause();return;}
      setBusy(false);setActive(true);status('recorded','broadcasting');
    }catch(err){if(token===gen.current&&mounted.current){setError((err as Error)?.message==='speaker'?'speaker':'record');setBusy(false);setActive(false);status('recorded','error');}}
  };
  const bar=<div className="w-full h-3 rounded-full bg-black/60 overflow-hidden border border-white/10"><div className={`h-full rounded-full transition-[width] duration-75 ${meter>92?'bg-red-400':meter>75?'bg-yellow-400':'bg-green-400'}`} style={{width:`${meter}%`}}/></div>;
  const otherActive=remote?.sessionId!==session.current&&remote?.state==='broadcasting'&&remote?.updatedAt?.toMillis&&Date.now()-remote.updatedAt.toMillis()<120000;
  const errText=error==='microphone'?T('Microphone unavailable. Check your browser permission and the selected input.','Microfone indisponível. Verifica as permissões e a entrada.'):error==='quiet'?T('Not enough speech detected. Speak normally, then try again.','Não foi detetada voz suficiente. Fala normalmente e tenta de novo.'):error==='speaker'?T('Selected speaker unavailable. Go back and choose the system default or reconnect it.','Altifalante indisponível. Volta atrás e escolhe a saída padrão.'):T('Could not play the recording. Try again.','Não foi possível tocar a gravação.');
  return <section aria-label={T('PA announcement','Anúncios PA')} className="bg-gradient-to-br from-slate-900/90 to-slate-800/90 border-slate-600/30 backdrop-blur-xl border rounded-3xl p-6 shadow-2xl relative h-full flex flex-col overflow-hidden transition-all duration-500 gap-3">
    <div className="flex items-center gap-3 mb-3 border-b border-white/10 pb-4 relative z-10 shrink-0"><div className="p-2 rounded-full border bg-blue-600/20 border-blue-500/50 shrink-0"><Radio className="text-blue-300 w-6 h-6"/></div><div className="min-w-0"><h2 className="text-xl md:text-2xl font-bold text-white tracking-wide font-cinzel leading-tight">{T('PA Announcement','Anúncios PA')}</h2><p className="text-blue-200/60 text-[10px] md:text-xs uppercase tracking-wider flex items-center gap-1"><span className={`w-1.5 h-1.5 rounded-full ${online?'bg-green-400':'bg-white/35'}`}/>{online?T('Connected','Ligado'):T('Local','Local')}</p></div></div>
    {outputSetup?<AudioOutputPicker storageKey={PA_OUTPUT_KEY} tone="blue" supported={canRoute} onConfirm={async id=>{if(recording.current)await routeElement(recording.current,id);setOutput(id);setOutputSetup(false);}} onCancel={outputConfirmed(PA_OUTPUT_KEY)?()=>setOutputSetup(false):undefined}/>:<button type="button" onClick={()=>{back();setOutputSetup(true);}} className="text-xs text-blue-200/75 text-left truncate" title={T('Change output device','Alterar saída de áudio')}>◉ {T('Output','Saída')}: {output==='default'?T('System default','Padrão do sistema'):savedOutputLabel(PA_OUTPUT_KEY)||T('Selected speaker','Altifalante selecionado')}</button>}
    {!outputSetup&&(phase==='choose'?<div className="flex flex-col gap-3 flex-1 justify-center"><button type="button" onClick={()=>void chooseLive()} className="rounded-xl bg-blue-900/30 border border-blue-500/30 hover:bg-blue-900/50 px-3 py-6 flex items-center gap-3 text-left transition-all"><span className="p-3 bg-blue-500/20 rounded-full border border-blue-500/30"><Mic className="w-7 h-7 text-blue-200"/></span><span className="font-bold text-base text-white">{T('Live PA','PA em Direto')}<span className="block text-xs font-normal text-blue-200/60 mt-1">{T('Speak through the connected speaker','Fala pelo altifalante ligado')}</span></span></button><button type="button" onClick={()=>void playAnnouncement()} className="rounded-xl bg-black/30 border border-blue-500/25 hover:bg-blue-900/40 px-3 py-6 flex items-center gap-3 text-left transition-all"><span className="p-3 bg-blue-500/10 rounded-full border border-blue-500/30"><Volume2 className="w-7 h-7 text-blue-200"/></span><span className="font-bold text-base text-white">{T('Recorded PA','Anúncio Gravado')}<span className="block text-xs font-normal text-blue-200/60 mt-1">{T('Play the announcement recording','Tocar imediatamente a gravação')}</span></span></button>{otherActive&&<p className="text-xs text-green-300">{T('Broadcasting from another device','Em transmissão noutro dispositivo')}</p>}<p className="text-[11px] text-white/40">{T('Sound plays on this device’s selected speaker.','O som sai pelo altifalante deste dispositivo.')}</p></div>:<>
      <button type="button" onClick={back} className="text-white/65 hover:text-white flex items-center gap-1 text-xs self-start"><ArrowLeft className="w-4 h-4"/>{T('Back to PA modes','Voltar aos modos PA')}</button>
      {phase==='input'&&<div className="bg-black/35 rounded-xl border border-white/10 p-3 flex flex-col gap-3"><h3 className="text-blue-100 font-bold text-sm">{T('Confirm microphone input','Confirma a entrada do microfone')}</h3>{busy?<div className="flex items-center gap-2 text-white/60 text-xs"><Loader2 className="w-4 h-4 animate-spin"/>{T('Waiting for microphone permission…','À espera de permissão…')}</div>:inputs.length?<><label className="text-xs text-white/60">{T('Microphone','Microfone')}<select value={input} onChange={e=>setInput(e.target.value)} className="w-full mt-1 bg-black border border-white/15 rounded-lg p-2 text-white text-sm">{inputs.map((d,i)=><option key={d.deviceId||i} value={d.deviceId||'default'}>{d.label||`${T('Microphone','Microfone')} ${i+1}`}</option>)}</select></label><button type="button" onClick={confirmInput} className={`${button} bg-blue-600/75 border-blue-400/50 text-white`}><CheckCircle2 className="w-4 h-4"/>{T('Confirm input','Confirmar entrada')}</button></>:<button type="button" className={button} onClick={()=>void chooseLive()}>{T('Retry microphone','Tentar novamente')}</button>}</div>}
      {phase==='calibrate'&&<div className="bg-black/35 rounded-xl border border-white/10 p-3 flex flex-col gap-3"><h3 className="text-blue-100 font-bold text-sm">{T('Microphone level test','Teste de volume do microfone')}</h3><div className="rounded-lg border border-blue-500/25 bg-blue-900/20 p-3"><p className="text-[10px] uppercase tracking-wider text-blue-300/80 mb-2">{T('Read this aloud','Lê em voz alta')}</p><p className="text-blue-100 text-sm leading-relaxed">{T('Attention everyone, please make your way to the living room for the next performance.','Atenção, por favor. Dirijam-se à sala para a próxima atuação.')}</p></div>{bar}<p className="text-[11px] text-white/50">{busy?`${T('Speak normally','Fala normalmente')} · ${remaining}s`:T('No sound will be broadcast during calibration.','O teste não transmite som.')}</p><button type="button" disabled={busy} onClick={()=>void startCalibration()} className={`${button} bg-blue-900/50 border-blue-500/30 text-blue-100`}>{busy?<Loader2 className="w-4 h-4 animate-spin"/>:<Mic className="w-4 h-4"/>}{busy?T('Calibrating…','A calibrar…'):T('Start calibration','Iniciar calibração')}</button></div>}
      {phase==='live'&&<div className="flex flex-col gap-3 flex-1 justify-center items-center text-center"><div className="w-full flex items-center justify-between gap-2 text-xs"><span className={`font-bold ${active?'text-red-300':'text-green-300'}`}>{active?T('ON AIR','NO AR'):busy?T('CONNECTING…','A LIGAR…'):T('READY','PRONTO')}</span><span className="text-white/40">{T('Microphone gain','Ganho do microfone')} · {gain?.toFixed(2)}×</span></div><button type="button" aria-label={active||busy?T('Stop broadcasting','Parar transmissão'):T('Start broadcasting','Iniciar transmissão')} onClick={()=>void toggleMic()} className={`w-32 h-32 rounded-full border-2 shadow-xl flex justify-center items-center active:scale-95 transition-all ${active?'bg-red-600 border-red-300 animate-pulse':busy?'bg-yellow-900 border-yellow-500/50':'bg-blue-900/60 border-blue-500/50 hover:bg-blue-800/70'}`}>{active?<MicOff className="w-14 h-14 text-white"/>:busy?<Loader2 className="w-14 h-14 animate-spin text-yellow-100"/>:<Mic className="w-14 h-14 text-blue-100"/>}</button><p className="text-sm font-bold text-white/80">{active||busy?T('Tap to stop','Toca para parar'):T('Tap to broadcast','Toca para transmitir')}</p>{bar}<div className="w-full bg-black/25 rounded-xl p-3 border border-blue-500/20 text-left"><div className="flex items-center justify-between mb-2"><label htmlFor="pa-gain" className="text-xs text-blue-200/80 font-bold">{T('Live PA volume','Volume PA em direto')}</label><span className="text-xs text-blue-200 font-mono">{gain?.toFixed(2)}×</span></div><input id="pa-gain" type="range" min={PA_MIN_GAIN} max={PA_MAX_GAIN} step={0.25} value={gain??1} disabled={busy} onChange={e=>adjustGain(Number(e.target.value))} className="w-full accent-blue-400 h-3 bg-blue-900/30 rounded-lg cursor-pointer"/><div className="flex justify-between text-[10px] text-blue-200/50 mt-1"><span>{T('Quieter','Mais baixo')}</span><span>{T('Louder','Mais alto')}</span></div></div><button type="button" disabled={active||busy} onClick={()=>{setPhase('calibrate');setGain(null);gainValue.current=null;setError('');setRemaining(5);}} className="text-xs text-blue-300/80 disabled:opacity-30">{T('Recalibrate microphone','Recalibrar microfone')}</button></div>}
      {phase==='recorded'&&<div className="flex flex-col gap-3 flex-1 justify-center items-center text-center"><div className="text-xs text-white/55">{active?T('ON AIR · Announcement','NO AR · Anúncio'):busy?T('Starting…','A iniciar…'):T('Recorded announcement','Anúncio gravado')}</div><button type="button" onClick={()=>active||busy?stopAnnouncement():void playAnnouncement()} className={`w-32 h-32 rounded-full border-2 shadow-xl flex justify-center items-center active:scale-95 transition-all ${active||busy?'bg-red-700/80 border-red-300/70':'bg-blue-900/50 border-blue-400/40'}`}>{busy?<Loader2 className="w-12 h-12 animate-spin"/>:active?<Square className="w-12 h-12"/>:<Play className="w-12 h-12 text-blue-100"/>}</button><p className="text-sm font-bold text-white/80">{active||busy?T('Stop announcement','Parar anúncio'):T('Play announcement','Tocar anúncio')}</p><div className="w-full h-2 rounded-full bg-white/10 overflow-hidden"><div className="h-full bg-blue-400" style={{width:`${clamp(recordTime/recordDuration,0,1)*100}%`}}/></div></div>}
      {processingWarning&&(phase==='calibrate'||phase==='live')&&<p className="text-xs text-amber-200/90">{T('Your microphone or browser still reports voice processing. Turn off microphone audio enhancements or choose another input if speech cuts out.','O microfone ou navegador ainda indica processamento de voz. Desativa os melhoramentos de áudio do microfone ou muda de entrada se a voz for cortada.')}</p>}
      {error&&<p role="alert" className="text-xs text-red-300">{errText}</p>}
    </>)}
  </section>;
};
export default PAConsole;

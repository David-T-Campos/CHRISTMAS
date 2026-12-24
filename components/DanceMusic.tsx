import React,{useEffect,useMemo,useRef,useState} from 'react';
import { Music2, Plus, Play, Pause, ArrowLeft, ArrowRight, Cloud, CloudOff, UploadCloud, Loader2, Trash2, CheckCircle2 } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { announceDanceState, type DanceTrack, type CachedDance, inspectDance, listCachedDance, saveDance, loadDance, uploadDance, watchDanceLibrary, removeDance, MAX_DANCE_BYTES } from '../services/danceMedia';
import {backAction,seekPosition,clamp} from '../services/opsAudio';
import AudioOutputPicker,{DANCE_OUTPUT,outputConfirmed,savedOutput,savedOutputLabel,supportsMediaOutput} from './AudioOutputPicker';
import {routeElement} from '../services/paMedia';
const time=(x:number)=>`${Math.floor(Math.max(0,x)/60)}:${String(Math.floor(Math.max(0,x)%60)).padStart(2,'0')}`;
const btn='rounded-lg border border-white/10 bg-black/40 hover:bg-white/10 transition-all min-h-[44px] flex items-center justify-center gap-1 font-bold disabled:opacity-30 disabled:cursor-not-allowed touch-manipulation';
const DanceMusic:React.FC=()=>{
  const {language}=useLanguage();const pt=language==='pt';const T=(en:string,port:string)=>pt?port:en;
  const [output,setOutput]=useState(()=>savedOutput(DANCE_OUTPUT)),[outputSetup,setOutputSetup]=useState(()=>!outputConfirmed(DANCE_OUTPUT));
  const [cloud,setCloud]=useState<DanceTrack[]>([]),[local,setLocal]=useState<CachedDance[]>([]),[online,setOnline]=useState(false);
  const [syncProgress,setSyncProgress]=useState<Record<string,number>>({});const [syncFailed,setSyncFailed]=useState<Record<string,boolean>>({});
  const [selected,setSelected]=useState<DanceTrack|null>(null),[position,setPosition]=useState(0),[playing,setPlaying]=useState(false),[loading,setLoading]=useState(false),[finished,setFinished]=useState(false);
  const [form,setForm]=useState(false),[label,setLabel]=useState(''),[file,setFile]=useState<File|null>(null),[adding,setAdding]=useState(false),[error,setError]=useState('');
  const audio=useRef<HTMLAudioElement|null>(null), url=useRef(''), generation=useRef(0),selectedRef=useRef<DanceTrack|null>(null),lastBack=useRef<number|null>(null),waveRef=useRef<HTMLDivElement|null>(null),seekSync=useRef<number|undefined>(undefined);
  const localRef=useRef<Map<string,CachedDance>>(new Map()),running=useRef(new Set<string>()),mounted=useRef(false),session=useRef(crypto.randomUUID());
  const library=useMemo(()=>{const ids=new Set(cloud.map(x=>x.id));const map=new Map(local.filter(x=>!online||!x.synced||ids.has(x.track.id)).map(x=>[x.track.id,x.track]));for(const x of cloud)map.set(x.id,x);return [...map.values()].sort((a,b)=>a.createdAt-b.createdAt)},[local,cloud,online]);
  const cloudIds=useMemo(()=>new Set(cloud.map(x=>x.id)),[cloud]);
  const syncStatus=async (record:CachedDance)=>{
    const {track,blob}=record;if(running.current.has(track.id))return;running.current.add(track.id);setSyncFailed(x=>({...x,[track.id]:false}));setSyncProgress(x=>({...x,[track.id]:0}));
    try{await uploadDance(track,blob,p=>{if(mounted.current)setSyncProgress(x=>({...x,[track.id]:p}));});if(mounted.current){const r={track,blob,synced:true};localRef.current.set(track.id,r);setLocal([...localRef.current.values()]);}}
    catch{if(mounted.current)setSyncFailed(x=>({...x,[track.id]:true}));}
    finally{running.current.delete(track.id);if(mounted.current)setSyncProgress(x=>{const out={...x};delete out[track.id];return out;});}
  };
  const publish=(state:string)=>announceDanceState(selectedRef.current,state,audio.current?.currentTime||0,session.current);
  useEffect(()=>{
    mounted.current=true;
    const a=new Audio();a.preload='auto';a.loop=false;audio.current=a;
    void routeElement(a,supportsMediaOutput()?savedOutput(DANCE_OUTPUT):'default').catch(()=>{if(mounted.current)setOutputSetup(true);});
    a.ontimeupdate=()=>setPosition(a.currentTime);
    a.onplay=()=>{setPlaying(true);setFinished(false);publish('playing');};
    a.onpause=()=>{setPlaying(false);if(!a.ended&&selectedRef.current)publish('paused');};
    a.onended=()=>{setPlaying(false);setFinished(true);setPosition(a.duration||selectedRef.current?.duration||0);publish('finished');};
    a.onerror=()=>{if(a.src){setPlaying(false);setLoading(false);setError('play');}};
    let live=true;
    void listCachedDance().then(records=>{if(!live)return;for(const rec of records)if(!localRef.current.has(rec.track.id))localRef.current.set(rec.track.id,rec);setLocal([...localRef.current.values()]);}).catch(()=>{});
    const stop=watchDanceLibrary((tracks,connected)=>{if(live){setCloud(tracks);setOnline(connected);}},()=>{if(live)setOnline(false)});
    return()=>{live=false;mounted.current=false;stop();generation.current++;window.clearTimeout(seekSync.current);a.ontimeupdate=a.onplay=a.onpause=a.onended=a.onerror=null;a.pause();a.removeAttribute('src');a.load();if(url.current)URL.revokeObjectURL(url.current);url.current='';audio.current=null;};
  },[]);
  // Resume interrupted local uploads automatically when the backend becomes reachable.
  useEffect(()=>{if(online){for(const rec of localRef.current.values())if(!rec.synced&&!cloudIds.has(rec.track.id)&&!syncFailed[rec.track.id])void syncStatus(rec);}},[online,local,cloudIds]);
  const select=async(track:DanceTrack)=>{
    const a=audio.current;if(!a)return;
    const token=++generation.current;a.pause();a.removeAttribute('src');a.load();if(url.current){URL.revokeObjectURL(url.current);url.current='';}
    selectedRef.current=track;setSelected(track);setPlaying(false);setFinished(false);setPosition(0);setLoading(true);setError('');lastBack.current=null;
    try{const blob=localRef.current.get(track.id)?.blob||await loadDance(track);if(token!==generation.current||!mounted.current)return;url.current=URL.createObjectURL(blob);a.src=url.current;a.load();setLoading(false);publish('ready');}
    catch{if(token===generation.current&&mounted.current){setLoading(false);setError('load');}}
  };
  const add=async(e:React.FormEvent)=>{
    e.preventDefault();if(!file||!label.trim()||adding)return;setAdding(true);setError('');
    try{const track=await inspectDance(file,label);if(!mounted.current)return;const record={track,blob:file,synced:false};localRef.current.set(track.id,record);setLocal([...localRef.current.values()]);try{await saveDance(record);}catch{}setForm(false);setLabel('');setFile(null);void select(track);void syncStatus(record);}
    catch(err){setError((err as Error)?.message==='size'?'size':'format');}finally{if(mounted.current)setAdding(false);}
  };
  const playPause=()=>{const a=audio.current;if(!a||!selected||loading||!a.src||outputSetup)return;if(!a.paused){a.pause();return;}if(a.ended||a.currentTime>=selected.duration-0.02){a.currentTime=0;setPosition(0);}setError('');void a.play().catch(()=>{setError('play');setPlaying(false);});};
  const seek=(target:number)=>{const a=audio.current;if(!a||!selectedRef.current||!a.src)return;const duration=Number.isFinite(a.duration)?a.duration:selectedRef.current.duration;try{a.currentTime=clamp(target,0,duration);setPosition(a.currentTime);setFinished(a.currentTime>=duration);window.clearTimeout(seekSync.current);seekSync.current=window.setTimeout(()=>publish(a.paused?'paused':'playing'),400);}catch{}};
  const offset=(delta:number)=>{const a=audio.current;if(a&&selectedRef.current)seek(seekPosition(a.currentTime,delta,Number.isFinite(a.duration)?a.duration:selectedRef.current.duration));};
  const rewind=()=>{const action=backAction(lastBack.current,Date.now());lastBack.current=action.stamp;if(action.restart)seek(0);else offset(-5);};
  useEffect(()=>{const node=waveRef.current;if(!node)return;const wheel=(e:WheelEvent)=>{if(!selectedRef.current||!audio.current?.src)return;e.preventDefault();const delta=Math.abs(e.deltaX)>Math.abs(e.deltaY)?e.deltaX:e.deltaY;const multiplier=e.deltaMode===1?0.7:e.deltaMode===2?5:0.035;offset(clamp(delta*multiplier,-8,8));};node.addEventListener('wheel',wheel,{passive:false});return()=>node.removeEventListener('wheel',wheel);},[selected]);
  const remove=async(track:DanceTrack)=>{if(!window.confirm(T(`Remove “${track.label}” from the library?`,`Remover “${track.label}” da biblioteca?`)))return;try{await removeDance(track);localRef.current.delete(track.id);setLocal([...localRef.current.values()]);if(selectedRef.current?.id===track.id){generation.current++;audio.current?.pause();audio.current?.removeAttribute('src');if(url.current)URL.revokeObjectURL(url.current);url.current='';selectedRef.current=null;setSelected(null);setPosition(0);setPlaying(false);setLoading(false);publish('idle');}}catch{setError('sync');}};
  const duration=selected?.duration||0,ratio=duration?clamp(position/duration,0,1):0,disabled=!selected||loading||outputSetup;
  return <section aria-label={T('Dance music','Música das danças')} className="relative h-full bg-black/40 backdrop-blur-md rounded-2xl border border-white/10 p-4 md:p-5 shadow-2xl flex flex-col gap-3">
    <div className="flex items-center justify-between gap-2"><h2 className="flex items-center gap-2 text-yellow-400 font-cinzel font-bold text-lg"><Music2 className="w-5 h-5 shrink-0"/>{T('Dance Music','Música das Danças')}</h2><span className={`flex items-center gap-1 text-[10px] ${online?'text-green-300':'text-white/40'}`} title={T('Backend connection','Ligação ao servidor')}>{online?<Cloud className="w-4 h-4"/>:<CloudOff className="w-4 h-4"/>}{online?T('Synced','Ligado'):T('Local','Local')}</span></div>
    {outputSetup?<AudioOutputPicker storageKey={DANCE_OUTPUT} supported={supportsMediaOutput()} onConfirm={async id=>{if(audio.current)await routeElement(audio.current,id);setOutput(id);setOutputSetup(false);}} onCancel={outputConfirmed(DANCE_OUTPUT)?()=>setOutputSetup(false):undefined}/>:<button type="button" onClick={()=>{audio.current?.pause();setOutputSetup(true);}} className="text-xs text-yellow-200/65 text-left truncate" title={T('Change output device','Alterar saída de áudio')}>◉ {T('Output','Saída')}: {output==='default'?T('System default','Padrão do sistema'):savedOutputLabel(DANCE_OUTPUT)||T('Selected speaker','Altifalante selecionado')}</button>}
    <div className="bg-black/35 rounded-xl border border-yellow-500/15 p-3">
      <div className="flex items-center justify-between gap-1"><span className="text-[10px] text-red-200/60 uppercase tracking-widest font-bold">{T('Current song','Música atual')}</span><span className={`text-xs ${playing?'text-green-400':'text-white/40'}`}>{loading?T('Loading…','A carregar…'):playing?T('Playing','A tocar'):finished?T('Finished','Terminada'):selected?T('Ready','Pronta'):''}</span></div>
      <h3 className="text-yellow-100 font-bold text-base leading-tight min-h-[2.4em] break-words mt-1">{selected?.label||T('Choose a song','Escolhe uma música')}</h3>
      <div className="grid grid-cols-3 gap-2 mt-2">
        <button type="button" title={T('Back 5 seconds; double-click to restart','Recuar 5 segundos; dois toques para reiniciar')} aria-label={T('Back 5 seconds; double click to restart','Recuar 5 segundos; dois toques para reiniciar')} disabled={disabled} onClick={rewind} className={btn}><ArrowLeft className="w-5 h-5"/><span className="text-xs">5s</span></button>
        <button type="button" aria-label={playing?T('Pause','Pausar'):T('Play','Tocar')} disabled={disabled} onClick={playPause} className={`${btn} bg-yellow-600/25 border-yellow-500/40 text-yellow-100`}>{playing?<Pause className="w-5 h-5"/>:<Play className="w-5 h-5"/>}</button>
        <button type="button" title={T('Forward 5 seconds','Avançar 5 segundos')} aria-label={T('Forward 5 seconds','Avançar 5 segundos')} disabled={disabled} onClick={()=>offset(5)} className={btn}><span className="text-xs">5s</span><ArrowRight className="w-5 h-5"/></button>
      </div>
      <div ref={waveRef} className="relative mt-3 bg-black/50 rounded-lg border border-white/10 overflow-hidden h-[70px]" title={T('Drag or scroll to scrub','Arrasta ou usa a roda para navegar')}>
        <svg viewBox="0 0 96 40" preserveAspectRatio="none" className="absolute inset-0 w-full h-full" aria-hidden="true">{(selected?.peaks||Array(96).fill(0)).map((peak,i)=>{const h=Math.max(1,clamp(peak,0,1)*34);return <line key={i} x1={i+.5} x2={i+.5} y1={20-h/2} y2={20+h/2} stroke={i/96<=ratio?'#facc15':'#7a6160'} strokeWidth="0.63" strokeLinecap="round"/>})}</svg>
        <div className="absolute top-0 bottom-0 w-0.5 bg-yellow-100 pointer-events-none shadow-[0_0_6px_#facc15]" style={{left:`${ratio*100}%`}}/>
        <input aria-label={T('Scrub through song','Navegar pela música')} type="range" min={0} max={duration||1} step={0.05} value={position} disabled={disabled} onChange={e=>seek(Number(e.target.value))} className="absolute inset-0 h-full w-full opacity-0 cursor-ew-resize touch-manipulation"/>
      </div>
      <div className="font-mono text-[11px] text-white/50 flex justify-between mt-1"><span>{time(position)}</span><span>{time(duration)}</span></div>
      <p className="text-[10px] text-white/35 mt-1">{T('Double tap left to restart · drag or scroll to scrub','Dois toques à esquerda para reiniciar · arrasta para navegar')}</p>
    </div>
    <div className="flex items-center justify-between"><span className="font-bold text-white/70 text-sm">{T('Song library','Biblioteca')} · {library.length}</span><button type="button" onClick={()=>{setForm(x=>!x);setError('');}} className="flex items-center gap-1 text-yellow-300 font-bold text-xs border border-yellow-500/30 rounded-lg px-2.5 py-2 hover:bg-yellow-500/10"><Plus className="w-4 h-4"/>{T('Add song','Adicionar')}</button></div>
    {form&&<form onSubmit={add} className="bg-black/40 rounded-lg border border-yellow-500/25 p-3 flex flex-col gap-2"><label className="text-xs text-white/60">{T('Song name (required)','Nome da música (obrigatório)')}<input required maxLength={100} value={label} onChange={e=>setLabel(e.target.value)} placeholder={T('e.g. Diana’s dance','Ex.: Dança da Diana')} className="block w-full mt-1 rounded bg-black/70 border border-white/15 p-2 text-white"/></label><input aria-label={T('Audio file','Ficheiro áudio')} required type="file" accept="audio/*,.mp3,.m4a,.wav,.aac,.ogg,.mp4,.flac" onChange={e=>setFile(e.target.files?.[0]||null)} className="w-full text-xs text-white/70 file:rounded file:mr-2 file:bg-yellow-900 file:text-yellow-100 file:border-0 file:py-2"/><span className="text-[10px] text-white/40">{T('Audio or MP4 · maximum 25 MB','Áudio ou MP4 · máximo 25 MB')}</span><button type="submit" disabled={adding||!file||!label.trim()||file.size>MAX_DANCE_BYTES} className={`${btn} bg-green-900/50 text-green-200 text-sm`}>{adding?<Loader2 className="w-4 h-4 animate-spin"/>:<UploadCloud className="w-4 h-4"/>}{adding?T('Preparing…','A preparar…'):T('Add to library','Adicionar à biblioteca')}</button>{file&&file.size>MAX_DANCE_BYTES&&<p className="text-xs text-red-300">{T('File is over 25 MB.','Ficheiro superior a 25 MB.')}</p>}</form>}
    <div className="space-y-1.5 max-h-[210px] overflow-y-auto min-h-[60px]">{library.length===0?<div className="py-4 text-center text-xs text-white/40 border border-dashed border-white/10 rounded-lg">{T('Add your dance songs here.','Adiciona aqui as tuas músicas.')}</div>:library.map(track=><div key={track.id} className={`flex items-center gap-2 rounded-lg border p-2 ${selected?.id===track.id?'border-yellow-500/40 bg-yellow-500/10':'border-white/10 bg-black/25'}`}><button type="button" onClick={()=>void select(track)} className="flex-1 min-w-0 text-left"><p className="font-bold text-white/90 text-sm break-words">{track.label}</p><p className="text-white/40 text-[10px] font-mono">{time(track.duration)}{syncProgress[track.id]!==undefined?` · ${T('Syncing','A sincronizar')} ${syncProgress[track.id]}%`:cloudIds.has(track.id)?` · ${T('Synced','Sincronizada')}`:` · ${T('On this device','Neste dispositivo')}`}</p></button>{syncProgress[track.id]!==undefined?<Loader2 className="w-4 h-4 animate-spin text-yellow-300 shrink-0"/>:cloudIds.has(track.id)?<CheckCircle2 className="w-4 h-4 text-green-400 shrink-0"/>:<button type="button" aria-label={T('Retry cloud sync','Repetir sincronização')} disabled={!localRef.current.has(track.id)} title={T('Retry cloud upload','Repetir envio')} onClick={()=>{const r=localRef.current.get(track.id);if(r)void syncStatus(r)}} className="text-yellow-300 p-1"><UploadCloud className="w-4 h-4"/></button>}<button type="button" disabled={syncProgress[track.id]!==undefined} aria-label={T(`Remove ${track.label}`,`Remover ${track.label}`)} onClick={()=>void remove(track)} className="text-white/35 hover:text-red-300 p-1 disabled:opacity-20"><Trash2 className="w-3.5 h-3.5"/></button></div>)}</div>
    {error&&<p role="alert" className="text-xs text-red-300">{error==='size'?T('Use an audio file of 25 MB or less.','Usa áudio até 25 MB.'):error==='format'?T('Could not decode this audio. Try MP3 or M4A.','Não foi possível ler o áudio. Tenta MP3 ou M4A.'):error==='load'?T('Could not load this song. Check your connection and try again.','Não foi possível carregar a música. Verifica a ligação.'):error==='sync'?T('Could not update the cloud library. Try again.','Não foi possível atualizar a biblioteca.'):T('Could not play audio. Try again.','Não foi possível tocar o áudio.')}</p>}
  </section>;
};
export default DanceMusic;

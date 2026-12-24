import React, { useEffect, useRef, useState } from 'react';
import { Music2, Play, Square, SkipBack, RotateCcw, SkipForward, Loader2 } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { TheaterPlayer as Transport } from '../services/theaterPlayer';
import { TheaterRemoteHost, TheaterRemoteClient, type RemoteView } from '../services/theaterRemote';
import AudioOutputPicker,{THEATER_OUTPUT,outputConfirmed,savedOutput,savedOutputLabel,supportsContextOutput} from './AudioOutputPicker';

// Order of the supplied recordings; audio is taken directly from the videos.
const TRACKS = [
  { title: 'The Pink Panther Theme', src: '/theater/03-screen-recording.m4a', duration: 36.705011 },
  { title: 'Elves Workshop', src: '/theater/04-elves-workshop.m4a', duration: 92.701678 },
  { title: 'Kung Fu Panda — Epic Orchestral Suite', src: '/theater/05-kung-fu-panda.m4a', duration: 556.636667 },
  { title: 'Carol of the Bells (Epic Version)', src: '/theater/02-carol-of-the-bells.m4a', duration: 189.289070 },
  { title: 'We Wish You a Merry Christmas (Epic Version)', src: '/theater/01-we-wish.m4a', duration: 56.912109 },
];
const time = (s: number) => `${Math.floor(s/60)}:${String(Math.floor(s%60)).padStart(2,'0')}`;
const initial = {index:0, status:'ready', elapsed:0, duration:TRACKS[0].duration, error:false, outputError:false, prepared:0, preparing:false, transitioning:false, revision:0, transitionMs:0, fromIndex:-1, advancing:false, armed:false};

const DesktopTheater: React.FC = () => {
  const { language } = useLanguage();
  const pt = language === 'pt';
  const player = useRef<Transport | null>(null);
  const host = useRef<TheaterRemoteHost | null>(null);
  const [connected, setConnected] = useState(false);
  const [output,setOutput]=useState(()=>savedOutput(THEATER_OUTPUT)),[outputSetup,setOutputSetup]=useState(()=>!outputConfirmed(THEATER_OUTPUT));
  const [state, setState] = useState(initial);
  useEffect(() => {
    const engine = new Transport(TRACKS);
    player.current = engine;
    engine.outputId=supportsContextOutput()?savedOutput(THEATER_OUTPUT):'default';
    const remote = new TheaterRemoteHost(engine, TRACKS.length, setConnected);
    host.current = remote;remote.setEnabled(outputConfirmed(THEATER_OUTPUT));
    if(outputConfirmed(THEATER_OUTPUT))void remote.claim(false);
    // Cache the small audio-only files in this tab before the show.
    if (window.matchMedia('(min-width: 768px)').matches) void engine.prepare();
    const timer = window.setInterval(() => setState(engine.snapshot()), 125);
    return () => { window.clearInterval(timer); remote.close();engine.dispose();player.current = null;host.current=null; };
  }, []);
  useEffect(()=>{host.current?.setEnabled(!outputSetup);},[outputSetup]);
  const act = (fn: (engine: Transport) => unknown) => {
    const engine = player.current;
    if (!engine || outputSetup) return;
    const action = fn(engine);
    // Playback starts first, synchronizing in the background.
    void host.current?.claim(true);
    setState(engine.snapshot());
    void host.current?.sync();
    Promise.resolve(action).then(ok=>{
      setState(engine.snapshot());
      if(ok !== false && engine.ctx) void host.current?.claim();
      void host.current?.sync();
    });
  };
  const track = TRACKS[state.index];
  const busy = state.status === 'playing' || state.status === 'loading';
  const status = state.status === 'finished' ? (pt ? 'Terminada' : 'Finished') : state.status === 'loading' ? (pt ? 'A carregar' : 'Loading') : state.transitioning ? (pt ? 'Em transição' : 'Crossfading') : state.status === 'playing' ? (pt ? 'A tocar' : 'Playing') : state.status === 'stopped' ? (pt ? 'Parada' : 'Stopped') : (pt ? 'Pronta' : 'Ready');
  const control = 'min-h-[58px] rounded-xl border border-white/10 bg-black/30 hover:bg-white/10 hover:border-yellow-400/40 active:scale-[0.98] disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-black/30 disabled:hover:border-white/10 transition-all flex items-center justify-center gap-2 font-bold text-sm px-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-yellow-300';
  return (
    <section aria-label={pt ? 'Música do teatro' : 'Theater Music'} className="relative bg-black/40 backdrop-blur-md rounded-2xl border border-white/10 p-5 md:p-6 shadow-2xl overflow-hidden">
      <div className="flex items-center justify-between gap-4 mb-5">
        <h2 className="flex items-center gap-2 text-yellow-400 font-cinzel font-bold text-lg md:text-xl"><Music2 className="w-5 h-5" />{pt ? 'Música do Teatro' : 'Theater Music'}</h2>
        <span className="text-[11px] font-mono text-yellow-200/70 border border-yellow-400/20 rounded-full px-3 py-1 whitespace-nowrap">{state.index + 1} / {TRACKS.length}</span>
      </div>
      {outputSetup?<div className="mb-4"><AudioOutputPicker storageKey={THEATER_OUTPUT} supported={supportsContextOutput()} onConfirm={async id=>{if(player.current)await player.current.configureOutput(id);setOutput(id);setOutputSetup(false);host.current?.setEnabled(true);void host.current?.claim(true);}} onCancel={outputConfirmed(THEATER_OUTPUT)?()=>setOutputSetup(false):undefined}/></div>:<button type="button" className="mb-3 text-xs text-yellow-200/65 text-left truncate max-w-full" title={pt?'Alterar saída de áudio':'Change output device'} onClick={()=>{player.current?.stop();if(player.current)setState(player.current.snapshot());void host.current?.sync();setOutputSetup(true);}}>◉ {pt?'Saída':'Output'}: {output==='default'?(pt?'Padrão do sistema':'System default'):savedOutputLabel(THEATER_OUTPUT)||(pt?'Altifalante selecionado':'Selected speaker')}</button>}
      <div className="bg-black/35 rounded-xl border border-yellow-500/15 p-4 md:p-6 mb-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <span className="text-red-200/60 uppercase tracking-widest text-[10px] font-bold">{pt ? 'Música atual' : 'Current song'}</span>
          <span className={`flex items-center gap-1.5 text-xs font-bold ${busy ? 'text-green-400' : 'text-white/50'}`} role="status">{state.status === 'loading' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <span className={`w-2 h-2 rounded-full ${busy ? 'bg-green-400' : 'bg-white/30'}`} />}{status}</span>
        </div>
        <h3 className="text-xl md:text-3xl leading-tight font-bold font-cinzel text-yellow-100 break-words mb-4">{track.title}</h3>
        <div className="h-2.5 bg-white/10 rounded-full overflow-hidden" role="progressbar" aria-label={pt ? 'Progresso' : 'Song progress'} aria-valuemin={0} aria-valuemax={state.duration} aria-valuenow={state.elapsed}>
          <div className="h-full rounded-full bg-gradient-to-r from-yellow-600 to-yellow-300 transition-[width] duration-100" style={{width: `${state.duration ? 100*state.elapsed/state.duration : 0}%`}} />
        </div>
        <div className="flex justify-between font-mono text-white/55 text-sm mt-2 tabular-nums"><span>{time(state.elapsed)}</span><span>{time(state.duration)}</span></div>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 md:gap-3">
        <button type="button" className={control} disabled={outputSetup||state.status==='loading'||state.index===0} onClick={()=>act(p=>p.previous())}><SkipBack className="w-5 h-5 shrink-0"/>{pt?'Anterior':'Previous'}</button>
        <button type="button" className={control} disabled={outputSetup||state.status==='loading'} onClick={()=>act(p=>p.restart())}><RotateCcw className="w-5 h-5 shrink-0"/>{pt?'Reiniciar':'Restart'}</button>
        <button type="button" className={`${control} !border-yellow-500/40 ${busy ? '!bg-red-950/85 text-red-100 hover:!bg-red-900/90' : '!bg-yellow-600/25 text-yellow-100 hover:!bg-yellow-600/40'}`} disabled={outputSetup} onClick={()=>act(p=>busy?p.stop():p.play())}>{busy?<Square className="w-5 h-5 shrink-0"/>:<Play className="w-5 h-5 shrink-0"/>}{busy?(pt?'Parar':'Stop'):(pt?'Tocar':'Play')}</button>
        <button type="button" className={`${control} !border-green-500/30 !bg-green-900/35 hover:!bg-green-800/50`} disabled={outputSetup||state.status==='loading'||state.index===TRACKS.length-1} onClick={()=>act(p=>p.next())}>{pt?'Seguinte':'Next'}<SkipForward className="w-5 h-5 shrink-0"/></button>
      </div>
      <div className="mt-3 flex items-center gap-2 flex-wrap text-xs text-white/50" role="status"><span className={`w-2 h-2 rounded-full ${connected?'bg-green-400':'bg-white/25'}`} />{connected?(pt?'Sessão remota ligada':'Remote session online'):(pt?'Controlo remoto desligado':'Remote session not connected')}{!connected&&!outputSetup&&<button type="button" className="ml-auto text-yellow-300 border border-yellow-500/30 rounded-lg px-2 py-1" onClick={()=>void host.current?.claim(true)}>{pt?'Ligar telefone':'Connect phone'}</button>}</div>
      {state.preparing && <p className="mt-3 text-white/40 text-xs font-mono">{pt ? 'A preparar áudio' : 'Preparing audio'} · {state.prepared}/{TRACKS.length}</p>}
      {state.error && <p role="alert" className="mt-3 text-red-300 text-sm">{state.outputError?(pt?'Saída indisponível. Seleciona outro altifalante.':'Selected speaker unavailable. Change the output device.'):(pt?'Não foi possível tocar a música. Tenta novamente.':'Could not play the song. Try again.')}</p>}
    </section>
  );
};
const MobileTheater: React.FC = () => {
  const {language}=useLanguage(); const pt=language==='pt';
  const client=useRef<TheaterRemoteClient|null>(null),wake=useRef<any>(null);
  const [view,setView]=useState<RemoteView>({state:null,online:false,direct:false,rtt:null,elapsed:0,transitionMs:0,transitioning:false,pending:false,retry:false,result:'',hasHost:false});
  const keepAwake=async()=>{
    if(document.visibilityState!=='visible'||wake.current&&!wake.current.released)return;
    try{const api=(navigator as any).wakeLock;if(api)wake.current=await api.request('screen');}catch{}
  };
  useEffect(()=>{
    const remote=new TheaterRemoteClient(setView);client.current=remote;
    void keepAwake();const visible=()=>{if(document.visibilityState==='visible')void keepAwake();};document.addEventListener('visibilitychange',visible);
    return()=>{remote.close();client.current=null;document.removeEventListener('visibilitychange',visible);try{void wake.current?.release();}catch{}wake.current=null;};
  },[]);
  const remote=view.state;
  const track=remote?TRACKS[remote.cueIndex]:null;
  const end=!!remote&&remote.cueIndex>=remote.total-1;
  const disabled=!view.online||!remote?.armed||end||remote?.status==='loading'||view.pending&&!view.retry;
  const advance=()=>{if(disabled)return;void keepAwake();client.current?.advance();};
  const stateLabel=!view.online?(pt?'Sem ligação':'Not connected'):remote?.status==='loading'?(pt?'A carregar':'Loading'):view.transitioning?(pt?'Em transição':'Crossfading'):remote?.status==='playing'?(pt?'A tocar':'Playing'):remote?.status==='finished'?(pt?'Terminada':'Finished'):remote?.status==='stopped'?(pt?'Parada':'Stopped'):(pt?'Pronta':'Ready');
  const connection=view.direct?`${pt?'Direto':'Direct'}${view.rtt!==null?` · ${view.rtt} ms RTT`:''}`:(pt?'Cloud (reserva)':'Cloud backup');
  return <section aria-label={pt?'Controlo remoto do teatro':'Theater remote'} className="bg-black/40 backdrop-blur-md rounded-2xl border border-white/10 p-4 shadow-2xl">
    <div className="flex items-center justify-between gap-2 mb-2"><span className={`flex items-center gap-1.5 text-xs font-bold ${view.online?'text-green-300':'text-red-300'}`}><span className={`w-2 h-2 rounded-full ${view.online?'bg-green-400':'bg-red-400'}`}/>{view.online?connection:pt?'À espera do computador':'Waiting for laptop'}</span><span className="text-[11px] text-white/50 font-mono">{remote?`${remote.cueIndex+1}/${remote.total}`:''}</span></div>
    <div className="bg-black/35 rounded-xl border border-yellow-500/20 p-3 mb-3">
      <div className="flex items-center justify-between text-xs mb-1"><span className="text-red-200/60 uppercase tracking-wider">{pt?'Música atual':'Current song'}</span><span className={view.transitioning?'text-yellow-300':'text-green-300/80'}>{stateLabel}{view.transitioning?` · ${(view.transitionMs/1000).toFixed(1)}s`:''}</span></div>
      <h3 className="font-cinzel text-yellow-100 font-bold text-lg leading-tight break-words mb-3">{track?.title||(pt?'À espera da sessão':'Waiting for theater session')}</h3>
      <div className="h-2.5 bg-white/10 rounded-full overflow-hidden" role="progressbar" aria-label={pt?'Progresso':'Song progress'} aria-valuemin={0} aria-valuemax={remote?.duration||1} aria-valuenow={view.elapsed}><div className="h-full rounded-full bg-gradient-to-r from-yellow-600 to-yellow-300" style={{width:`${remote?.duration?100*view.elapsed/remote.duration:0}%`}}/></div>
      <div className="flex justify-between font-mono text-white/60 text-xs mt-2 tabular-nums"><span>{time(view.elapsed)}</span><span>{time(remote?.duration||0)}</span></div>
    </div>
    <button type="button" disabled={disabled} onClick={advance} className="w-full min-h-[150px] bg-gradient-to-br from-green-800 to-green-950 border-2 border-green-400/40 rounded-2xl shadow-lg active:scale-[0.98] transition-all flex items-center justify-center gap-4 text-4xl font-cinzel font-black text-yellow-100 disabled:opacity-40 disabled:cursor-not-allowed touch-manipulation">
      {view.pending&&!view.retry?(pt?'A ENVIAR':'SENDING'):view.pending&&view.retry?(pt?'REPETIR':'RETRY NEXT'):(pt?'SEGUINTE':'NEXT')} {view.pending&&!view.retry?<Loader2 className="w-9 h-9 animate-spin"/>:<SkipForward className="w-10 h-10" />}
    </button>
    <p role="status" className={`mt-3 text-center text-xs font-mono ${view.online?'text-green-300/80':'text-white/50'}`}>{!view.online?(pt?'A ligação não está disponível.':'Connection unavailable.'):!remote?.armed?(pt?'Inicia a música no computador':'Start the music on the laptop first'):view.pending?(view.retry?(pt?'Sem confirmação. Repete o mesmo comando.':'No confirmation. Retry the same command.'):(pt?'A aguardar confirmação…':'Waiting for confirmation…')):end?(pt?'Última música':'Last song'):view.result==='failed'?(pt?'Não tocou. Tenta novamente.':'Playback failed. Try again.'):view.result==='expired'?(pt?'Comando expirado. Toca novamente.':'Command expired. Tap Next again.'):view.result==='stale'?(pt?'A música mudou. Verifica antes de avançar.':'Cue changed. Check before advancing.'):remote?.status==='finished'?(pt?'Terminada · pronta para avançar':'Finished · ready for Next'):(pt?'Controlo silencioso':'Silent stage remote')}</p>
  </section>;
};
// iPad remains the full controller, including iPadOS desktop-user-agent mode.
const TheaterPlayer: React.FC = () => {
  const [phone] = useState(()=>/iPhone|iPod|Windows Phone|Android.*Mobile/i.test(navigator.userAgent));
  return phone ? <MobileTheater/> : <DesktopTheater/>;
};
export default TheaterPlayer;

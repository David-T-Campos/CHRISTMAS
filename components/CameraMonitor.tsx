import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Video, Monitor, Plus, VolumeX, Volume2, X, Maximize2, Minimize2, StopCircle, Radio, Eye, Aperture, Radar, Loader2, AlertCircle, MonitorOff, RotateCcw, Wifi, WifiOff, MessageSquare, Send, Sliders, Power } from 'lucide-react';
import { ElfCameraHost, ElfCameraViewer, type ViewerUpdate } from '../services/elfCameraSignal';
import { normalizeCode, validCode, normalizeBackupCode, validBackupCode } from '../services/elfCameraProtocol';
import { ElfCloudHost, ElfCloudViewer } from '../services/elfCloudPreview';
import { useLanguage } from '../contexts/LanguageContext';
import { createElfSpeechAudio, clampBoost, effectiveBoost, NORMAL_BOOST_MAX } from '../services/elfSpeechAudio';

// --- Types ---
type MonitorRole = 'idle' | 'camera' | 'viewer';
type ConnectionStatus = 'idle' | 'locating' | 'requesting' | 'receiving' | 'error' | 'success';

interface ConnectedCamera {
  id: string;
  peerId: string;
  stream: MediaStream | null;
  previewUrl?: string;
  backup?: boolean;
  isMuted: boolean;
  volume: number; // Normal audio boost, restored when speech clarity is off
  superHearing?: boolean;
  status?: 'live' | 'reconnecting' | 'error';
  message?: string;
  dataConnStatus: 'connected' | 'reconnecting' | 'disconnected';
}

const LATENCY_CATCHUP_THRESHOLD=1.0, LATENCY_CHECK_INTERVAL=1000;
// Explicitly labelled test feeds make it possible to test pairing without a
// physical camera. Normal Scout Elf operation always uses device hardware.
const TEST_FEED = new URLSearchParams(window.location.search).get('elf-test')==='1';
function makeTestStream(){
  const canvas=document.createElement('canvas');canvas.width=640;canvas.height=360;const ctx=canvas.getContext('2d')!;
  const paint=()=>{ctx.fillStyle='#15382b';ctx.fillRect(0,0,640,360);ctx.fillStyle='#fef3c7';ctx.font='bold 34px sans-serif';ctx.fillText('ELF EYES · TEST FEED',42,82);ctx.font='22px monospace';ctx.fillText(new Date().toLocaleTimeString(),42,134);ctx.fillStyle='#fbbf24';ctx.fillRect(42+((Date.now()/12)%480),220,30,30);};paint();const timer=setInterval(paint,100);const stream=canvas.captureStream(10);return{stream,stop:()=>clearInterval(timer)};
}
// --- Latency-Aware Video Player Component ---
const LiveVideoPlayer: React.FC<{
  stream: MediaStream;
  className?: string;
  muted?: boolean;
  onTrackLost?: () => void;
}> = ({ stream, className, muted = true, onTrackLost }) => {
  const vidRef = useRef<HTMLVideoElement>(null);
  const catchupIntervalRef = useRef<any>(null);

  useEffect(() => {
    const video = vidRef.current;
    if (!video || !stream) return;

    video.srcObject = stream;
    
    // Explicitly set muted to bypass autoplay restrictions on refresh
    video.muted = true;
    
    let retryTimer:ReturnType<typeof setTimeout>|undefined;
    const playPromise = video.play();
    if (playPromise) {
      playPromise.catch(() => {
        // Fallback for some browsers: try playing on next frame
        retryTimer=setTimeout(() => video.play().catch(() => {}), 100);
      });
    }

    // --- FIX 3: LATENCY CATCHUP ENGINE ---
    const catchUpToLive = () => {
      if (!video || video.paused || video.readyState < 2) return;
      
      if (video.buffered.length > 0) {
        const liveEdge = video.buffered.end(video.buffered.length - 1);
        const lag = liveEdge - video.currentTime;
        
        if (lag > LATENCY_CATCHUP_THRESHOLD) {
          video.currentTime = liveEdge - 0.1; // Jump to ~100ms behind live edge
        }
      }
    };

    // Catch up on various recovery events
    const handleCanPlay = () => catchUpToLive();
    const handlePlaying = () => catchUpToLive();
    const handleStalled = () => {
      catchUpToLive();
    };
    const handleWaiting = () => catchUpToLive();

    video.addEventListener('canplay', handleCanPlay);
    video.addEventListener('playing', handlePlaying);
    video.addEventListener('stalled', handleStalled);
    video.addEventListener('waiting', handleWaiting);

    // Periodic latency check
    catchupIntervalRef.current = setInterval(catchUpToLive, LATENCY_CHECK_INTERVAL);

    // --- FIX 2: TRACK MONITORING ---
    const videoTrack = stream.getVideoTracks()[0];
    const audioTrack = stream.getAudioTracks()[0];

    const handleTrackEnded = () => {
      onTrackLost?.();
    };

    const handleTrackMute = () => {
      // Don't immediately trigger onTrackLost - wait to see if it recovers
    };

    const handleTrackUnmute = () => {
      catchUpToLive();
    };

    videoTrack?.addEventListener('ended', handleTrackEnded);
    videoTrack?.addEventListener('mute', handleTrackMute);
    videoTrack?.addEventListener('unmute', handleTrackUnmute);

    return () => {
      video.removeEventListener('canplay', handleCanPlay);
      video.removeEventListener('playing', handlePlaying);
      video.removeEventListener('stalled', handleStalled);
      video.removeEventListener('waiting', handleWaiting);
      
      videoTrack?.removeEventListener('ended', handleTrackEnded);
      videoTrack?.removeEventListener('mute', handleTrackMute);
      videoTrack?.removeEventListener('unmute', handleTrackUnmute);
      
      if(retryTimer)clearTimeout(retryTimer);
      video.pause();video.srcObject=null;
      if (catchupIntervalRef.current) {
        clearInterval(catchupIntervalRef.current);
      }
    };
  }, [stream, onTrackLost]);

  return (
    <video
      ref={vidRef}
      className={`${className} pointer-events-none`}
      muted={true}
      playsInline
      autoPlay
      controls={false}
      style={{ WebkitUserSelect: 'none' }}
    />
  );
};

// --- Grid Item Component with Audio ---
const CameraGridItem: React.FC<{
  cam: ConnectedCamera;
  onExpand: () => void;
  onRemove: () => void;
  onToggleMute: () => void;
  onFlip: () => void;
  onRetry: () => void;
}> = ({ cam, onExpand, onRemove, onToggleMute, onFlip, onRetry }) => {
  const audioCtxRef = useRef<AudioContext | null>(null);
  const processingRef = useRef<ReturnType<typeof createElfSpeechAudio> | null>(null);
  const settingRef = useRef({volume:cam.volume, clarity:!!cam.superHearing});
  settingRef.current = {volume:cam.volume, clarity:!!cam.superHearing};

  // One receiver-side graph per unmuted feed; never touch the Scout microphone.
  useEffect(() => {
    const stream=cam.stream;
    if(cam.isMuted||cam.backup||!stream||cam.status!=='live')return;
    let disposed=false;
    const initAudio=()=>{
      if(disposed||audioCtxRef.current||!stream.getAudioTracks().some(t=>t.readyState==='live'))return;
      try{
        const AudioContextClass=window.AudioContext||(window as any).webkitAudioContext;
        const ctx:AudioContext=new AudioContextClass();
        audioCtxRef.current=ctx;
        const source=ctx.createMediaStreamSource(stream);
        const processing=createElfSpeechAudio(ctx,source);
        processingRef.current=processing;
        // A short ramp avoids a jump when the receiver is unmuted.
        processing.setMode(settingRef.current.volume,settingRef.current.clarity);
        if(ctx.state==='suspended')void ctx.resume().catch(()=>{});
      }catch(e){console.error('Camera audio unavailable',e);if(audioCtxRef.current)void audioCtxRef.current.close().catch(()=>{});audioCtxRef.current=null;}
    };
    const resume=()=>{const ctx=audioCtxRef.current;if(ctx?.state==='suspended')void ctx.resume().catch(()=>{});};
    initAudio();
    stream.addEventListener('addtrack',initAudio);
    document.addEventListener('pointerdown',resume);
    document.addEventListener('keydown',resume);
    return()=>{
      disposed=true;stream.removeEventListener('addtrack',initAudio);
      document.removeEventListener('pointerdown',resume);document.removeEventListener('keydown',resume);
      processingRef.current?.disconnect();processingRef.current=null;
      const ctx=audioCtxRef.current;audioCtxRef.current=null;
      if(ctx&&ctx.state!=='closed')void ctx.close().catch(()=>{});
    };
  },[cam.stream,cam.isMuted,cam.backup,cam.status]);

  useEffect(()=>{
    processingRef.current?.setMode(cam.volume,!!cam.superHearing);
  },[cam.volume,cam.superHearing]);

  return (
    <div className="relative group overflow-hidden bg-black rounded-lg border-2 border-amber-900/50 hover:border-amber-500/50 shadow-lg transition-all duration-300 w-full h-full">
      {cam.backup&&cam.previewUrl?<img src={cam.previewUrl} className="w-full h-full object-cover" alt="Encrypted cloud camera preview"/>:cam.stream?<LiveVideoPlayer stream={cam.stream} className="w-full h-full object-cover" muted={true}/>:null}

      {cam.status&&cam.status!=='live'&&<div className="absolute inset-0 z-20 bg-black/70 flex flex-col items-center justify-center gap-2 text-center px-4"><span className="text-amber-200 font-bold text-sm">{cam.message||'Reconnecting…'}</span><button type="button" className="px-3 py-2 bg-amber-800 rounded-lg text-white text-xs font-bold" onClick={onRetry}>Retry connection</button><button type="button" className="text-xs text-white/70" onClick={onRemove}>Remove feed</button></div>}
      {/* Overlay Controls */}
      <div className="absolute top-0 left-0 right-0 p-3 bg-gradient-to-b from-black/80 to-transparent flex justify-between items-start opacity-100 md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100 transition-opacity z-10">
        <div className="flex items-center gap-2">
          <div className="bg-red-600/90 text-white text-[10px] font-bold px-2 py-0.5 rounded-sm flex items-center gap-1 border border-red-400">
            <Radio className="w-3 h-3 animate-pulse text-white" /> {cam.backup?'CLOUD · 1 FPS':'LIVE'}
          </div>
          {/* Data Connection Status Indicator */}
          <div className={`text-[10px] font-bold px-2 py-0.5 rounded-sm flex items-center gap-1 border ${
            cam.dataConnStatus === 'connected' 
              ? 'bg-emerald-600/90 border-emerald-400 text-white' 
              : cam.dataConnStatus === 'reconnecting'
              ? 'bg-yellow-600/90 border-yellow-400 text-white'
              : 'bg-gray-600/90 border-gray-400 text-gray-300'
          }`}>
            {cam.dataConnStatus === 'connected' ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
          </div>
        </div>
        <div className="flex gap-2">
          <button onClick={onFlip} className="p-1.5 bg-black/60 hover:bg-amber-500/80 rounded-full text-white backdrop-blur-md transition-colors border border-white/10" title="Flip Camera">
            <RotateCcw className="w-4 h-4" />
          </button>
          <button onClick={onToggleMute} disabled={cam.backup} aria-label="Toggle camera audio" className="p-1.5 bg-black/60 hover:bg-emerald-500/80 rounded-full text-white backdrop-blur-md transition-colors border border-white/10">
            {cam.isMuted ? <VolumeX className="w-4 h-4 text-red-400" /> : <Volume2 className="w-4 h-4 text-emerald-400" />}
          </button>
          <button onClick={onExpand} aria-label="Expand camera" className="p-1.5 bg-black/60 hover:bg-emerald-500/80 rounded-full text-white backdrop-blur-md transition-colors border border-white/10">
            <Maximize2 className="w-4 h-4" />
          </button>
          <button onClick={onRemove} aria-label="Remove camera" className="p-1.5 bg-black/60 hover:bg-red-600 rounded-full text-white backdrop-blur-md transition-colors border border-white/10">
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="absolute bottom-3 left-3 bg-black/70 px-2 py-1 rounded text-xs font-mono text-amber-300 backdrop-blur-sm border border-amber-500/30 z-10">
        [{cam.backup?'CLOUD PREVIEW':cam.id}]
      </div>
    </div>
  );
};

// --- Expanded View Portal ---
const ExpandedCameraView: React.FC<{
  cam: ConnectedCamera;
  onClose: () => void;
  onToggleMute: () => void;
  onFlip: () => void;
  onUpdateVolume: (val: number) => void;
  onToggleSuperHearing: () => void;
  onSendMessage: (text: string) => void;
}> = ({ cam, onClose, onToggleMute, onFlip, onUpdateVolume, onToggleSuperHearing, onSendMessage }) => {
  const [message, setMessage] = useState('');
  const {language}=useLanguage();
  const pt=language==='pt';
  const hasAudio=!cam.backup&&!!cam.stream?.getAudioTracks().some(t=>t.readyState==='live');
  const audioDisabled=!hasAudio||cam.status!=='live';

  useEffect(() => {
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = '';
    };
  }, []);

  const handleSend = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (message.trim()) {
      onSendMessage(message.trim());
      setMessage('');
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[9999] bg-black flex flex-col items-center justify-center animate-fade-in w-screen h-screen">
      
      {/* Top Header */}
      <div className="absolute top-0 left-0 right-0 z-10 p-4 flex items-center justify-between bg-gradient-to-b from-black/90 to-transparent">
        <div className="flex items-center gap-3">
          <div className="w-3 h-3 bg-red-600 rounded-full animate-pulse shadow-[0_0_10px_red]"></div>
          <span className="text-amber-500 font-mono tracking-[0.2em] font-bold text-lg hidden md:block">
            SECURE CHANNEL // {cam.backup?'CLOUD · NO AUDIO':cam.id}
          </span>
           <span className="text-amber-500 font-mono tracking-[0.2em] font-bold text-sm md:hidden">
            {cam.backup?'CLOUD':cam.id}
          </span>
          {cam.dataConnStatus !== 'connected' && (
            <span className={`text-xs font-mono animate-pulse ${cam.dataConnStatus === 'reconnecting' ? 'text-yellow-400' : 'text-red-500'}`}>
              (CTRL: {cam.dataConnStatus.toUpperCase()})
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 md:gap-4">
          <button
            onClick={onFlip}
            className="bg-white/10 hover:bg-white/20 text-white p-2 rounded-full border border-white/20 transition-all flex items-center gap-2 md:px-4"
          >
            <RotateCcw className="w-5 h-5" />
            <span className="text-xs font-bold uppercase hidden md:block">FLIP</span>
          </button>

          <button
            onClick={onToggleMute}
            disabled={audioDisabled}
            className={`flex items-center gap-2 px-3 md:px-4 py-2 rounded-full border backdrop-blur-md transition-all
              ${cam.isMuted
                ? 'bg-red-900/40 border-red-500/50 text-red-300'
                : 'bg-emerald-900/40 border-emerald-500/50 text-emerald-300'}
            `}
          >
            {cam.isMuted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
            <span className="text-xs font-bold uppercase hidden md:block">{cam.backup?'NO AUDIO':cam.isMuted ? 'MUTED' : 'AUDIO ON'}</span>
          </button>

          <button
            onClick={onClose}
            className="bg-white/10 hover:bg-white/20 text-white p-2 rounded-full border border-white/20 transition-all"
          >
            <Minimize2 className="w-6 h-6" />
          </button>
        </div>
      </div>

      {cam.backup&&cam.previewUrl?<img src={cam.previewUrl} className="w-full h-full object-contain" alt="Encrypted cloud camera preview · video only"/>:cam.stream?<LiveVideoPlayer stream={cam.stream} className="w-full h-full object-contain" muted={true}/>:null}

      {/* Bottom Controls Bar */}
      <div className="absolute bottom-0 left-0 right-0 p-4 md:p-6 bg-gradient-to-t from-black/95 via-black/80 to-transparent flex flex-col md:flex-row items-end md:items-center justify-between gap-4">
        
        {/* Message Input */}
        <form onSubmit={handleSend} className="w-full md:w-auto flex-1 max-w-lg flex items-center gap-2">
            <div className="relative flex-1 group">
                <input 
                    type="text" 
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder={cam.dataConnStatus === 'connected' ? "SEND ORDER TO SCOUT..." : "CONNECTING TO SCOUT..."}
                    className="w-full bg-black/50 border border-amber-500/30 text-amber-100 rounded-lg pl-10 pr-4 py-3 text-sm focus:outline-none focus:border-amber-400 focus:bg-black/80 font-mono tracking-widest uppercase transition-all disabled:opacity-50"
                    disabled={cam.dataConnStatus !== 'connected'}
                />
                <MessageSquare className="absolute left-3 top-1/2 -translate-y-1/2 text-amber-500/50 w-4 h-4 group-focus-within:text-amber-400" />
            </div>
            <button 
                type="submit"
                disabled={!message.trim() || cam.dataConnStatus !== 'connected'}
                className={`p-3 rounded-lg border transition-colors shadow-lg flex items-center justify-center min-w-[50px]
                    ${!message.trim() || cam.dataConnStatus !== 'connected'
                        ? 'bg-gray-800 text-gray-500 border-gray-700 cursor-not-allowed' 
                        : 'bg-amber-700 hover:bg-amber-600 text-white border-amber-500/30 shadow-amber-900/20'
                    }
                `}
            >
                {cam.dataConnStatus === 'reconnecting' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            </button>
        </form>
        
        {/* Audio Boost Controls */}
        <div className="flex flex-col items-end gap-2 w-full md:w-auto bg-black/40 p-3 rounded-xl border border-white/10 backdrop-blur-sm">
             <div className="flex items-center gap-2 mb-1 w-full justify-between">
                <div className="flex items-center gap-2">
                    <Sliders className="w-4 h-4 text-emerald-400" />
                    <span className="text-[10px] text-emerald-200 font-bold uppercase tracking-widest">Audio Boost</span>
                </div>
                <span className="text-xs font-mono text-emerald-400 font-bold">{Math.round(effectiveBoost(cam.volume,!!cam.superHearing) * 100)}%</span>
             </div>
             
             <div className="flex items-center gap-3 w-full">
                 <input 
                    type="range"
                    min="0"
                    max={NORMAL_BOOST_MAX}
                    aria-label="Audio Boost"
                    disabled={audioDisabled||!!cam.superHearing}
                    step="0.1"
                    value={cam.volume}
                    onChange={(e) => onUpdateVolume(parseFloat(e.target.value))}
                    className="w-full md:w-48 accent-emerald-500 h-2 bg-emerald-900/30 rounded-lg appearance-none cursor-pointer"
                 />
                 <button 
                    onClick={() => onUpdateVolume(4.0)} // Quick boost to 400%
                    disabled={audioDisabled||!!cam.superHearing}
                    className="text-[10px] bg-emerald-900/50 text-emerald-300 px-2 py-1 rounded border border-emerald-500/30 hover:bg-emerald-800 transition-colors font-bold"
                 >
                    BOOST
                 </button>
                 <button type="button" onClick={onToggleSuperHearing} aria-pressed={!!cam.superHearing} disabled={audioDisabled}
                   className={`whitespace-nowrap text-[10px] px-3 py-2 rounded border font-bold transition-colors disabled:opacity-40 ${cam.superHearing?'bg-emerald-500 text-black border-emerald-300':'bg-emerald-900/50 text-emerald-300 border-emerald-500/30 hover:bg-emerald-800'}`}>
                    {pt?'SUPER AUDIÇÃO':'SUPER HEARING'}
                 </button>
             </div>
             <p className="text-[10px] text-emerald-200/70 text-right" role="status">{audioDisabled?(pt?'Sem áudio disponível':'Audio unavailable'):cam.superHearing?(pt?'Clareza de voz · picos limitados':'Speech clarity · peaks limited'):(pt?'Ativa para tornar a fala mais clara':'Enable to clarify captured speech')}{hasAudio&&cam.isMuted?(pt?' · Som desligado':' · Muted'):''}</p>
        </div>

      </div>
    </div>,
    document.body
  );
};

// --- MAIN COMPONENT ---
const CameraMonitor: React.FC = () => {
  const { t,language } = useLanguage();
  const pt=language==='pt',T=(en:string,port:string)=>pt?port:en;
  // Viewer restoration is safe: each join constructs its own real connection.
  // Camera permission/capture is requested only after a deliberate Scout click.
  const [role,setRole]=useState<MonitorRole>(()=>localStorage.getItem('monitor_role')==='viewer'?'viewer':'idle');
  const [connStatus,setConnStatus]=useState<ConnectionStatus>('idle'),[connMessage,setConnMessage]=useState('');
  const [myFeedId,setMyFeedId]=useState(''),[localStream,setLocalStream]=useState<MediaStream|null>(null),[activeViewers,setActiveViewers]=useState<string[]>([]);
  const [scoutReady,setScoutReady]=useState(false),[scoutMessage,setScoutMessage]=useState(''),[isStealthMode,setIsStealthMode]=useState(false),[incomingMessage,setIncomingMessage]=useState<string|null>(null);
  const [targetIdInput,setTargetIdInput]=useState(''),[connectedCameras,setConnectedCameras]=useState<ConnectedCamera[]>([]),[expandedCameraId,setExpandedCameraId]=useState<string|null>(null);
  const [backupCode,setBackupCode]=useState(''),[backupStatus,setBackupStatus]=useState('');
  const cloudHost=useRef<ElfCloudHost|null>(null);
  const host=useRef<ElfCameraHost|null>(null),viewers=useRef(new Map<string,ElfCameraViewer|ElfCloudViewer>()),joining=useRef(''),readyFeeds=useRef(new Set<string>());
  const localStreamRef=useRef<MediaStream|null>(null),facingModeRef=useRef<'user'|'environment'>('environment'),generation=useRef(0),flipping=useRef(false),starting=useRef(false),testStop=useRef<(()=>void)|null>(null);
  const wantWakeLockRef=useRef(false),wakeLockRef=useRef<any>(null),stealthTapRef=useRef({time:0}),messageTimeoutRef=useRef<ReturnType<typeof setTimeout>|null>(null);
  const updateLocalStream=(stream:MediaStream|null)=>{localStreamRef.current=stream;setLocalStream(stream);};
  const requestWakeLock=async()=>{if(!wantWakeLockRef.current||document.visibilityState!=='visible')return;try{if((navigator as any).wakeLock&&(!wakeLockRef.current||wakeLockRef.current.released)){const lock=await (navigator as any).wakeLock.request('screen');if(wantWakeLockRef.current)wakeLockRef.current=lock;else void lock.release().catch(()=>{});}}catch{}};
  const cleanup=()=>{++generation.current;starting.current=false;flipping.current=false;wantWakeLockRef.current=false;host.current?.close();host.current=null;cloudHost.current?.close();cloudHost.current=null;for(const remote of viewers.current.values())remote.close();viewers.current.clear();joining.current='';readyFeeds.current.clear();localStreamRef.current?.getTracks().forEach(x=>x.stop());localStreamRef.current=null;testStop.current?.();testStop.current=null;try{void wakeLockRef.current?.release().catch(()=>{});}catch{}wakeLockRef.current=null;if(messageTimeoutRef.current)clearTimeout(messageTimeoutRef.current);};
  useEffect(()=>{localStorage.setItem('monitor_role',role);},[role]);
  useEffect(()=>{const visible=()=>{if(document.visibilityState==='visible')void requestWakeLock();};document.addEventListener('visibilitychange',visible);window.addEventListener('pagehide',cleanup);return()=>{document.removeEventListener('visibilitychange',visible);window.removeEventListener('pagehide',cleanup);cleanup();};},[]);
  const exitRole=()=>{cleanup();setLocalStream(null);setMyFeedId('');setScoutReady(false);setBackupCode('');setBackupStatus('');setConnectedCameras([]);setActiveViewers([]);setExpandedCameraId(null);setIncomingMessage(null);setIsStealthMode(false);setConnMessage('');setConnStatus('idle');setRole('idle');};
  const getCamera=async(mode:'user'|'environment',audio=true)=>{
    const video={facingMode:{ideal:mode},width:{ideal:1280},height:{ideal:720},frameRate:{ideal:30,max:30}};
    if(!navigator.mediaDevices?.getUserMedia)throw Error('Camera permission is unavailable. Open this site using HTTPS.');
    if(!audio)return navigator.mediaDevices.getUserMedia({video,audio:false});
    try{return await navigator.mediaDevices.getUserMedia({video,audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false}});}
    catch(e){return navigator.mediaDevices.getUserMedia({video,audio:false});}
  };
  const handleIncomingMessage=(text:string)=>{setIncomingMessage(text);if(messageTimeoutRef.current)clearTimeout(messageTimeoutRef.current);messageTimeoutRef.current=setTimeout(()=>setIncomingMessage(null),10000);try{navigator.vibrate?.([200,100,200]);}catch{}};
  const switchCamera=async()=>{
    if(flipping.current||!host.current||TEST_FEED)return;const old=localStreamRef.current;if(!old)return;flipping.current=true;const token=generation.current,mode=facingModeRef.current==='environment'?'user':'environment';
    let next:MediaStream|null=null;try{
      try{next=await getCamera(mode,false);}catch{old.getVideoTracks().forEach(t=>t.stop());next=await getCamera(mode,false);}
      if(token!==generation.current){next.getTracks().forEach(t=>t.stop());return;}
      const combined=new MediaStream([...next.getVideoTracks(),...old.getAudioTracks().filter(t=>t.readyState==='live')]);await host.current?.replaceStream(combined);if(token!==generation.current){combined.getTracks().forEach(t=>t.stop());return;}
      cloudHost.current?.replaceStream(combined);updateLocalStream(combined);facingModeRef.current=mode;old.getVideoTracks().forEach(t=>t.stop());setScoutMessage(T('Camera flipped','Câmara invertida'));
    }catch{if(token===generation.current){setScoutMessage(T('Could not switch camera','Não foi possível mudar a câmara'));if(!old.getVideoTracks().some(t=>t.readyState==='live')){try{const recover=await getCamera(facingModeRef.current,false);if(token!==generation.current){recover.getTracks().forEach(t=>t.stop());return;}const stream=new MediaStream([...recover.getVideoTracks(),...old.getAudioTracks().filter(t=>t.readyState==='live')]);await host.current?.replaceStream(stream);cloudHost.current?.replaceStream(stream);updateLocalStream(stream);}catch{setScoutMessage(T('Camera stopped. Exit and restart Scout Elf.','Câmara parada. Reinicia o Elfo.'));}}}}finally{flipping.current=false;}
  };
  const startCamera=async()=>{
    if(starting.current||host.current)return;starting.current=true;const token=++generation.current;setRole('camera');setScoutReady(false);setMyFeedId('');setScoutMessage(T('Starting camera…','A iniciar a câmara…'));setConnMessage('');
    try{let stream:MediaStream;if(TEST_FEED){const test=makeTestStream();stream=test.stream;testStop.current=test.stop;}else stream=await getCamera(facingModeRef.current);
      if(token!==generation.current){stream.getTracks().forEach(t=>t.stop());return;}if(!stream.getVideoTracks().length)throw Error('No camera found');updateLocalStream(stream);wantWakeLockRef.current=true;void requestWakeLock();
      const server=new ElfCameraHost(stream,status=>{if(token!==generation.current)return;setMyFeedId(status.code);setScoutReady(status.ready);setScoutMessage(status.message);setActiveViewers(Array.from({length:status.viewers},(_,i)=>String(i)));},command=>{if(command.type==='SWITCH_CAMERA')void switchCamera();else if(command.type==='MESSAGE'&&command.text)handleIncomingMessage(command.text);});host.current=server;await server.start();
    }catch(err){if(token===generation.current){exitRole();setConnStatus('error');setConnMessage((err as Error)?.message||T('Camera unavailable. Allow camera access and retry.','Câmara indisponível. Permite acesso e tenta novamente.'));}}
    finally{if(token===generation.current)starting.current=false;}
  };
  const toggleBackup=()=>{if(cloudHost.current){cloudHost.current.close();cloudHost.current=null;setBackupCode('');setBackupStatus('');return;}if(!localStreamRef.current)return;setBackupStatus(T('Starting encrypted preview…','A iniciar pré-visualização encriptada…'));const backup=new ElfCloudHost(localStreamRef.current,(status,code)=>{if(cloudHost.current===backup){setBackupStatus(status);setBackupCode(code);}},command=>{if(command.type==='SWITCH_CAMERA')void switchCamera();else if(command.type==='MESSAGE'&&command.text)handleIncomingMessage(command.text);});cloudHost.current=backup;void backup.start();};
  const handleStealthTap=()=>{const now=Date.now();if(now-stealthTapRef.current.time<350)setIsStealthMode(false);stealthTapRef.current.time=now;};
  const stopCamera=exitRole;
  const initViewer=()=>{setRole('viewer');setConnStatus('idle');setConnMessage('');};
  const onViewerUpdate=(code:string,update:ViewerUpdate)=>{
    if(!viewers.current.has(code))return;
    if(update.state==='live'&&(update.stream||update.previewUrl)){readyFeeds.current.add(code);setConnectedCameras(prev=>{const exists=prev.find(x=>x.id===code);const row:ConnectedCamera={id:code,peerId:code,stream:update.stream,previewUrl:update.previewUrl,backup:update.backup,isMuted:update.backup?true:exists?.isMuted??true,volume:exists?.volume??1,superHearing:!update.backup&&(exists?.superHearing??false),dataConnStatus:update.control?'connected':'reconnecting',status:'live'};return exists?prev.map(x=>x.id===code?row:x):[...prev,row];});if(joining.current===code){joining.current='';setTargetIdInput('');setConnStatus('idle');setConnMessage('');}return;}
    setConnectedCameras(prev=>prev.map(x=>x.id===code?{...x,superHearing:false,status:update.state==='error'?'error':'reconnecting',message:update.message,dataConnStatus:update.state==='error'?'disconnected':'reconnecting'}:x));
    if(joining.current===code){setConnStatus(update.state==='error'?'error':update.state==='locating'?'locating':'requesting');setConnMessage(update.message);if(update.state==='error')joining.current='';}
  };
  const requestFeed=(event?:React.FormEvent)=>{event?.preventDefault();const code=normalizeBackupCode(targetIdInput);if(!validCode(code)&&!validBackupCode(code)){setConnStatus('error');setConnMessage(T('Enter the 4-character code or 20-character cloud code.','Insere o código de 4 caracteres ou o código cloud de 20 caracteres.'));return;}if(joining.current)return;if(readyFeeds.current.has(code)){setConnMessage(T('Feed already added.','Feed já adicionado.'));setConnStatus('success');return;}
    viewers.current.get(code)?.close();joining.current=code;const client=validBackupCode(code)?new ElfCloudViewer(code,update=>onViewerUpdate(code,update)):new ElfCameraViewer(code,update=>onViewerUpdate(code,update));viewers.current.set(code,client);setConnStatus('locating');setConnMessage(T('Finding Scout Elf…','A procurar o Elfo…'));client.start();};
  const retryFeed=(code:string)=>{const remote=viewers.current.get(code);if(remote){remote.retryNow();}};
  const removeCamera=(code:string)=>{viewers.current.get(code)?.close();viewers.current.delete(code);readyFeeds.current.delete(code);if(joining.current===code){joining.current='';setConnStatus('idle');setConnMessage('');}setConnectedCameras(prev=>prev.filter(x=>x.id!==code));setExpandedCameraId(prev=>prev===code?null:prev);};
  const toggleMute=(code:string)=>setConnectedCameras(prev=>prev.map(x=>x.id===code?{...x,isMuted:!x.isMuted}:x));
  const updateVolume=(code:string,volume:number)=>setConnectedCameras(prev=>prev.map(x=>x.id===code?{...x,volume:clampBoost(volume)}:x));
  const toggleSuperHearing=(code:string)=>setConnectedCameras(prev=>prev.map(x=>x.id===code&&!x.backup&&x.status==='live'&&x.stream?.getAudioTracks().some(t=>t.readyState==='live')?{...x,superHearing:!x.superHearing}:x));
  const sendFlipCommand=(code:string)=>{if(!viewers.current.get(code)?.send({type:'SWITCH_CAMERA'})){setConnStatus('error');setConnMessage(T('Camera control is reconnecting.','Controlo da câmara a reconectar.'));}};
  const sendTextMessage=(code:string,text:string)=>{if(!viewers.current.get(code)?.send({type:'MESSAGE',text:text.slice(0,300)})){setConnStatus('error');setConnMessage(T('Camera control is reconnecting.','Controlo da câmara a reconectar.'));}};

  // --- RENDER ---
  return (
    <div className="bg-gradient-to-br from-amber-900/90 to-amber-800/80 backdrop-blur-xl border border-amber-300/40 rounded-3xl p-6 shadow-2xl col-span-1 md:col-span-2 lg:col-span-3 min-h-[400px] flex flex-col relative overflow-hidden transition-all duration-300">
      
      {/* --- FIX: SCOUT ELF CAMERA PORTAL OVERLAY --- */}
      {role === 'camera' && createPortal(
        <div className="fixed inset-0 z-[100] bg-black flex flex-col animate-fade-in overflow-hidden">


          {isStealthMode && (
            <div
              className="fixed inset-0 z-[200] bg-black cursor-pointer touch-manipulation"
              onClick={handleStealthTap}
            ><div className="absolute top-5 left-5 text-xs font-mono text-red-400">● LIVE · {T('Tap twice to restore preview','Dois toques para restaurar')}</div></div>
          )}

          <div className="relative flex-1 bg-black overflow-hidden group">
            {localStream && (
              <LiveVideoPlayer
                stream={localStream}
                className="w-full h-full object-cover"
                muted={true}
              />
            )}

            {/* INCOMING MESSAGE OVERLAY */}
            {incomingMessage && (
                <div className="absolute inset-0 z-50 flex items-center justify-center p-6 bg-red-900/40 animate-pulse-slow">
                    <div className="bg-black/90 border-2 border-red-500 rounded-2xl p-6 w-full max-w-md shadow-[0_0_50px_rgba(220,38,38,0.5)]">
                        <div className="flex items-center gap-3 mb-4 border-b border-red-500/30 pb-2">
                            <AlertCircle className="w-8 h-8 text-red-500 animate-bounce" />
                            <h3 className="text-xl font-black text-red-500 tracking-widest font-mono">MISSION ORDER</h3>
                        </div>
                        <p className="text-3xl font-bold text-white text-center uppercase tracking-wider font-cinzel leading-tight">
                            {incomingMessage}
                        </p>
                        <button 
                          onClick={() => setIncomingMessage(null)}
                          className="w-full mt-6 bg-red-600 hover:bg-red-500 text-white font-bold py-3 rounded-lg uppercase tracking-widest"
                        >
                            ACKNOWLEDGE
                        </button>
                    </div>
                </div>
            )}

            <div className="absolute inset-4 border-2 border-white/30 rounded-lg pointer-events-none">
              <div className="absolute top-0 left-0 w-8 h-8 border-t-4 border-l-4 border-red-500 rounded-tl-lg"></div>
              <div className="absolute top-0 right-0 w-8 h-8 border-t-4 border-r-4 border-red-500 rounded-tr-lg"></div>
              <div className="absolute bottom-0 left-0 w-8 h-8 border-b-4 border-l-4 border-red-500 rounded-bl-lg"></div>
              <div className="absolute bottom-0 right-0 w-8 h-8 border-b-4 border-r-4 border-red-500 rounded-br-lg"></div>
            </div>

            <div className="absolute top-8 left-8 flex items-center gap-3">
              <div className="w-4 h-4 bg-red-600 rounded-full animate-pulse shadow-[0_0_15px_red] border border-red-400"></div>
              <span className="text-red-500 font-mono font-bold tracking-[0.2em] drop-shadow-md">{TEST_FEED?'TEST FEED':t('recording')}</span>
            </div>

            <div className="absolute top-8 right-8">
              <div className="bg-black/40 backdrop-blur-md border border-amber-500/50 px-5 py-3 rounded-lg shadow-lg">
                <p className="text-[10px] text-amber-400 uppercase tracking-widest mb-1 font-bold">{t('feedId')}</p>
                <p className="text-4xl font-mono font-black text-white tracking-[0.2em] drop-shadow-lg">{scoutReady?myFeedId:'····'}</p><p className="text-xs text-amber-100 mt-2 max-w-[190px]" role="status">{scoutMessage}</p>
              </div>
              <button type="button" className="mt-2 text-xs text-white bg-black/80 border border-amber-500/60 px-3 py-2 rounded-lg" onClick={toggleBackup} disabled={!localStream}>{backupStatus?T('Stop cloud preview','Parar preview cloud'):T('Enable cloud preview','Ativar preview cloud')}</button>
              {backupStatus&&<div className="bg-black/80 rounded-lg p-2 mt-1 text-xs text-amber-100 max-w-[260px]"><p role="status">{backupStatus}</p>{backupCode&&<><p className="font-mono break-all text-base font-bold mt-1" data-testid="cloud-preview-code">{backupCode}</p><button className="text-xs underline mt-1" onClick={()=>void navigator.clipboard.writeText(backupCode).catch(()=>{})}>Copy cloud code</button></>}<p className="text-[10px] mt-1">{T('Encrypted backup · 1 fps · no audio','Reserva encriptada · 1 fps · sem áudio')}</p></div>}
              <p className="text-[10px] text-red-500 font-bold uppercase tracking-widest mt-2 text-right bg-black/50 p-1 rounded">
                 Keep this page open · do not lock screen
              </p>
            </div>

            <div className="absolute bottom-32 left-0 right-0 flex items-center justify-center gap-4 px-4">
              <button
                onClick={() => setIsStealthMode(true)}
                className="bg-black/60 border border-white/20 text-white px-4 py-2 rounded-full flex items-center gap-2 backdrop-blur-md"
              >
                <MonitorOff className="w-4 h-4" />
                <span className="text-xs font-bold uppercase">{t('stealthMode')}</span>
              </button>

              <button type="button" onClick={()=>void switchCamera()} disabled={TEST_FEED||!scoutReady} className="bg-black/60 border border-white/20 text-white px-4 py-2 rounded-full flex items-center gap-2 backdrop-blur-md disabled:opacity-40"><RotateCcw className="w-4 h-4"/><span className="text-xs font-bold uppercase">{T('Flip','Inverter')}</span></button>
              {activeViewers.length > 0 && (
                <div className="bg-emerald-900/80 px-4 py-2 rounded-full border border-emerald-500/50 flex items-center gap-2">
                  <Eye className="w-4 h-4 text-emerald-300" />
                  <span className="text-emerald-100 text-xs font-bold uppercase tracking-wider">
                    {activeViewers.length} {t('viewer')}{activeViewers.length > 1 ? 's' : ''}
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="h-32 bg-gradient-to-t from-black to-transparent absolute bottom-0 w-full flex items-center justify-center pb-8 pt-12">
            <button onClick={stopCamera} className="flex flex-col items-center gap-2 group transition-all">
              <div className="rounded-full bg-red-600/20 p-2 border border-red-500/50 group-hover:bg-red-600/40 group-hover:scale-110 transition-all">
                <Power className="w-12 h-12 text-red-500 group-hover:text-red-400 transition-colors" />
              </div>
              <span className="text-xs text-red-400 font-bold uppercase tracking-widest bg-black/50 px-2 py-1 rounded">
                {t('exitFeed')}
              </span>
            </button>
          </div>
        </div>,
        document.body
      )}

      {/* --- NORMAL UI: CARD COMPONENT --- */}
      <div className="absolute top-0 right-0 w-64 h-64 bg-amber-500/10 rounded-full blur-[80px] pointer-events-none"></div>
      <div className="absolute bottom-0 left-0 w-64 h-64 bg-yellow-500/10 rounded-full blur-[80px] pointer-events-none"></div>

      {/* Header */}
      <div className="flex items-center justify-between mb-6 border-b border-amber-200/30 pb-4 relative z-10 shrink-0">
        <div className="flex items-center gap-3">
          <div className="bg-amber-600/20 p-2 rounded-full border border-amber-500/50">
            <Eye className="text-amber-300 w-6 h-6" />
          </div>
          <div>
            <h2 className="text-2xl font-bold text-white tracking-wide font-cinzel">{t('cameraMonitor')}</h2>
            <p className="text-amber-200/70 text-xs uppercase tracking-wider">{t('elfEyes')}</p>
          </div>
        </div>

        {role === 'viewer' && (
          <div className="flex flex-wrap items-center justify-end gap-3 animate-fade-in-up">
            {connStatus !== 'idle' && (
              <div role="status" className={`flex items-center gap-2 text-xs font-bold uppercase tracking-wider px-3 py-1.5 rounded-lg border backdrop-blur-md max-w-[240px]
                ${connStatus === 'error' ? 'bg-red-950/40 text-red-300 border-red-500/30' : 'bg-emerald-950/40 text-emerald-300 border-emerald-500/30'}
              `}>
                {(connStatus === 'locating' || connStatus === 'requesting') && <Loader2 className="w-3 h-3 animate-spin" />}
                {connStatus === 'error' && <AlertCircle className="w-3 h-3" />}
                {connMessage}
              </div>
            )}

            <form onSubmit={requestFeed} className="relative group flex items-center shadow-lg">
              <input
                type="text"
                maxLength={24}
                placeholder="CODE"
                value={targetIdInput}
                onChange={(e) => setTargetIdInput(normalizeBackupCode(e.target.value))}
                aria-label="Sleigh Code" autoCapitalize="characters" autoComplete="off" spellCheck={false}
                disabled={connStatus !== 'idle' && connStatus !== 'error' && connStatus !== 'success'}
                className="bg-black/60 border border-emerald-500/30 rounded-l-lg pl-3 pr-2 py-2 text-sm text-emerald-100 placeholder-emerald-700 focus:outline-none focus:border-emerald-400 focus:bg-black/80 uppercase font-mono w-24 focus:w-40 tracking-widest transition-all disabled:opacity-50"
              />
              <button
                type="submit" aria-label="Connect camera"
                disabled={![4,20].includes(targetIdInput.length)||!!joining.current}
                className="bg-emerald-700 hover:bg-emerald-600 disabled:bg-emerald-900 disabled:cursor-not-allowed text-white px-3 py-2 rounded-r-lg border-y border-r border-emerald-500/30 transition-colors flex items-center justify-center"
              >
                <Plus className="w-4 h-4" />
              </button>
            </form>

            <div className="h-6 w-px bg-amber-500/20 mx-2"></div>

            <button onClick={exitRole} className="text-red-300 hover:text-white text-xs uppercase font-bold px-3 py-2 bg-red-900/20 hover:bg-red-900/40 rounded-lg border border-red-500/20 transition-all">
              {t('close')}
            </button>
          </div>
        )}
      </div>

      {role==='idle'&&connMessage&&<p role="alert" className="text-red-200 text-sm mb-3">{connMessage}</p>}
      {/* Content Area */}
      <div className="flex-1 relative z-10 flex flex-col min-h-0">
        {role === 'camera' && (
          <div className="h-full flex flex-col items-center justify-center gap-4 py-8 animate-fade-in opacity-50">
             <Radar className="w-20 h-20 text-amber-500/30 animate-spin-slow" />
             <p className="text-amber-200 font-mono text-sm uppercase tracking-[0.2em] animate-pulse">Scout Elf Operations in Progress</p>
          </div>
        )}

        {role === 'idle' && (
          <div className="flex-1 flex items-center justify-center w-full py-4 animate-fade-in-up">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-8 w-full h-full max-h-[500px]">
              <button
                onClick={()=>void startCamera()}
                className="group relative flex flex-col items-center justify-center gap-6 bg-gradient-to-b from-emerald-950/40 to-black/60 border border-emerald-500/30 hover:border-emerald-400 hover:bg-emerald-900/20 rounded-3xl transition-all duration-300 hover:shadow-[0_0_40px_rgba(16,185,129,0.15)] overflow-hidden p-8"
              >
                <div className="absolute inset-0 bg-emerald-500/5 opacity-0 group-hover:opacity-100 transition-opacity"></div>
                <div className="p-6 rounded-full bg-emerald-500/10 group-hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 group-hover:scale-110 transition-all">
                  <Aperture className="w-16 h-16" />
                </div>
                <div className="text-center">
                  <span className="text-white font-cinzel font-black text-2xl block mb-2 tracking-wider">{t('camera')}</span>
                  <span className="text-emerald-200/50 text-sm font-lato max-w-[200px] block">{TEST_FEED?'Simulated test camera (no hardware)':t('cameraDesc')}</span>
                </div>
              </button>

              <button
                onClick={initViewer}
                className="group relative flex flex-col items-center justify-center gap-6 bg-gradient-to-b from-red-950/40 to-black/60 border border-red-500/30 hover:border-red-400 hover:bg-red-900/20 rounded-3xl transition-all duration-300 hover:shadow-[0_0_40px_rgba(239,68,68,0.15)] overflow-hidden p-8"
              >
                <div className="absolute inset-0 bg-red-500/5 opacity-0 group-hover:opacity-100 transition-opacity"></div>
                <div className="p-6 rounded-full bg-red-500/10 group-hover:bg-red-500/20 text-red-400 border border-red-500/30 group-hover:scale-110 transition-all">
                  <Monitor className="w-16 h-16" />
                </div>
                <div className="text-center">
                  <span className="text-white font-cinzel font-black text-2xl block mb-2 tracking-wider">{t('viewer')}</span>
                  <span className="text-red-200/50 text-sm font-lato max-w-[200px] block">{t('viewerDesc')}</span>
                </div>
              </button>
            </div>
          </div>
        )}

        {role === 'viewer' && (
          <div className={`grid gap-4 transition-all duration-300 ${connectedCameras.length <= 1 ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2'} h-full content-start overflow-y-auto custom-scrollbar pr-1`}>
            {connectedCameras.length === 0 ? (
              <div className="col-span-full py-16 flex flex-col items-center justify-center border-2 border-dashed border-amber-500/20 rounded-3xl bg-black/10 min-h-[300px]">
                <div className="relative mb-6">
                  <Radar className="w-20 h-20 text-amber-500/20 animate-spin-slow" />
                  <div className="absolute inset-0 flex items-center justify-center">
                    <Video className="w-8 h-8 text-amber-500/40" />
                  </div>
                </div>
                <p className="text-amber-200/60 text-base font-bold uppercase tracking-[0.2em] mb-2">{t('noFeeds')}</p>
                <p className="text-amber-200/30 text-xs font-mono">{t('noFeedsDesc')}</p>
              </div>
            ) : (
              connectedCameras.map((cam) => (
                <div key={cam.id} className={`${connectedCameras.length === 1 ? 'md:col-span-2 max-w-5xl mx-auto w-full aspect-video' : 'aspect-video'} animate-fade-in-up`}>
                  <CameraGridItem
                    cam={cam}
                    onExpand={() => setExpandedCameraId(cam.id)}
                    onRemove={() => removeCamera(cam.id)}
                    onToggleMute={() => toggleMute(cam.id)}
                    onFlip={() => sendFlipCommand(cam.id)}
                    onRetry={()=>retryFeed(cam.id)}
                  />
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {expandedCameraId && role === 'viewer' && (() => {
        const cam = connectedCameras.find(c => c.id === expandedCameraId);
        return cam ? (
          <ExpandedCameraView
            cam={cam}
            onClose={() => setExpandedCameraId(null)}
            onToggleMute={() => toggleMute(cam.id)}
            onFlip={() => sendFlipCommand(cam.id)}
            onUpdateVolume={(val) => updateVolume(cam.id, val)}
            onToggleSuperHearing={() => toggleSuperHearing(cam.id)}
            onSendMessage={(text) => sendTextMessage(cam.id, text)}
          />
        ) : null;
      })()}

      <style>{`
        .animate-spin-slow {
          animation: spin 8s linear infinite;
        }
        .animate-pulse-slow {
            animation: pulse 3s cubic-bezier(0.4, 0, 0.6, 1) infinite;
        }
        /* Aggressively hide all webkit media controls */
        video::-webkit-media-controls {
            display: none !important;
        }
        video::-webkit-media-controls-start-playback-button {
            display: none !important;
        }
        video::-webkit-media-controls-enclosure {
            display: none !important;
        }
        video::-webkit-media-controls-panel {
            display: none !important;
        }
      `}</style>
    </div>
  );
};

export default CameraMonitor;
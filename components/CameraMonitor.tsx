import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Video, Monitor, Plus, VolumeX, Volume2, X, Maximize2, Minimize2, StopCircle, Radio, Eye, Aperture, Radar, Loader2, AlertCircle, MonitorOff, RotateCcw, Wifi, WifiOff, MessageSquare, Send, Sliders, XCircle, Power } from 'lucide-react';
import { Peer, MediaConnection, DataConnection } from 'peerjs';
import { useLanguage } from '../contexts/LanguageContext';

// --- Types ---
type MonitorRole = 'idle' | 'camera' | 'viewer';
type ConnectionStatus = 'idle' | 'locating' | 'requesting' | 'receiving' | 'error' | 'success';

interface ConnectedCamera {
  id: string;
  peerId: string;
  stream: MediaStream;
  isMuted: boolean;
  volume: number; // Added for Audio Boost
  mediaConn: MediaConnection;
  dataConnStatus: 'connected' | 'reconnecting' | 'disconnected';
}

// --- Config ---
const PEER_CONFIG = {
  debug: 1,
  config: {
    iceServers: [],
    // Aggressive ICE settings for stability
    iceCandidatePoolSize: 10,
  },
};

const SILENT_MP3 = 'data:audio/mp3;base64,SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjU4Ljc2LjEwMAAAAAAAAAAAAAAA//OEAAAAAAAAAAAAAAAAAAAAAAAASW5mbwAAAA8AAAAEAAABIADAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMD//////////////////////////////////////////////////////////////////8AAAAATGF2YzU4LjkxAAAAAAAAAAAAAAAAJAAAAAAAAAAAASAAVrGhAAAAAP/zkhAAAAAAABAAIAAAAAAAUAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA//OSkAAAAAAABAAAAPAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/85KQAAAAAAAQAAAA8AAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==';

// --- Constants for Reliability ---
const DATA_CONN_KEEPALIVE_INTERVAL = 5000; // 5s keepalive pings
const LATENCY_CATCHUP_THRESHOLD = 1.0; // Catch up if > 1s behind live
const LATENCY_CHECK_INTERVAL = 1000; // Check latency every second

const generateFeedId = () => {
  const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  let result = '';
  for (let i = 0; i < 4; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
};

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
    
    const playPromise = video.play();
    if (playPromise) {
      playPromise.catch(() => {
        // Fallback for some browsers: try playing on next frame
        setTimeout(() => video.play().catch(() => {}), 100);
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
}> = ({ cam, onExpand, onRemove, onToggleMute, onFlip }) => {
  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);

  useEffect(() => {
    if (!cam.stream) return;

    const initAudio = () => {
      try {
        if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
          const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
          const ctx = new AudioContextClass();
          audioCtxRef.current = ctx;

          const source = ctx.createMediaStreamSource(cam.stream);
          const gain = ctx.createGain();
          
          // --- AUDIO CONFIGURATION: UNCOMPRESSED ---
          // Removed DynamicsCompressorNode to ensure zero compression.
          // Volume controlled by cam.volume
          gain.gain.value = cam.volume; 

          source.connect(gain);
          gain.connect(ctx.destination);
          gainNodeRef.current = gain;
        }

        if (audioCtxRef.current) {
          if (cam.isMuted) {
            audioCtxRef.current.suspend();
          } else if (audioCtxRef.current.state === 'suspended') {
            audioCtxRef.current.resume();
          }
        }
      } catch (e) {
        // Silent fail
      }
    };

    initAudio();

    return () => {
      if (audioCtxRef.current) {
        audioCtxRef.current.close();
        audioCtxRef.current = null;
      }
    };
  }, [cam.stream]);

  // Update Mute State
  useEffect(() => {
    if (audioCtxRef.current) {
      if (cam.isMuted) {
        audioCtxRef.current.suspend();
      } else {
        audioCtxRef.current.resume().catch(() => {});
      }
    }
  }, [cam.isMuted]);

  // Update Volume State (Audio Boost)
  useEffect(() => {
      if (gainNodeRef.current) {
          // Smooth transition for volume changes
          try {
             gainNodeRef.current.gain.setTargetAtTime(cam.volume, audioCtxRef.current?.currentTime || 0, 0.1);
          } catch(e) {
             gainNodeRef.current.gain.value = cam.volume;
          }
      }
  }, [cam.volume]);

  return (
    <div className="relative group overflow-hidden bg-black rounded-lg border-2 border-amber-900/50 hover:border-amber-500/50 shadow-lg transition-all duration-300 w-full h-full">
      <LiveVideoPlayer
        stream={cam.stream}
        className="w-full h-full object-cover"
        muted={true}
      />

      {/* Overlay Controls */}
      <div className="absolute top-0 left-0 right-0 p-3 bg-gradient-to-b from-black/80 to-transparent flex justify-between items-start opacity-0 group-hover:opacity-100 transition-opacity z-10">
        <div className="flex items-center gap-2">
          <div className="bg-red-600/90 text-white text-[10px] font-bold px-2 py-0.5 rounded-sm flex items-center gap-1 border border-red-400">
            <Radio className="w-3 h-3 animate-pulse text-white" /> LIVE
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
          <button onClick={onToggleMute} className="p-1.5 bg-black/60 hover:bg-emerald-500/80 rounded-full text-white backdrop-blur-md transition-colors border border-white/10">
            {cam.isMuted ? <VolumeX className="w-4 h-4 text-red-400" /> : <Volume2 className="w-4 h-4 text-emerald-400" />}
          </button>
          <button onClick={onExpand} className="p-1.5 bg-black/60 hover:bg-emerald-500/80 rounded-full text-white backdrop-blur-md transition-colors border border-white/10">
            <Maximize2 className="w-4 h-4" />
          </button>
          <button onClick={onRemove} className="p-1.5 bg-black/60 hover:bg-red-600 rounded-full text-white backdrop-blur-md transition-colors border border-white/10">
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="absolute bottom-3 left-3 bg-black/70 px-2 py-1 rounded text-xs font-mono text-amber-300 backdrop-blur-sm border border-amber-500/30 z-10">
        [{cam.id}]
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
  onSendMessage: (text: string) => void;
}> = ({ cam, onClose, onToggleMute, onFlip, onUpdateVolume, onSendMessage }) => {
  const [message, setMessage] = useState('');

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
            SECURE CHANNEL // {cam.id}
          </span>
           <span className="text-amber-500 font-mono tracking-[0.2em] font-bold text-sm md:hidden">
            {cam.id}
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
            className={`flex items-center gap-2 px-3 md:px-4 py-2 rounded-full border backdrop-blur-md transition-all
              ${cam.isMuted
                ? 'bg-red-900/40 border-red-500/50 text-red-300'
                : 'bg-emerald-900/40 border-emerald-500/50 text-emerald-300'}
            `}
          >
            {cam.isMuted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
            <span className="text-xs font-bold uppercase hidden md:block">{cam.isMuted ? 'MUTED' : 'AUDIO ON'}</span>
          </button>

          <button
            onClick={onClose}
            className="bg-white/10 hover:bg-white/20 text-white p-2 rounded-full border border-white/20 transition-all"
          >
            <Minimize2 className="w-6 h-6" />
          </button>
        </div>
      </div>

      <LiveVideoPlayer
        stream={cam.stream}
        className="w-full h-full object-contain"
        muted={true}
      />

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
                    disabled={cam.dataConnStatus === 'reconnecting'}
                />
                <MessageSquare className="absolute left-3 top-1/2 -translate-y-1/2 text-amber-500/50 w-4 h-4 group-focus-within:text-amber-400" />
            </div>
            <button 
                type="submit"
                disabled={!message.trim() || cam.dataConnStatus === 'reconnecting'}
                className={`p-3 rounded-lg border transition-colors shadow-lg flex items-center justify-center min-w-[50px]
                    ${!message.trim() || cam.dataConnStatus === 'reconnecting'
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
                <span className="text-xs font-mono text-emerald-400 font-bold">{Math.round(cam.volume * 100)}%</span>
             </div>
             
             <div className="flex items-center gap-3 w-full">
                 <input 
                    type="range"
                    min="0"
                    max="8" // 800% boost max
                    step="0.1"
                    value={cam.volume}
                    onChange={(e) => onUpdateVolume(parseFloat(e.target.value))}
                    className="w-full md:w-48 accent-emerald-500 h-2 bg-emerald-900/30 rounded-lg appearance-none cursor-pointer"
                 />
                 <button 
                    onClick={() => onUpdateVolume(4.0)} // Quick boost to 400%
                    className="text-[10px] bg-emerald-900/50 text-emerald-300 px-2 py-1 rounded border border-emerald-500/30 hover:bg-emerald-800 transition-colors font-bold"
                 >
                    BOOST
                 </button>
             </div>
        </div>

      </div>
    </div>,
    document.body
  );
};

// --- MAIN COMPONENT ---
const CameraMonitor: React.FC = () => {
  const { t } = useLanguage();
  const [role, setRole] = useState<MonitorRole>(() => {
    const saved = localStorage.getItem('monitor_role');
    return (saved as MonitorRole) || 'idle';
  });
  const [connStatus, setConnStatus] = useState<ConnectionStatus>('idle');
  const [connMessage, setConnMessage] = useState('');

  // Camera State
  const [myFeedId, setMyFeedId] = useState<string>('');
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const [activeViewers, setActiveViewers] = useState<string[]>([]);
  const [isStealthMode, setIsStealthMode] = useState(false);
  const [incomingMessage, setIncomingMessage] = useState<string | null>(null); // For Camera to display
  
  const facingModeRef = useRef<'user' | 'environment'>('environment');
  const activeMediaCallsRef = useRef<Map<string, MediaConnection>>(new Map());
  // FIX 1: Camera also tracks data connections to handle commands
  const cameraDataConnsRef = useRef<Map<string, DataConnection>>(new Map());

  // Viewer State
  const [targetIdInput, setTargetIdInput] = useState('');
  const [connectedCameras, setConnectedCameras] = useState<ConnectedCamera[]>([]);
  const [expandedCameraId, setExpandedCameraId] = useState<string | null>(null);
  const [isViewerReady, setIsViewerReady] = useState(false);
  const [viewerPeerId, setViewerPeerId] = useState<string>('');

  // FIX 1: Robust Data Connection Management for Viewer
  const activeDataConnsRef = useRef<Map<string, DataConnection>>(new Map());
  const dataConnKeepaliveRef = useRef<Map<string, any>>(new Map());

  // Refs
  const peerRef = useRef<Peer | null>(null);
  const silentAudioRef = useRef<HTMLAudioElement | null>(null);
  const wakeLockRef = useRef<any>(null); // Use any for WakeLockSentinel compatibility
  const wantWakeLockRef = useRef<boolean>(false);
  const stealthTapRef = useRef<{ time: number }>({ time: 0 });
  const messageTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    localStorage.setItem('monitor_role', role);
  }, [role]);

  useEffect(() => {
    return () => cleanup();
  }, []);

  // --- FIX: Camera Initialization on Refresh ---
  useEffect(() => {
    // If the app restored 'camera' role from localStorage on refresh,
    // we need to manually trigger camera hardware initialization.
    if (role === 'camera' && !localStreamRef.current) {
        startCamera();
    }
  }, []); // Only run once on mount

  const cleanup = useCallback(() => {
    // Clear all keepalive intervals
    dataConnKeepaliveRef.current.forEach(interval => clearInterval(interval));
    dataConnKeepaliveRef.current.clear();

    if (peerRef.current) {
      peerRef.current.destroy();
      peerRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach(t => t.stop());
      updateLocalStream(null);
    }
    if (wakeLockRef.current) {
      wakeLockRef.current.release().catch(() => {});
      wakeLockRef.current = null;
    }
    if (messageTimeoutRef.current) {
      clearTimeout(messageTimeoutRef.current);
    }

    setConnectedCameras([]);
    setActiveViewers([]);
    activeMediaCallsRef.current.clear();
    activeDataConnsRef.current.clear();
    cameraDataConnsRef.current.clear();
    setIsViewerReady(false);
  }, []);

  const updateLocalStream = (stream: MediaStream | null) => {
    setLocalStream(stream);
    localStreamRef.current = stream;
  };

  // --- WAKE LOCK & BACKGROUND HANDLING ---
  const requestWakeLock = useCallback(async () => {
    if (!wantWakeLockRef.current) return;
    try {
        if ('wakeLock' in navigator) {
             // Only request if not already active or released
             if (!wakeLockRef.current || (wakeLockRef.current as any).released) {
                 wakeLockRef.current = await (navigator as any).wakeLock.request('screen');
                 
                 wakeLockRef.current.addEventListener('release', () => {
                     // Auto-reacquire if we still want it and document is visible
                     if (wantWakeLockRef.current && document.visibilityState === 'visible') {
                         requestWakeLock();
                     }
                 });
             }
        }
    } catch (err) {
        // Silent fail
    }
  }, []);

  // Handle Visibility Change to recover state
  useEffect(() => {
    const handleVisibilityChange = () => {
        if (document.visibilityState === 'visible' && wantWakeLockRef.current) {
            requestWakeLock();
            // Ensure silent audio is playing as keep-alive redundancy
            if (silentAudioRef.current && silentAudioRef.current.paused) {
                silentAudioRef.current.play().catch(() => {});
            }
        }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [requestWakeLock]);

  // --- FIX 1: ROBUST DATA CONNECTION WITH RECONNECT ---
  const ensureDataConnection = useCallback(async (camPeerId: string): Promise<DataConnection | null> => {
    // Check existing connection
    const existing = activeDataConnsRef.current.get(camPeerId);
    if (existing && existing.open) {
      return existing;
    }

    // Clean up dead connection
    if (existing) {
      try { existing.close(); } catch {}
      activeDataConnsRef.current.delete(camPeerId);
    }

    // Can't reconnect without peer
    if (!peerRef.current || peerRef.current.destroyed) {
      return null;
    }

    // Update UI to show reconnecting
    updateCameraDataConnStatus(camPeerId.replace('cam-', ''), 'reconnecting');

    return new Promise((resolve) => {
      const conn = peerRef.current!.connect(camPeerId, { reliable: true });
      
      const timeout = setTimeout(() => {
        updateCameraDataConnStatus(camPeerId.replace('cam-', ''), 'disconnected');
        resolve(null);
      }, 5000);

      conn.on('open', () => {
        clearTimeout(timeout);
        activeDataConnsRef.current.set(camPeerId, conn);
        updateCameraDataConnStatus(camPeerId.replace('cam-', ''), 'connected');
        setupDataConnKeepalive(camPeerId, conn);
        resolve(conn);
      });

      conn.on('error', (err) => {
        clearTimeout(timeout);
        updateCameraDataConnStatus(camPeerId.replace('cam-', ''), 'disconnected');
        resolve(null);
      });

      conn.on('close', () => {
        activeDataConnsRef.current.delete(camPeerId);
        updateCameraDataConnStatus(camPeerId.replace('cam-', ''), 'disconnected');
        clearDataConnKeepalive(camPeerId);
      });
    });
  }, []);

  const setupDataConnKeepalive = useCallback((peerId: string, conn: DataConnection) => {
    // Clear any existing keepalive
    clearDataConnKeepalive(peerId);

    const interval = setInterval(() => {
      if (conn.open) {
        try {
          conn.send({ type: 'PING' });
        } catch {
          // Connection died
          clearDataConnKeepalive(peerId);
        }
      } else {
        clearDataConnKeepalive(peerId);
      }
    }, DATA_CONN_KEEPALIVE_INTERVAL);

    dataConnKeepaliveRef.current.set(peerId, interval);
  }, []);

  const clearDataConnKeepalive = useCallback((peerId: string) => {
    const interval = dataConnKeepaliveRef.current.get(peerId);
    if (interval) {
      clearInterval(interval);
      dataConnKeepaliveRef.current.delete(peerId);
    }
  }, []);

  const updateCameraDataConnStatus = useCallback((camId: string, status: 'connected' | 'reconnecting' | 'disconnected') => {
    setConnectedCameras(prev => prev.map(c => 
      c.id === camId ? { ...c, dataConnStatus: status } : c
    ));
  }, []);

  // --- CAMERA LOGIC ---
  const enableCameraRobustness = async () => {
    // Silent Audio Keep-Alive (Redundancy for Wake Lock)
    if (silentAudioRef.current) {
      try {
        silentAudioRef.current.volume = 0.01;
        await silentAudioRef.current.play();
      } catch (e) {
        // Silent fail
      }
    }
    
    // Request Wake Lock
    wantWakeLockRef.current = true;
    requestWakeLock();
  };

  const startCamera = async (overrideFacingMode?: 'user' | 'environment') => {
    try {
      setRole('camera');
      const currentFacingMode = overrideFacingMode || facingModeRef.current;

      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: currentFacingMode,
          width: { ideal: 1920, min: 1280 },
          height: { ideal: 1080, min: 720 },
          frameRate: { ideal: 30 }
        },
        audio: {
          // --- AUDIO: UNCOMPRESSED / RAW ---
          // Disabled processing to prevent "underwater" compression artifacts
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          // @ts-ignore
          googAutoGainControl: false,
          // @ts-ignore
          googNoiseSuppression: false,
          // @ts-ignore
          googHighpassFilter: false,
          channelCount: 2, // Stereo
          sampleRate: 48000
        }
      });

      updateLocalStream(stream);
      enableCameraRobustness();

      const feedId = generateFeedId();
      setMyFeedId(feedId);

      const peerId = `cam-${feedId}`;
      const peer = new Peer(peerId, PEER_CONFIG);
      peerRef.current = peer;

      peer.on('open', (id) => {
        // console.log('CAMERA: Feed Active with ID:', id);
      });

      peer.on('connection', (conn) => {
        // Store this connection for command handling
        cameraDataConnsRef.current.set(conn.peer, conn);

        conn.on('open', () => {
          setActiveViewers(prev => [...prev, conn.peer]);
        });

        conn.on('data', (data: any) => {
          if (data?.type === 'REQUEST_FEED') {
            if (localStreamRef.current && peerRef.current) {
              const call = peerRef.current.call(conn.peer, localStreamRef.current);
              activeMediaCallsRef.current.set(conn.peer, call);

              // FIX 2: Monitor ICE connection state for stability
              if (call.peerConnection) {
                call.peerConnection.oniceconnectionstatechange = () => {
                  const state = call.peerConnection?.iceConnectionState;
                  if (state === 'disconnected' || state === 'failed') {
                    // Could implement ICE restart here if needed
                  }
                };
              }

              call.on('close', () => {
                activeMediaCallsRef.current.delete(conn.peer);
              });
              call.on('error', (e) => {});
            }
          }
          if (data?.type === 'SWITCH_CAMERA') {
            switchCamera();
          }
          if (data?.type === 'MESSAGE' && data.text) {
              handleIncomingMessage(data.text);
          }
          if (data?.type === 'PING') {
            // Keepalive received - no action needed, connection is alive
          }
        });

        conn.on('close', () => {
          cameraDataConnsRef.current.delete(conn.peer);
          setActiveViewers(prev => prev.filter(p => p !== conn.peer));
        });
        
        conn.on('error', () => {
          cameraDataConnsRef.current.delete(conn.peer);
        });
      });

      peer.on('error', (err) => {
        if (err.type === 'unavailable-id') {
          peer.destroy();
          setTimeout(() => startCamera(currentFacingMode), 500);
        }
      });

    } catch (err) {
      setRole('idle');
      alert(t('micAccessDenied'));
    }
  };

  const handleIncomingMessage = (text: string) => {
      setIncomingMessage(text);
      
      // Auto-clear after 10 seconds
      if (messageTimeoutRef.current) clearTimeout(messageTimeoutRef.current);
      messageTimeoutRef.current = setTimeout(() => {
          setIncomingMessage(null);
      }, 10000);
      
      // Optional: Vibrate if supported
      if (navigator.vibrate) {
          navigator.vibrate([200, 100, 200]);
      }
  };

  // FIX 2: STABLE CAMERA SWITCH WITH FALLBACK
  const switchCamera = async () => {
    const newMode = facingModeRef.current === 'environment' ? 'user' : 'environment';

    try {
      // 1. Get new stream first
      const newStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: newMode,
          width: { ideal: 1920, min: 1280 },
          height: { ideal: 1080, min: 720 },
          frameRate: { ideal: 30 }
        },
        audio: {
          // --- AUDIO: UNCOMPRESSED / RAW ---
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          // @ts-ignore
          googAutoGainControl: false,
          // @ts-ignore
          googNoiseSuppression: false,
          // @ts-ignore
          googHighpassFilter: false,
          channelCount: 2,
          sampleRate: 48000
        }
      });

      const newVideoTrack = newStream.getVideoTracks()[0];
      const newAudioTrack = newStream.getAudioTracks()[0];

      // 2. Replace tracks with error handling
      await Promise.allSettled(
        Array.from(activeMediaCallsRef.current.entries()).map(async ([peerId, call]) => {
          const pc = call.peerConnection;
          if (!pc) return;

          const senders = pc.getSenders();
          
          for (const sender of senders) {
            if (sender.track?.kind === 'video' && newVideoTrack) {
              try {
                await sender.replaceTrack(newVideoTrack);
              } catch (e) {
                // FIX 2: Fallback - restart the call if replaceTrack fails
                await fallbackRenegotiate(peerId, newStream);
              }
            }
            if (sender.track?.kind === 'audio' && newAudioTrack) {
              try {
                await sender.replaceTrack(newAudioTrack);
              } catch (e) {
                // Silent fail for audio track replacement
              }
            }
          }
        })
      );

      // 3. Stop old tracks only after successful replacement
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach(t => t.stop());
      }

      updateLocalStream(newStream);
      facingModeRef.current = newMode;

    } catch (e) {
      // Failed to switch
    }
  };

  // FIX 2: Fallback renegotiation if replaceTrack fails
  const fallbackRenegotiate = async (viewerPeerId: string, newStream: MediaStream) => {
    
    // Close old call
    const oldCall = activeMediaCallsRef.current.get(viewerPeerId);
    if (oldCall) {
      oldCall.close();
      activeMediaCallsRef.current.delete(viewerPeerId);
    }

    // Small delay to let things clean up
    await new Promise(r => setTimeout(r, 100));

    // Start new call
    if (peerRef.current && newStream) {
      const newCall = peerRef.current.call(viewerPeerId, newStream);
      activeMediaCallsRef.current.set(viewerPeerId, newCall);
      
      newCall.on('close', () => {
        activeMediaCallsRef.current.delete(viewerPeerId);
      });
    }
  };

  const handleStealthTap = () => {
    const now = Date.now();
    if (now - stealthTapRef.current.time < 300) {
      setIsStealthMode(false);
    }
    stealthTapRef.current.time = now;
  };

  const stopCamera = () => {
    wantWakeLockRef.current = false;
    cleanup();
    setRole('idle');
    setIsStealthMode(false);
  };

  // --- VIEWER LOGIC ---
  const initViewer = () => {
    setRole('viewer');
    setIsViewerReady(false);

    const myId = `view-${Date.now().toString(36).substr(-6)}`;
    setViewerPeerId(myId);

    const peer = new Peer(myId, PEER_CONFIG);
    peerRef.current = peer;

    peer.on('open', (id) => {
      setIsViewerReady(true);
    });

    peer.on('call', (call) => {
      call.answer();
      setConnStatus('receiving');
      setConnMessage(t('streamReceived'));

      call.on('stream', (remoteStream) => {
        const camCode = call.peer.replace('cam-', '');
        setConnStatus('success');

        setConnectedCameras(prev => {
          if (prev.find(c => c.id === camCode)) {
            // Update existing camera's stream
            return prev.map(c => c.id === camCode ? { 
              ...c, 
              stream: remoteStream 
            } : c);
          }

          return [...prev, {
            id: camCode,
            peerId: call.peer,
            stream: remoteStream,
            isMuted: true,
            volume: 1.0, // Default volume
            mediaConn: call,
            dataConnStatus: activeDataConnsRef.current.get(call.peer)?.open ? 'connected' : 'disconnected'
          }];
        });

        setTimeout(() => {
          setConnStatus('idle');
          setConnMessage('');
          setTargetIdInput('');
        }, 1000);
      });

      call.on('error', (e) => {
        // error
      });

      call.on('close', () => {
        const camCode = call.peer.replace('cam-', '');
        removeCamera(camCode);
      });
    });

    peer.on('error', (err) => {
      setConnStatus('error');
      setConnMessage(t('connectionError'));
    });
  };

  const requestFeed = () => {
    const code = targetIdInput.toUpperCase().trim();
    if (!code || !peerRef.current || !isViewerReady) return;

    if (connectedCameras.find(c => c.id === code)) {
      setTargetIdInput('');
      return;
    }

    const targetPeerId = `cam-${code}`;
    setConnStatus('locating');
    setConnMessage(t('searching'));

    const conn = peerRef.current.connect(targetPeerId, { reliable: true });

    const timeoutId = setTimeout(() => {
      if (connStatus !== 'success' && connStatus !== 'receiving') {
        setConnStatus('error');
        setConnMessage(t('targetOffline'));
        conn.close();
        activeDataConnsRef.current.delete(targetPeerId);
        setTimeout(() => {
          setConnStatus('idle');
          setConnMessage('');
        }, 3000);
      }
    }, 8000);

    conn.on('open', () => {
      setConnStatus('requesting');
      setConnMessage("REQUESTING FEED...");
      
      // Store connection and setup keepalive
      activeDataConnsRef.current.set(targetPeerId, conn);
      setupDataConnKeepalive(targetPeerId, conn);
      
      conn.send({ type: 'REQUEST_FEED' });
    });

    conn.on('close', () => {
      clearTimeout(timeoutId);
      activeDataConnsRef.current.delete(targetPeerId);
      clearDataConnKeepalive(targetPeerId);
      updateCameraDataConnStatus(code, 'disconnected');
    });

    conn.on('error', (err) => {
      clearTimeout(timeoutId);
      setConnStatus('error');
      setConnMessage(t('hqNotFound'));
      activeDataConnsRef.current.delete(targetPeerId);
    });
  };

  const removeCamera = (id: string) => {
    const peerId = `cam-${id}`;
    
    // Clear keepalive
    clearDataConnKeepalive(peerId);
    
    setConnectedCameras(prev => {
      const cam = prev.find(c => c.id === id);
      if (cam) {
        cam.mediaConn.close();
      }
      return prev.filter(c => c.id !== id);
    });
    
    // Close data connection
    const dataConn = activeDataConnsRef.current.get(peerId);
    if (dataConn) {
      dataConn.close();
      activeDataConnsRef.current.delete(peerId);
    }
    
    if (expandedCameraId === id) setExpandedCameraId(null);
  };

  const toggleMute = (id: string) => {
    setConnectedCameras(prev => prev.map(c => 
      c.id === id ? { ...c, isMuted: !c.isMuted } : c
    ));
  };
  
  const updateVolume = (id: string, newVolume: number) => {
     setConnectedCameras(prev => prev.map(c => 
      c.id === id ? { ...c, volume: newVolume } : c
    )); 
  };

  // FIX 1: ROBUST FLIP COMMAND WITH AUTO-RECONNECT
  const sendFlipCommand = useCallback(async (id: string) => {
    const peerId = `cam-${id}`;
    
    // Use ensureDataConnection to auto-reconnect if needed
    const conn = await ensureDataConnection(peerId);
    
    if (conn && conn.open) {
      try {
        conn.send({ type: 'SWITCH_CAMERA' });
      } catch (e) {
        // Mark as disconnected, will reconnect on next attempt
        updateCameraDataConnStatus(id, 'disconnected');
      }
    } else {
      alert('Control channel disconnected. Please wait for reconnection or remove and re-add the camera.');
    }
  }, [ensureDataConnection, updateCameraDataConnStatus]);

  // SEND TEXT MESSAGE COMMAND
  const sendTextMessage = useCallback(async (id: string, text: string) => {
      const peerId = `cam-${id}`;
      // FORCE RECONNECT if disconnected
      // We rely on ensureDataConnection logic
      const conn = await ensureDataConnection(peerId);

      if (conn && conn.open) {
          try {
              conn.send({ type: 'MESSAGE', text });
          } catch(e) {
               console.error("Send failed", e);
               updateCameraDataConnStatus(id, 'disconnected');
          }
      } else {
           console.error("No connection available to send message");
           updateCameraDataConnStatus(id, 'disconnected');
      }
  }, [ensureDataConnection, updateCameraDataConnStatus]);

  // --- RENDER ---
  return (
    <div className="bg-gradient-to-br from-amber-900/90 to-amber-800/80 backdrop-blur-xl border border-amber-300/40 rounded-3xl p-6 shadow-2xl col-span-1 md:col-span-2 lg:col-span-3 min-h-[300px] flex flex-col relative overflow-hidden transition-all duration-300">
      
      {/* --- FIX: SCOUT ELF CAMERA PORTAL OVERLAY --- */}
      {/* We use a Portal to ensure the camera UI covers everything and works reliably on Apple devices (stacking context) */}
      {role === 'camera' && createPortal(
        <div className="fixed inset-0 z-[100] bg-black flex flex-col animate-fade-in overflow-hidden">
          <audio ref={silentAudioRef} src={SILENT_MP3} loop playsInline hidden />

          {isStealthMode && (
            <div
              className="fixed inset-0 z-[200] bg-black cursor-pointer touch-manipulation"
              onClick={handleStealthTap}
            ></div>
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
              <span className="text-red-500 font-mono font-bold tracking-[0.2em] drop-shadow-md">{t('recording')}</span>
            </div>

            <div className="absolute top-8 right-8">
              <div className="bg-black/40 backdrop-blur-md border border-amber-500/50 px-5 py-3 rounded-lg shadow-lg">
                <p className="text-[10px] text-amber-400 uppercase tracking-widest mb-1 font-bold">{t('feedId')}</p>
                <p className="text-4xl font-mono font-black text-white tracking-[0.2em] drop-shadow-lg">{myFeedId}</p>
              </div>
              <p className="text-[10px] text-red-500 font-bold uppercase tracking-widest mt-2 text-right bg-black/50 p-1 rounded">
                 Do not lock screen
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
      {/* By keeping this wrapper always in the grid, we preserve the layout height and prevent scroll position loss when exiting camera mode */}
      <div className="absolute top-0 right-0 w-64 h-64 bg-amber-500/10 rounded-full blur-[80px] pointer-events-none"></div>
      <div className="absolute bottom-0 left-0 w-64 h-64 bg-yellow-500/10 rounded-full blur-[80px] pointer-events-none"></div>

      {/* Header */}
      <div className="flex items-center justify-between mb-6 border-b border-amber-200/30 pb-4 relative z-10 h-14">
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
          <div className="flex items-center gap-3 animate-fade-in-up">
            {connStatus !== 'idle' && (
              <div className={`flex items-center gap-2 text-xs font-bold uppercase tracking-wider px-3 py-1.5 rounded-lg border backdrop-blur-md
                ${connStatus === 'error' ? 'bg-red-950/40 text-red-300 border-red-500/30' : 'bg-emerald-950/40 text-emerald-300 border-emerald-500/30'}
              `}>
                {(connStatus === 'locating' || connStatus === 'requesting') && <Loader2 className="w-3 h-3 animate-spin" />}
                {connStatus === 'error' && <AlertCircle className="w-3 h-3" />}
                {connMessage}
              </div>
            )}

            <div className="relative group flex items-center shadow-lg">
              <input
                type="text"
                maxLength={4}
                placeholder="CODE"
                value={targetIdInput}
                onChange={(e) => setTargetIdInput(e.target.value)}
                disabled={connStatus !== 'idle' && connStatus !== 'error' && connStatus !== 'success'}
                onKeyDown={(e) => e.key === 'Enter' && requestFeed()}
                className="bg-black/60 border border-emerald-500/30 rounded-l-lg pl-3 pr-2 py-2 text-sm text-emerald-100 placeholder-emerald-700 focus:outline-none focus:border-emerald-400 focus:bg-black/80 uppercase font-mono w-24 focus:w-32 tracking-widest transition-all disabled:opacity-50"
              />
              <button
                onClick={requestFeed}
                disabled={targetIdInput.length < 4 || (connStatus !== 'idle' && connStatus !== 'error')}
                className="bg-emerald-700 hover:bg-emerald-600 disabled:bg-emerald-900 disabled:cursor-not-allowed text-white px-3 py-2 rounded-r-lg border-y border-r border-emerald-500/30 transition-colors flex items-center justify-center"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>

            <div className="h-6 w-px bg-amber-500/20 mx-2"></div>

            <button onClick={() => setRole('idle')} className="text-red-300 hover:text-white text-xs uppercase font-bold px-3 py-2 bg-red-900/20 hover:bg-red-900/40 rounded-lg border border-red-500/20 transition-all">
              {t('close')}
            </button>
          </div>
        )}
      </div>

      {/* Content */}
      <div className="flex-1 relative z-10 min-h-[300px]">
        {role === 'camera' && (
          /* While in camera mode, we show a thematic placeholder in the grid item to keep the page length stable */
          <div className="h-full flex flex-col items-center justify-center gap-4 py-8 animate-fade-in opacity-50">
             <Radar className="w-16 h-16 text-amber-500/30 animate-spin-slow" />
             <p className="text-amber-200 font-mono text-xs uppercase tracking-[0.2em] animate-pulse">Scout Elf Operations in Progress</p>
          </div>
        )}

        {role === 'idle' && (
          <div className="h-full flex flex-col items-center justify-center gap-8 py-8 animate-fade-in-up">
            <div className="flex flex-col sm:flex-row gap-6 w-full max-w-2xl px-4">
              <button
                onClick={() => startCamera()}
                className="flex-1 bg-gradient-to-b from-emerald-900/40 to-emerald-950/60 hover:from-emerald-800/60 hover:to-emerald-900/80 border border-emerald-500/30 hover:border-emerald-400/60 rounded-2xl p-8 flex flex-col items-center gap-4 transition-all duration-200 group hover:shadow-[0_0_30px_rgba(16,185,129,0.2)] active:scale-95"
              >
                <div className="p-5 rounded-full bg-emerald-500/10 group-hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 group-hover:scale-110 transition-all">
                  <Aperture className="w-10 h-10" />
                </div>
                <div className="text-center">
                  <span className="text-white font-cinzel font-bold text-xl block mb-1">{t('camera')}</span>
                  <span className="text-emerald-200/60 text-xs font-lato">{t('cameraDesc')}</span>
                </div>
              </button>

              <button
                onClick={initViewer}
                className="flex-1 bg-gradient-to-b from-red-900/40 to-red-950/60 hover:from-red-800/60 hover:to-red-900/80 border border-red-500/30 hover:border-red-400/60 rounded-2xl p-8 flex flex-col items-center gap-4 transition-all duration-200 group hover:shadow-[0_0_30px_rgba(239,68,68,0.2)] active:scale-95"
              >
                <div className="p-5 rounded-full bg-red-500/10 group-hover:bg-red-500/20 text-red-400 border border-red-500/30 group-hover:scale-110 transition-all">
                  <Monitor className="w-10 h-10" />
                </div>
                <div className="text-center">
                  <span className="text-white font-cinzel font-bold text-xl block mb-1">{t('viewer')}</span>
                  <span className="text-red-200/60 text-xs font-lato">{t('viewerDesc')}</span>
                </div>
              </button>
            </div>
          </div>
        )}

        {role === 'viewer' && (
          <div className={`grid gap-4 transition-all duration-300 ${connectedCameras.length <= 1 ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2'} h-full content-start`}>
            {connectedCameras.length === 0 ? (
              <div className="col-span-full py-12 flex flex-col items-center justify-center border-2 border-dashed border-amber-500/20 rounded-2xl bg-black/10 min-h-[300px]">
                <div className="relative mb-6">
                  <Radar className="w-16 h-16 text-amber-500/20 animate-spin-slow" />
                  <div className="absolute inset-0 flex items-center justify-center">
                    <Video className="w-6 h-6 text-amber-500/40" />
                  </div>
                </div>
                <p className="text-amber-200/60 text-sm font-bold uppercase tracking-wider mb-2">{t('noFeeds')}</p>
                <p className="text-amber-200/30 text-xs font-mono">{t('noFeedsDesc')}</p>
              </div>
            ) : (
              connectedCameras.map((cam) => (
                <div key={cam.id} className={`${connectedCameras.length === 1 ? 'md:col-span-2 max-w-4xl mx-auto w-full aspect-video' : 'aspect-video'} animate-fade-in-up`}>
                  <CameraGridItem
                    cam={cam}
                    onExpand={() => setExpandedCameraId(cam.id)}
                    onRemove={() => removeCamera(cam.id)}
                    onToggleMute={() => toggleMute(cam.id)}
                    onFlip={() => sendFlipCommand(cam.id)}
                  />
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {expandedCameraId && role === 'viewer' && (() => {
        // Fixed error: changed 'i' to 'c' to match the parameter name in find callback
        const cam = connectedCameras.find(c => c.id === expandedCameraId);
        return cam ? (
          <ExpandedCameraView
            cam={cam}
            onClose={() => setExpandedCameraId(null)}
            onToggleMute={() => toggleMute(cam.id)}
            onFlip={() => sendFlipCommand(cam.id)}
            onUpdateVolume={(val) => updateVolume(cam.id, val)}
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
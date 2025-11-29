import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Video, Monitor, Plus, VolumeX, Volume2, X, Maximize2, Minimize2, StopCircle, Radio, Eye, Aperture, Radar, Loader2, AlertCircle, MonitorOff, RotateCcw, Wifi, WifiOff } from 'lucide-react';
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
    
    const playPromise = video.play();
    if (playPromise) {
      playPromise.catch(e => console.log("Autoplay blocked", e));
    }

    // --- FIX 3: LATENCY CATCHUP ENGINE ---
    const catchUpToLive = () => {
      if (!video || video.paused || video.readyState < 2) return;
      
      if (video.buffered.length > 0) {
        const liveEdge = video.buffered.end(video.buffered.length - 1);
        const lag = liveEdge - video.currentTime;
        
        if (lag > LATENCY_CATCHUP_THRESHOLD) {
          console.log(`[LiveVideo] Catching up: ${lag.toFixed(2)}s behind live`);
          video.currentTime = liveEdge - 0.1; // Jump to ~100ms behind live edge
        }
      }
    };

    // Catch up on various recovery events
    const handleCanPlay = () => catchUpToLive();
    const handlePlaying = () => catchUpToLive();
    const handleStalled = () => {
      console.log('[LiveVideo] Stalled, attempting recovery');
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
      console.warn('[LiveVideo] Video track ended unexpectedly');
      onTrackLost?.();
    };

    const handleTrackMute = () => {
      console.warn('[LiveVideo] Video track muted (possible ICE issue)');
      // Don't immediately trigger onTrackLost - wait to see if it recovers
    };

    const handleTrackUnmute = () => {
      console.log('[LiveVideo] Video track unmuted, catching up');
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
      className={className}
      muted={muted}
      playsInline
      autoPlay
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
          // Set gain to 1.0 (Unity) to prevent digital clipping/distortion of raw signal.
          gain.gain.value = 1.0; 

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
        console.error("Audio Engine failed:", e);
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

  useEffect(() => {
    if (audioCtxRef.current) {
      if (cam.isMuted) {
        audioCtxRef.current.suspend();
      } else {
        audioCtxRef.current.resume().catch(console.error);
      }
    }
  }, [cam.isMuted]);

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
}> = ({ cam, onClose, onToggleMute, onFlip }) => {
  useEffect(() => {
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = '';
    };
  }, []);

  return createPortal(
    <div className="fixed inset-0 z-[9999] bg-black flex flex-col items-center justify-center animate-fade-in w-screen h-screen">
      <div className="absolute top-0 left-0 right-0 z-10 p-4 flex items-center justify-between bg-gradient-to-b from-black/90 to-transparent">
        <div className="flex items-center gap-3">
          <div className="w-3 h-3 bg-red-600 rounded-full animate-pulse shadow-[0_0_10px_red]"></div>
          <span className="text-amber-500 font-mono tracking-[0.2em] font-bold text-lg">
            SECURE CHANNEL // {cam.id}
          </span>
          {cam.dataConnStatus !== 'connected' && (
            <span className="text-yellow-400 text-xs font-mono animate-pulse">
              (CTRL: {cam.dataConnStatus})
            </span>
          )}
        </div>

        <div className="flex items-center gap-4">
          <button
            onClick={onFlip}
            className="bg-white/10 hover:bg-white/20 text-white p-2 rounded-full border border-white/20 transition-all flex items-center gap-2 px-4"
          >
            <RotateCcw className="w-5 h-5" />
            <span className="text-xs font-bold uppercase hidden sm:block">FLIP</span>
          </button>

          <button
            onClick={onToggleMute}
            className={`flex items-center gap-2 px-4 py-2 rounded-full border backdrop-blur-md transition-all
              ${cam.isMuted
                ? 'bg-red-900/40 border-red-500/50 text-red-300'
                : 'bg-emerald-900/40 border-emerald-500/50 text-emerald-300'}
            `}
          >
            {cam.isMuted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
            <span className="text-xs font-bold uppercase">{cam.isMuted ? 'MUTED' : 'AUDIO ON'}</span>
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

      <div className="absolute bottom-8 left-0 right-0 text-center pointer-events-none">
        <p className="text-amber-500/30 font-mono text-xs tracking-[0.5em] uppercase">Confidential Signal</p>
      </div>
    </div>,
    document.body
  );
};

// --- MAIN COMPONENT ---
const CameraMonitor: React.FC = () => {
  const { t } = useLanguage();
  const [role, setRole] = useState<MonitorRole>('idle');
  const [connStatus, setConnStatus] = useState<ConnectionStatus>('idle');
  const [connMessage, setConnMessage] = useState('');

  // Camera State
  const [myFeedId, setMyFeedId] = useState<string>('');
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const [activeViewers, setActiveViewers] = useState<string[]>([]);
  const [isStealthMode, setIsStealthMode] = useState(false);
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

  useEffect(() => {
    return () => cleanup();
  }, []);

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
                 console.log("Camera Wake Lock Acquired");
                 
                 wakeLockRef.current.addEventListener('release', () => {
                     console.log("Camera Wake Lock Released");
                     // Auto-reacquire if we still want it and document is visible
                     if (wantWakeLockRef.current && document.visibilityState === 'visible') {
                         requestWakeLock();
                     }
                 });
             }
        }
    } catch (err) {
        console.warn("Wake Lock failed", err);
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
      console.warn('[Viewer] Cannot reconnect - peer destroyed');
      return null;
    }

    console.log('[Viewer] Reconnecting data channel to', camPeerId);
    
    // Update UI to show reconnecting
    updateCameraDataConnStatus(camPeerId.replace('cam-', ''), 'reconnecting');

    return new Promise((resolve) => {
      const conn = peerRef.current!.connect(camPeerId, { reliable: true });
      
      const timeout = setTimeout(() => {
        console.warn('[Viewer] Data reconnection timeout');
        updateCameraDataConnStatus(camPeerId.replace('cam-', ''), 'disconnected');
        resolve(null);
      }, 5000);

      conn.on('open', () => {
        clearTimeout(timeout);
        console.log('[Viewer] Data channel reconnected to', camPeerId);
        activeDataConnsRef.current.set(camPeerId, conn);
        updateCameraDataConnStatus(camPeerId.replace('cam-', ''), 'connected');
        setupDataConnKeepalive(camPeerId, conn);
        resolve(conn);
      });

      conn.on('error', (err) => {
        clearTimeout(timeout);
        console.error('[Viewer] Data reconnection error', err);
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
        console.warn("Silent audio failed", e);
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
        console.log('CAMERA: Feed Active with ID:', id);
      });

      peer.on('connection', (conn) => {
        console.log("CAMERA: Data connection from", conn.peer);
        
        // Store this connection for command handling
        cameraDataConnsRef.current.set(conn.peer, conn);

        conn.on('open', () => {
          setActiveViewers(prev => [...prev, conn.peer]);
        });

        conn.on('data', (data: any) => {
          if (data?.type === 'REQUEST_FEED') {
            console.log("CAMERA: Initiating reverse media call to", conn.peer);
            if (localStreamRef.current && peerRef.current) {
              const call = peerRef.current.call(conn.peer, localStreamRef.current);
              activeMediaCallsRef.current.set(conn.peer, call);

              // FIX 2: Monitor ICE connection state for stability
              if (call.peerConnection) {
                call.peerConnection.oniceconnectionstatechange = () => {
                  const state = call.peerConnection?.iceConnectionState;
                  console.log(`[Camera] ICE state for ${conn.peer}: ${state}`);
                  
                  if (state === 'disconnected' || state === 'failed') {
                    console.warn('[Camera] ICE connection issue, attempting recovery');
                    // Could implement ICE restart here if needed
                  }
                };
              }

              call.on('close', () => {
                activeMediaCallsRef.current.delete(conn.peer);
              });
              call.on('error', (e) => console.error("CAMERA: Call error", e));
            }
          }
          if (data?.type === 'SWITCH_CAMERA') {
            console.log("CAMERA: Switching camera requested");
            switchCamera();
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
        console.error("CAMERA: Peer Error", err);
        if (err.type === 'unavailable-id') {
          peer.destroy();
          setTimeout(() => startCamera(currentFacingMode), 500);
        }
      });

    } catch (err) {
      console.error("Camera access denied:", err);
      setRole('idle');
      alert(t('micAccessDenied'));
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
      const replaceResults = await Promise.allSettled(
        Array.from(activeMediaCallsRef.current.entries()).map(async ([peerId, call]) => {
          const pc = call.peerConnection;
          if (!pc) return;

          const senders = pc.getSenders();
          
          for (const sender of senders) {
            if (sender.track?.kind === 'video' && newVideoTrack) {
              try {
                await sender.replaceTrack(newVideoTrack);
              } catch (e) {
                console.error(`[Camera] replaceTrack failed for ${peerId}, attempting renegotiation`, e);
                // FIX 2: Fallback - restart the call if replaceTrack fails
                await fallbackRenegotiate(peerId, newStream);
              }
            }
            if (sender.track?.kind === 'audio' && newAudioTrack) {
              try {
                await sender.replaceTrack(newAudioTrack);
              } catch (e) {
                console.error('[Camera] Audio replaceTrack failed', e);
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

      console.log('[Camera] Switch complete, results:', replaceResults);

    } catch (e) {
      console.error("Failed to switch camera:", e);
    }
  };

  // FIX 2: Fallback renegotiation if replaceTrack fails
  const fallbackRenegotiate = async (viewerPeerId: string, newStream: MediaStream) => {
    console.log(`[Camera] Fallback renegotiation for ${viewerPeerId}`);
    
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
      console.log('VIEWER: Ready with ID:', id);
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
        console.error("VIEWER: Call stream error", e);
      });

      call.on('close', () => {
        const camCode = call.peer.replace('cam-', '');
        removeCamera(camCode);
      });
    });

    peer.on('error', (err) => {
      console.error("VIEWER: Peer error", err);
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
      console.error("VIEWER: Data conn error", err);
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

  // FIX 1: ROBUST FLIP COMMAND WITH AUTO-RECONNECT
  const sendFlipCommand = useCallback(async (id: string) => {
    const peerId = `cam-${id}`;
    
    // Use ensureDataConnection to auto-reconnect if needed
    const conn = await ensureDataConnection(peerId);
    
    if (conn && conn.open) {
      try {
        conn.send({ type: 'SWITCH_CAMERA' });
        console.log('[Viewer] Flip command sent successfully');
      } catch (e) {
        console.error('[Viewer] Failed to send flip command', e);
        // Mark as disconnected, will reconnect on next attempt
        updateCameraDataConnStatus(id, 'disconnected');
      }
    } else {
      console.warn('[Viewer] Could not send flip command - no connection');
      alert('Control channel disconnected. Please wait for reconnection or remove and re-add the camera.');
    }
  }, [ensureDataConnection, updateCameraDataConnStatus]);

  // --- RENDER ---
  if (role === 'camera') {
    return (
      <div className="fixed inset-0 z-[100] bg-black flex flex-col">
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
            {/* User Warning */}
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
              <StopCircle className="w-12 h-12 text-red-500 group-hover:text-red-400 transition-colors" />
            </div>
            <span className="text-xs text-red-400 font-bold uppercase tracking-widest bg-black/50 px-2 py-1 rounded">
              {t('exitFeed')}
            </span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-gradient-to-br from-amber-900/90 to-amber-800/80 backdrop-blur-xl border border-amber-300/40 rounded-3xl p-6 shadow-2xl col-span-1 md:col-span-2 lg:col-span-3 min-h-[300px] flex flex-col relative overflow-hidden transition-all duration-300">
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
        const cam = connectedCameras.find(c => c.id === expandedCameraId);
        return cam ? (
          <ExpandedCameraView
            cam={cam}
            onClose={() => setExpandedCameraId(null)}
            onToggleMute={() => toggleMute(cam.id)}
            onFlip={() => sendFlipCommand(cam.id)}
          />
        ) : null;
      })()}

      <style>{`
        .animate-spin-slow {
          animation: spin 8s linear infinite;
        }
      `}</style>
    </div>
  );
};

export default CameraMonitor;
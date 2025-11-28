import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Video, Monitor, Plus, VolumeX, Volume2, X, Maximize2, Minimize2, Camera, StopCircle, Radio, Eye, Aperture, Radar, Loader2, AlertCircle, MonitorOff } from 'lucide-react';
import { Peer, MediaConnection, DataConnection } from 'peerjs';
import { useLanguage } from '../contexts/LanguageContext';

// --- Types ---
type MonitorRole = 'idle' | 'camera' | 'viewer';
type ConnectionStatus = 'idle' | 'locating' | 'requesting' | 'receiving' | 'error' | 'success';

interface ConnectedCamera {
  id: string; // The Feed ID (e.g., ABCD)
  peerId: string; // Full Peer ID (cam-ABCD)
  stream: MediaStream;
  isMuted: boolean;
  mediaConn: MediaConnection;
  dataConn?: DataConnection;
}

// --- Config ---
// Robust STUN list for mobile compatibility
const PEER_CONFIG = {
  debug: 1,
  config: {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun2.l.google.com:19302' },
      { urls: 'stun:stun3.l.google.com:19302' },
      { urls: 'stun:stun4.l.google.com:19302' },
    ],
  },
};

const SILENT_MP3 = 'data:audio/mp3;base64,SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjU4Ljc2LjEwMAAAAAAAAAAAAAAA//OEAAAAAAAAAAAAAAAAAAAAAAAASW5mbwAAAA8AAAAEAAABIADAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMD//////////////////////////////////////////////////////////////////8AAAAATGF2YzU4LjkxAAAAAAAAAAAAAAAAJAAAAAAAAAAAASAAVrGhAAAAAP/zkhAAAAAAABAAIAAAAAAAUAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA//OSkAAAAAAABAAAAPAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/85KQAAAAAAAQAAAA8AAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==';


const generateFeedId = () => {
  const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  let result = '';
  for (let i = 0; i < 4; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
};

// --- SUB-COMPONENTS ---

// 1. Grid Item (Handles Audio Persistence)
const CameraGridItem: React.FC<{ 
    cam: ConnectedCamera; 
    onExpand: () => void;
    onRemove: () => void;
    onToggleMute: () => void;
}> = ({ cam, onExpand, onRemove, onToggleMute }) => {
    const vidRef = useRef<HTMLVideoElement>(null);
    
    // Audio Boosting Refs
    const audioCtxRef = useRef<AudioContext | null>(null);
    const gainNodeRef = useRef<GainNode | null>(null);

    useEffect(() => {
        if (vidRef.current && cam.stream) {
            vidRef.current.srcObject = cam.stream;
            vidRef.current.play().catch(e => console.log("Autoplay blocked", e));

            // --- AUDIO BOOST ENGINE ---
            const initAudio = () => {
                try {
                    // Initialize Audio Context only once per stream to avoid glitches
                    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
                        const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
                        const ctx = new AudioContextClass();
                        audioCtxRef.current = ctx;

                        const source = ctx.createMediaStreamSource(cam.stream);
                        const gain = ctx.createGain();
                        const compressor = ctx.createDynamicsCompressor();

                        // High Gain (400%) for Security Monitoring
                        gain.gain.value = 4.0;
                        
                        // Compressor settings to prevent clipping/distortion on loud noises
                        compressor.threshold.value = -20;
                        compressor.ratio.value = 12;
                        compressor.attack.value = 0.003;
                        compressor.release.value = 0.25;

                        source.connect(gain);
                        gain.connect(compressor);
                        compressor.connect(ctx.destination);
                        
                        gainNodeRef.current = gain;
                    }

                    // Enforce state based on mute prop
                    if (audioCtxRef.current) {
                        if (cam.isMuted) {
                            audioCtxRef.current.suspend();
                        } else {
                            if (audioCtxRef.current.state === 'suspended') {
                                audioCtxRef.current.resume();
                            }
                        }
                    }
                } catch (e) {
                    console.error("Audio Boost Engine failed:", e);
                }
            };

            initAudio();
        }

        return () => {
            // We cleanup audio context on unmount to prevent leaks
            if (audioCtxRef.current) {
                audioCtxRef.current.close();
                audioCtxRef.current = null;
            }
        };
    }, [cam.stream]);

    // Handle Mute Toggling via AudioContext
    useEffect(() => {
        if (audioCtxRef.current) {
            if (cam.isMuted) {
                audioCtxRef.current.suspend();
            } else {
                audioCtxRef.current.resume().catch(e => console.error("Could not resume audio ctx", e));
            }
        }
        
        // Also ensure tracks are enabled on the stream object itself as a failsafe
        if (cam.stream) {
            cam.stream.getAudioTracks().forEach(track => {
                track.enabled = true; // Always keep track enabled so AudioContext gets data
            });
        }
    }, [cam.isMuted, cam.stream]);

    return (
        <div className="relative group overflow-hidden bg-black rounded-lg border-2 border-amber-900/50 hover:border-amber-500/50 shadow-lg transition-all duration-300 w-full h-full">
            <video 
                ref={vidRef}
                className="w-full h-full object-cover opacity-100 transition-opacity"
                muted={true} // ALWAYS mute video tag to rely on Web Audio API
                playsInline
                autoPlay
            />
            
            {/* Overlay Controls */}
            <div className="absolute top-0 left-0 right-0 p-3 bg-gradient-to-b from-black/80 to-transparent flex justify-between items-start opacity-0 group-hover:opacity-100 transition-opacity z-10">
                <div className="bg-red-600/90 text-white text-[10px] font-bold px-2 py-0.5 rounded-sm flex items-center gap-1 border border-red-400">
                    <Radio className="w-3 h-3 animate-pulse text-white" /> LIVE
                </div>
                <div className="flex gap-2">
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
            
            {/* ID Label */}
            <div className="absolute bottom-3 left-3 bg-black/70 px-2 py-1 rounded text-xs font-mono text-amber-300 backdrop-blur-sm border border-amber-500/30 z-10">
                [{cam.id}]
            </div>
        </div>
    );
};

// 2. Expanded View (Portal)
const ExpandedCameraView: React.FC<{ 
    cam: ConnectedCamera; 
    onClose: () => void;
    onToggleMute: () => void; 
}> = ({ cam, onClose, onToggleMute }) => {
    const vidRef = useRef<HTMLVideoElement>(null);

    useEffect(() => {
        // Lock Scroll when modal is open
        document.body.style.overflow = 'hidden';
        
        if (vidRef.current && cam.stream) {
            vidRef.current.srcObject = cam.stream;
            vidRef.current.play().catch(console.error);
        }

        return () => {
            // Restore Scroll on unmount
            document.body.style.overflow = '';
        };
    }, [cam.stream]);

    // Portal renders outside the main app flow to avoid z-index/overflow clipping
    return createPortal(
        <div className="fixed inset-0 z-[9999] bg-black flex flex-col items-center justify-center animate-fade-in w-screen h-screen">
             
             {/* Header */}
             <div className="absolute top-0 left-0 right-0 z-10 p-4 flex items-center justify-between bg-gradient-to-b from-black/90 to-transparent">
                  <div className="flex items-center gap-3">
                       <div className="w-3 h-3 bg-red-600 rounded-full animate-pulse shadow-[0_0_10px_red]"></div>
                       <span className="text-amber-500 font-mono tracking-[0.2em] font-bold text-lg">
                           SECURE CHANNEL // {cam.id}
                       </span>
                  </div>
                  
                  <div className="flex items-center gap-4">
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

             {/* Video Feed - Object Contain to show FULL image */}
             <video 
                 ref={vidRef}
                 className="w-full h-full object-contain"
                 muted={true} // Audio is handled by the persistent Grid Item!
                 playsInline
                 autoPlay
             />

             {/* Footer Overlay */}
             <div className="absolute bottom-8 left-0 right-0 text-center pointer-events-none">
                 <p className="text-amber-500/30 font-mono text-xs tracking-[0.5em] uppercase">Confidential Signal</p>
             </div>
        </div>,
        document.body
    );
};


const CameraMonitor: React.FC = () => {
  const { t } = useLanguage();
  const [role, setRole] = useState<MonitorRole>('idle');
  const [connStatus, setConnStatus] = useState<ConnectionStatus>('idle');
  const [connMessage, setConnMessage] = useState('');
  
  // Camera Role State
  const [myFeedId, setMyFeedId] = useState<string>('');
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [activeViewers, setActiveViewers] = useState<string[]>([]);
  const [isStealthMode, setIsStealthMode] = useState(false);
  
  // Viewer Role State
  const [targetIdInput, setTargetIdInput] = useState('');
  const [connectedCameras, setConnectedCameras] = useState<ConnectedCamera[]>([]);
  const [expandedCameraId, setExpandedCameraId] = useState<string | null>(null);
  const [isViewerReady, setIsViewerReady] = useState(false);
  const [viewerPeerId, setViewerPeerId] = useState<string>('');

  // Refs
  const peerRef = useRef<Peer | null>(null);
  const silentAudioRef = useRef<HTMLAudioElement | null>(null);
  const wakeLockRef = useRef<any>(null);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      cleanup();
    };
  }, []);

  const cleanup = () => {
    if (peerRef.current) {
      peerRef.current.destroy();
      peerRef.current = null;
    }
    if (localStream) {
      localStream.getTracks().forEach(t => t.stop());
      setLocalStream(null);
    }
    
    // Release wake lock
    if (wakeLockRef.current) {
        wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
    }
    
    setConnectedCameras([]);
    setActiveViewers([]);
    setIsViewerReady(false);
  };

  // --- CAMERA LOGIC ---

  const enableCameraRobustness = async () => {
       // 1. Silent Audio Keep-Alive
       if (silentAudioRef.current) {
           try {
               silentAudioRef.current.volume = 0.01;
               await silentAudioRef.current.play();
           } catch (e) {
               console.warn("Silent audio failed", e);
           }
       }
       // 2. Wake Lock
       if ('wakeLock' in navigator) {
           try {
               wakeLockRef.current = await (navigator as any).wakeLock.request('screen');
               console.log("Wake Lock active");
           } catch (err) {
               console.warn("Wake Lock failed", err);
           }
       }
  };

  const startCamera = async () => {
    try {
      setRole('camera'); // Immediate UI feedback
      
      // 1. Get User Media
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { 
            facingMode: 'environment', 
            width: { ideal: 1280 }, 
            height: { ideal: 720 },
            frameRate: { ideal: 30 }
        },
        audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true 
        }
      });
      
      setLocalStream(stream);
      enableCameraRobustness();

      const feedId = generateFeedId();
      setMyFeedId(feedId);

      // 2. Initialize Peer
      const peerId = `cam-${feedId}`;
      const peer = new Peer(peerId, PEER_CONFIG);
      peerRef.current = peer;

      peer.on('open', (id) => {
        console.log('CAMERA: Feed Active with ID:', id);
      });

      // 3. Handle Data Connections (The Handshake)
      peer.on('connection', (conn) => {
          console.log("CAMERA: Data connection from", conn.peer);
          
          conn.on('open', () => {
               // Add viewer to list
               setActiveViewers(prev => [...prev, conn.peer]);
          });

          conn.on('data', (data: any) => {
              if (data?.type === 'REQUEST_FEED') {
                  // REVERSE CALL: Camera calls Viewer
                  console.log("CAMERA: Initiating reverse media call to", conn.peer);
                  if (stream) {
                      const call = peer.call(conn.peer, stream);
                      call.on('error', (e) => console.error("CAMERA: Call error", e));
                  }
              }
          });
          
          conn.on('close', () => {
               setActiveViewers(prev => prev.filter(p => p !== conn.peer));
          });
      });

      peer.on('error', (err) => {
          console.error("CAMERA: Peer Error", err);
          if (err.type === 'unavailable-id') {
              peer.destroy();
              setTimeout(startCamera, 500); // Retry with new ID
          }
      });

    } catch (err) {
      console.error("Camera access denied:", err);
      // Fallback to idle if failed
      setRole('idle');
      alert(t('micAccessDenied'));
    }
  };

  const stopCamera = () => {
    cleanup();
    setRole('idle');
    setIsStealthMode(false);
  };

  // --- VIEWER LOGIC ---

  const initViewer = () => {
    setRole('viewer');
    setIsViewerReady(false);

    // Generate random viewer ID
    const myId = `view-${Date.now().toString(36).substr(-6)}`;
    setViewerPeerId(myId);

    const peer = new Peer(myId, PEER_CONFIG);
    peerRef.current = peer;

    peer.on('open', (id) => {
      console.log('VIEWER: Ready with ID:', id);
      setIsViewerReady(true);
    });

    // Handle Incoming Calls (Reverse Call from Camera)
    peer.on('call', (call) => {
        // Answer the call
        call.answer();

        setConnStatus('receiving');
        setConnMessage(t('streamReceived'));

        call.on('stream', (remoteStream) => {
            // Parse ID from peer name
            const camCode = call.peer.replace('cam-', '');
            setConnStatus('success');
            
            setConnectedCameras(prev => {
                // Prevent duplicates
                if (prev.find(c => c.id === camCode)) return prev;
                
                return [...prev, {
                    id: camCode,
                    peerId: call.peer,
                    stream: remoteStream,
                    isMuted: true, // Default muted
                    mediaConn: call
                }];
            });

            // Clear loading state after short delay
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

    // Step 1: Connect via Data Channel to verify existence
    const conn = peerRef.current.connect(targetPeerId, { reliable: true });

    const timeoutId = setTimeout(() => {
        if (connStatus !== 'success' && connStatus !== 'receiving') {
             setConnStatus('error');
             setConnMessage(t('targetOffline'));
             conn.close();
             setTimeout(() => {
                 setConnStatus('idle');
                 setConnMessage('');
             }, 3000);
        }
    }, 8000); // 8s total timeout

    conn.on('open', () => {
        setConnStatus('requesting');
        setConnMessage("REQUESTING FEED...");
        
        // Step 2: Request Feed (Reverse Call Trigger)
        conn.send({ type: 'REQUEST_FEED' });
    });

    conn.on('error', (err) => {
        console.error("VIEWER: Data conn error", err);
        clearTimeout(timeoutId);
        setConnStatus('error');
        setConnMessage(t('hqNotFound'));
    });
  };

  const removeCamera = (id: string) => {
    setConnectedCameras(prev => {
        const cam = prev.find(c => c.id === id);
        if (cam) {
            cam.mediaConn.close();
            cam.dataConn?.close();
        }
        return prev.filter(c => c.id !== id);
    });
    if (expandedCameraId === id) setExpandedCameraId(null);
  };

  const toggleMute = (id: string) => {
      setConnectedCameras(prev => prev.map(c => {
          if (c.id === id) return { ...c, isMuted: !c.isMuted };
          return c;
      }));
  };

  // --- RENDER VIEWS ---

  // 1. Camera View (Fullscreen Mobile Interface)
  if (role === 'camera') {
      return (
          <div className="fixed inset-0 z-[100] bg-black flex flex-col">
               {/* Hidden keep-alive audio */}
               <audio ref={silentAudioRef} src={SILENT_MP3} loop playsInline hidden />

               {/* Stealth Mode Overlay */}
               {isStealthMode && (
                   <div 
                     className="fixed inset-0 z-[200] bg-black flex flex-col items-center justify-center cursor-pointer"
                     onDoubleClick={() => setIsStealthMode(false)}
                   >
                       <div className="w-2 h-2 bg-red-900 rounded-full animate-pulse mb-4"></div>
                       <p className="text-[#111] font-mono text-xs select-none">{t('systemActive')}</p>
                       <p className="text-[#111] font-sans text-[10px] mt-2">{t('tapToWake')}</p>
                   </div>
               )}

               {/* Video Viewfinder */}
               <div className="relative flex-1 bg-black overflow-hidden group">
                    <video 
                        ref={(el) => {
                            if (el && localStream) {
                                el.srcObject = localStream;
                                el.play().catch(e => console.error(e));
                            }
                        }}
                        className="w-full h-full object-cover"
                        muted // Always mute local to prevent feedback
                        playsInline
                        autoPlay
                    />
                    
                    {/* Viewfinder GUI Overlay */}
                    <div className="absolute inset-4 border-2 border-white/30 rounded-lg pointer-events-none">
                        <div className="absolute top-0 left-0 w-8 h-8 border-t-4 border-l-4 border-red-500 rounded-tl-lg"></div>
                        <div className="absolute top-0 right-0 w-8 h-8 border-t-4 border-r-4 border-red-500 rounded-tr-lg"></div>
                        <div className="absolute bottom-0 left-0 w-8 h-8 border-b-4 border-l-4 border-red-500 rounded-bl-lg"></div>
                        <div className="absolute bottom-0 right-0 w-8 h-8 border-b-4 border-r-4 border-red-500 rounded-br-lg"></div>
                    </div>

                    {/* HUD Info */}
                    <div className="absolute top-8 left-8 flex items-center gap-3">
                        <div className="w-4 h-4 bg-red-600 rounded-full animate-pulse shadow-[0_0_15px_red] border border-red-400"></div>
                        <span className="text-red-500 font-mono font-bold tracking-[0.2em] drop-shadow-md">{t('recording')}</span>
                    </div>

                    <div className="absolute top-8 right-8">
                         <div className="bg-black/40 backdrop-blur-md border border-amber-500/50 px-5 py-3 rounded-lg shadow-lg">
                             <p className="text-[10px] text-amber-400 uppercase tracking-widest mb-1 font-bold">{t('feedId')}</p>
                             <p className="text-4xl font-mono font-black text-white tracking-[0.2em] drop-shadow-lg">{myFeedId}</p>
                         </div>
                    </div>

                    {/* Controls Overlay */}
                    <div className="absolute bottom-32 left-0 right-0 flex items-center justify-center gap-4 px-4">
                        {/* Stealth Toggle */}
                        <button 
                            onClick={() => setIsStealthMode(true)}
                            className="bg-black/60 border border-white/20 text-white px-4 py-2 rounded-full flex items-center gap-2 backdrop-blur-md"
                        >
                            <MonitorOff className="w-4 h-4" />
                            <span className="text-xs font-bold uppercase">{t('stealthMode')}</span>
                        </button>

                         {/* Viewer Count */}
                        {activeViewers.length > 0 && (
                            <div className="bg-emerald-900/80 px-4 py-2 rounded-full border border-emerald-500/50 flex items-center gap-2">
                                <Eye className="w-4 h-4 text-emerald-300" />
                                <span className="text-emerald-100 text-xs font-bold uppercase tracking-wider">{activeViewers.length} {t('viewer')}{activeViewers.length > 1 ? 's' : ''}</span>
                            </div>
                        )}
                    </div>
               </div>

               {/* Bottom Controls */}
               <div className="h-32 bg-gradient-to-t from-black to-transparent absolute bottom-0 w-full flex items-center justify-center pb-8 pt-12">
                    <button 
                        onClick={stopCamera}
                        className="flex flex-col items-center gap-2 group transition-all"
                    >
                        <div className="rounded-full bg-red-600/20 p-2 border border-red-500/50 group-hover:bg-red-600/40 group-hover:scale-110 transition-all">
                            <StopCircle className="w-12 h-12 text-red-500 group-hover:text-red-400 transition-colors" />
                        </div>
                        <span className="text-xs text-red-400 font-bold uppercase tracking-widest bg-black/50 px-2 py-1 rounded">{t('exitFeed')}</span>
                    </button>
               </div>
          </div>
      );
  }

  // 2. Dashboard Monitor View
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
        
        {/* Controls only visible when in Viewer mode */}
        {role === 'viewer' && (
             <div className="flex items-center gap-3 animate-fade-in-up">
                 {/* Status Indicator */}
                 {connStatus !== 'idle' && (
                     <div className={`flex items-center gap-2 text-xs font-bold uppercase tracking-wider px-3 py-1.5 rounded-lg border backdrop-blur-md
                         ${connStatus === 'error' ? 'bg-red-950/40 text-red-300 border-red-500/30' : 'bg-emerald-950/40 text-emerald-300 border-emerald-500/30'}
                     `}>
                         {connStatus === 'locating' || connStatus === 'requesting' ? (
                             <Loader2 className="w-3 h-3 animate-spin" />
                         ) : connStatus === 'error' ? (
                             <AlertCircle className="w-3 h-3" />
                         ) : null}
                         {connMessage}
                     </div>
                 )}

                 {/* Input Group */}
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

      {/* Content Area */}
      <div className="flex-1 relative z-10 min-h-[300px]">
          
          {role === 'idle' && (
              <div className="h-full flex flex-col items-center justify-center gap-8 py-8 animate-fade-in-up">
                   <div className="flex flex-col sm:flex-row gap-6 w-full max-w-2xl px-4">
                       {/* Camera Role Button */}
                       <button 
                          onClick={startCamera}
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

                       {/* Viewer Role Button */}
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
                              {/* Grid Item handles audio logic persistently */}
                              <CameraGridItem 
                                cam={cam} 
                                onExpand={() => setExpandedCameraId(cam.id)}
                                onRemove={() => removeCamera(cam.id)}
                                onToggleMute={() => toggleMute(cam.id)}
                              />
                          </div>
                      ))
                  )}
              </div>
          )}
      </div>

      {/* Expanded Modal (Portal) */}
      {expandedCameraId && role === 'viewer' && (() => {
           const cam = connectedCameras.find(c => c.id === expandedCameraId);
           return cam ? (
               <ExpandedCameraView 
                   cam={cam}
                   onClose={() => setExpandedCameraId(null)}
                   onToggleMute={() => toggleMute(cam.id)}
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
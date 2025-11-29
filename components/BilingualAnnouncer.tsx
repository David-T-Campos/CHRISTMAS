import React, { useState, useRef, useEffect } from 'react';
import { Mic, Loader2, Signal, Radio, Zap, Power, Cast, Headphones, Maximize2, Minimize2, Users, User, Check, Lock } from 'lucide-react';
import { Peer, MediaConnection, DataConnection } from 'peerjs';
import { useLanguage } from '../contexts/LanguageContext';

type BroadcastRole = 'broadcaster' | 'receiver';
type FeedState = 'idle' | 'starting' | 'live' | 'stopping';

interface Listener {
    id: string;
    name: string;
    // lastSeen is tracked in a Ref to avoid re-renders, so not needed here for UI
}

// Robust STUN configuration for local/villa networks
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

// Tiny silent MP3 to trick mobile OS into keeping the app running in background
const SILENT_MP3 = 'data:audio/mp3;base64,SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjU4Ljc2LjEwMAAAAAAAAAAAAAAA//OEAAAAAAAAAAAAAAAAAAAAAAAASW5mbwAAAA8AAAAEAAABIADAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMD//////////////////////////////////////////////////////////////////8AAAAATGF2YzU4LjkxAAAAAAAAAAAAAAAAJAAAAAAAAAAAASAAVrGhAAAAAP/zkhAAAAAAABAAIAAAAAAAUAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA//OSkAAAAAAABAAAAPAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/85KQAAAAAAAQAAAA8AAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==';

// Helper to generate a short random ID
const generateStationId = () => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let result = '';
  for (let i = 0; i < 4; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
};

interface BilingualAnnouncerProps {
    isAssistantMode: boolean;
    onToggleAssistantMode: () => void;
}

const BilingualAnnouncer: React.FC<BilingualAnnouncerProps> = ({ isAssistantMode, onToggleAssistantMode }) => {
  const { t } = useLanguage();
  
  // Direct Comms State
  const [role, setRole] = useState<BroadcastRole>('broadcaster');
  const [feedState, setFeedState] = useState<FeedState>('idle');
  const [liveVolume, setLiveVolume] = useState(4.0);
  
  // P2P State
  const [stationId, setStationId] = useState('');
  const [targetStationId, setTargetStationId] = useState('');
  const [userName, setUserName] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  
  // Broadcaster: Listener Management
  const [listeners, setListeners] = useState<Listener[]>([]);
  const [targetIds, setTargetIds] = useState<string[]>([]); // Empty = ALL, populated = selective
  
  // Live Feed Audio Graph Refs
  const liveContextRef = useRef<AudioContext | null>(null);
  const liveStreamRef = useRef<MediaStream | null>(null);
  const liveSourceRef = useRef<MediaElementAudioSourceNode | null>(null); // Changed to Element Source for seeking
  const liveGainRef = useRef<GainNode | null>(null);
  const liveCompressorRef = useRef<DynamicsCompressorNode | null>(null);
  
  // Receiver Drift Correction Ref
  const incomingAudioRef = useRef<HTMLAudioElement | null>(null);
  const driftCheckIntervalRef = useRef<any>(null);

  // Silent Stream Refs (for keeping connection alive during mute)
  const silentGenContextRef = useRef<AudioContext | null>(null);
  const silentStreamRef = useRef<MediaStream | null>(null);

  // PeerJS Refs
  const peerRef = useRef<Peer | null>(null);
  const activeMediaCallsRef = useRef<Map<string, MediaConnection>>(new Map());
  const activeDataConnsRef = useRef<Map<string, DataConnection>>(new Map());
  
  // Heartbeat Refs
  const listenerLastSeenRef = useRef<Map<string, number>>(new Map());
  const heartbeatIntervalRef = useRef<any>(null); // For Receiver sending
  const pruningIntervalRef = useRef<any>(null);   // For Broadcaster checking

  // Background Keep-Alive Refs
  const silentAudioRef = useRef<HTMLAudioElement | null>(null);
  const wakeLockRef = useRef<any>(null);
  const cleanupListenersRef = useRef<(() => void) | null>(null);

  // Effect: Enforce Assistant Mode Rules
  useEffect(() => {
    if (isAssistantMode) {
        setRole('receiver');
        // Force reset if we were broadcasting
        if (feedState === 'live' && role === 'broadcaster') {
            forceStopLiveFeed();
        }
    }
  }, [isAssistantMode]);

  // Effect: Update Audio Routing when targets change (Broadcaster only)
  useEffect(() => {
      if (role === 'broadcaster' && feedState === 'live' && liveStreamRef.current) {
          updateAudioRouting();
      }
  }, [targetIds, listeners]); // Re-run when selection changes or listeners list updates

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      forceStopLiveFeed();
    };
  }, []);

  // --- AUDIO ROUTING FOR SELECTIVE BROADCAST ---
  const updateAudioRouting = () => {
      const audioTrack = liveStreamRef.current?.getAudioTracks()[0];
      const silentTrack = silentStreamRef.current?.getAudioTracks()[0];
      
      if (!audioTrack || !silentTrack) return;

      activeMediaCallsRef.current.forEach((call, peerId) => {
          const sender = call.peerConnection?.getSenders().find(s => s.track?.kind === 'audio');
          if (sender) {
              const shouldHear = targetIds.length === 0 || targetIds.includes(peerId);
              
              // CRITICAL FIX: Use Silent Track instead of null to keep RTP stream alive
              // This prevents latency drift when switching back and forth
              const trackToSend = shouldHear ? audioTrack : silentTrack;
              
              sender.replaceTrack(trackToSend).catch(err => {
                  console.warn(`Failed to replace track for ${peerId}`, err);
              });
          }
      });
  };

  // --- HELPER: GENERATE SILENT STREAM ---
  const initSilentStream = () => {
      if (!silentGenContextRef.current) {
          const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
          const ctx = new AudioContextClass();
          silentGenContextRef.current = ctx;
          
          const dst = ctx.createMediaStreamDestination();
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          gain.gain.value = 0; // Pure silence
          
          osc.connect(gain);
          gain.connect(dst);
          osc.start();
          
          silentStreamRef.current = dst.stream;
      }
  };

  // --- BACKGROUND & WAKE LOCK HELPERS ---
  const enableBackgroundMode = async () => {
    if (silentAudioRef.current) {
        try {
            silentAudioRef.current.volume = 0.01; 
            await silentAudioRef.current.play();
            console.log("Background Audio Carrier Signal Active");
        } catch (e) {
            console.warn("Could not play silent audio carrier:", e);
        }
    }

    try {
        if ('wakeLock' in navigator) {
            wakeLockRef.current = await (navigator as any).wakeLock.request('screen');
            console.log("Wake Lock Active");
        }
    } catch (err) {
        console.warn("Wake Lock failed:", err);
    }
  };

  const disableBackgroundMode = () => {
      if (silentAudioRef.current) {
          silentAudioRef.current.pause();
          silentAudioRef.current.currentTime = 0;
      }
      if (wakeLockRef.current) {
          wakeLockRef.current.release().then(() => {
              wakeLockRef.current = null;
          }).catch(() => {});
      }
  };

  // --- LIVE BROADCAST SYSTEM ---

  const toggleLiveFeed = async () => {
      if (feedState === 'starting' || feedState === 'stopping') return;

      if (feedState === 'live') {
          await forceStopLiveFeed();
      } else {
          if (role === 'broadcaster') {
              startBroadcast();
          } else {
              if (!userName.trim()) {
                  alert(t('enterName'));
                  return;
              }
              // Trigger background mode IMMEDIATELY on user interaction
              enableBackgroundMode();
              startReceiver();
          }
      }
  };

  // 1. BROADCASTER LOGIC (MacBook)
  const startBroadcast = async () => {
      try {
          setFeedState('starting');
          setStatusMessage(t('initializingStation'));
          setListeners([]);
          setTargetIds([]);
          listenerLastSeenRef.current.clear();
          activeDataConnsRef.current.clear();

          // A. Init Audio (Mic + Silent Gen)
          const stream = await navigator.mediaDevices.getUserMedia({ 
              audio: { 
                  echoCancellation: false, 
                  noiseSuppression: false, 
                  autoGainControl: false,
                  channelCount: 1,
                  latency: 0,
              } as any
          });
          liveStreamRef.current = stream;
          initSilentStream(); // Setup the silent track for muting

          // B. Generate Station ID & Init Peer
          const myId = `np-${generateStationId()}`;
          setStationId(myId);

          const peer = new Peer(myId, PEER_CONFIG);
          peerRef.current = peer;

          peer.on('open', (id) => {
              console.log('My peer ID is: ' + id);
              setStatusMessage(t('readyForListeners'));
              setFeedState('live');
              
              // Start Pruning Interval (Ghost Listener Killer)
              pruningIntervalRef.current = setInterval(() => {
                  const now = Date.now();
                  const listenersToRemove: string[] = [];
                  
                  // Identify dead peers
                  listenerLastSeenRef.current.forEach((timestamp, id) => {
                      if (now - timestamp > 5000) { // 5 seconds timeout
                          listenersToRemove.push(id);
                      }
                  });

                  if (listenersToRemove.length > 0) {
                      console.log("Pruning dead listeners:", listenersToRemove);
                      
                      // 1. Remove from state
                      setListeners(prev => prev.filter(l => !listenersToRemove.includes(l.id)));
                      
                      // 2. Remove from Selective Broadcast Targets if present
                      setTargetIds(prev => prev.filter(tid => !listenersToRemove.includes(tid)));
                      
                      // 3. Clean up connections
                      listenersToRemove.forEach(id => {
                          listenerLastSeenRef.current.delete(id);
                          
                          const dataConn = activeDataConnsRef.current.get(id);
                          if (dataConn) {
                              dataConn.close();
                              activeDataConnsRef.current.delete(id);
                          }
                          
                          const mediaCall = activeMediaCallsRef.current.get(id);
                          if (mediaCall) {
                              mediaCall.close();
                              activeMediaCallsRef.current.delete(id);
                          }
                      });
                  }
              }, 1000);
          });

          peer.on('error', (err) => {
              console.error(err);
              setStatusMessage(t('connectionError'));
              forceStopLiveFeed();
          });

          peer.on('disconnected', () => {
             console.log('Peer disconnected, reconnecting...');
             peer.reconnect();
          });

          // C. Handle Incoming Listeners
          peer.on('connection', (conn) => {
              // The receiver connects via DataChannel first with metadata
              const theirId = conn.peer;
              const theirName = conn.metadata?.name || 'Unknown Elf';
              
              console.log(`New connection from ${theirName} (${theirId})`);
              
              activeDataConnsRef.current.set(theirId, conn);
              listenerLastSeenRef.current.set(theirId, Date.now()); // Mark alive

              // Update UI list
              setListeners(prev => {
                  if (prev.find(l => l.id === theirId)) return prev;
                  return [...prev, { id: theirId, name: theirName }];
              });
              setStatusMessage(`${t('newListener')}: ${theirName}`);
              
              // Handle Heartbeats
              conn.on('data', (data: any) => {
                  if (data === 'heartbeat') {
                      listenerLastSeenRef.current.set(theirId, Date.now());
                  }
              });

              conn.on('close', () => {
                  // Immediate cleanup if they close gracefully
                  listenerLastSeenRef.current.delete(theirId);
                  activeDataConnsRef.current.delete(theirId);
                  setListeners(prev => prev.filter(l => l.id !== theirId));
              });
              
              // Wait slightly for their peer to be ready to accept call, then CALL them
              setTimeout(() => {
                  if (liveStreamRef.current && peerRef.current && !activeMediaCallsRef.current.has(theirId)) {
                      const call = peer.call(theirId, liveStreamRef.current);
                      activeMediaCallsRef.current.set(theirId, call);
                      
                      call.on('close', () => {
                          activeMediaCallsRef.current.delete(theirId);
                          // We don't remove from listener list here, we let the DataChannel or Heartbeat handle UI logic
                          // to prevent flickering if media reconnects
                      });

                      // Apply routing immediately if we are in selective mode
                      // (audio tracks might need a moment to be ready)
                      setTimeout(updateAudioRouting, 500);
                  }
              }, 1000);
          });

      } catch (e) {
          console.error("Broadcast Start Error:", e);
          setStatusMessage(t('micDenied'));
          forceStopLiveFeed();
      }
  };

  // 2. RECEIVER LOGIC (iPad/iPhone)
  const startReceiver = async () => {
      if (!targetStationId) {
          setStatusMessage(t('enterStationId'));
          setFeedState('idle');
          disableBackgroundMode();
          return;
      }

      try {
          setFeedState('starting');
          setStatusMessage(t('connectingToHq'));

          // A. Init Audio Engine for Output
          const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
          const ctx = new AudioContextClass({ latencyHint: 'interactive' });
          liveContextRef.current = ctx;

          // --- IOS AUDIO RESURRECTION FIX ---
          // 1. Inaudible Oscillator to keep hardware hot
          // iOS aggressively suspends "quiet" audio contexts. We inject a faint 60Hz hum to keep the hardware pipeline active.
          const keepAliveOsc = ctx.createOscillator();
          const keepAliveGain = ctx.createGain();
          keepAliveOsc.type = 'sine';
          keepAliveOsc.frequency.value = 60; // Low rumble
          keepAliveGain.gain.value = 0.001; // Barely audible but non-zero
          keepAliveOsc.connect(keepAliveGain);
          keepAliveGain.connect(ctx.destination);
          keepAliveOsc.start();

          // 2. Auto-Resume Triggers for Resilience
          const resumeAudio = () => {
              if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
                  ctx.resume().then(() => console.log("Audio Context Resumed via Interaction"));
              }
          };

          const onVisibilityChange = () => {
              if (document.visibilityState === 'visible') {
                  resumeAudio();
              }
          };
          
          // Handle automatic system interruptions (e.g. alarm, call, lock screen)
          ctx.onstatechange = () => {
              console.log(`Audio Context State Change: ${ctx.state}`);
              if (ctx.state === 'interrupted') {
                  // Attempt immediate resume if interrupted (common on lock screen)
                  setTimeout(() => ctx.resume(), 100); 
              }
          };

          window.addEventListener('touchstart', resumeAudio);
          window.addEventListener('click', resumeAudio);
          document.addEventListener('visibilitychange', onVisibilityChange);

          // Store cleanup function
          cleanupListenersRef.current = () => {
              window.removeEventListener('touchstart', resumeAudio);
              window.removeEventListener('click', resumeAudio);
              document.removeEventListener('visibilitychange', onVisibilityChange);
              try { keepAliveOsc.stop(); } catch(e) {}
              if (liveContextRef.current) liveContextRef.current.onstatechange = null;
          };

          // B. Init PeerJS
          const peer = new Peer(PEER_CONFIG);
          peerRef.current = peer;

          peer.on('open', (id) => {
              console.log('Receiver ID:', id);
              // Connect to Broadcaster to signal presence AND send Name
              const fullTargetId = `np-${targetStationId.toUpperCase()}`;
              
              const conn = peer.connect(fullTargetId, { 
                  reliable: true,
                  metadata: { name: userName } // SEND NAME HERE
              });
              
              conn.on('open', () => {
                  setStatusMessage(t('handshakeSuccess'));
                  
                  // START HEARTBEAT
                  heartbeatIntervalRef.current = setInterval(() => {
                      if (conn.open) {
                          conn.send('heartbeat');
                      }
                  }, 2000); // Send pulse every 2s
              });
              
              conn.on('error', (err) => {
                  console.error("Connection Error:", err);
                  setStatusMessage(t('hqNotFound'));
                  forceStopLiveFeed();
              });
          });

          peer.on('disconnected', () => {
              console.log('Peer disconnected (background?), attempting reconnect...');
              peer.reconnect();
          });

          peer.on('error', (err: any) => {
              console.error(err);
              if (err.type === 'peer-unavailable') {
                   setStatusMessage(t('stationOfflineOrIdIncorrect'));
                   setTimeout(() => forceStopLiveFeed(), 2000);
              } else {
                   if (err.type !== 'disconnected' && err.type !== 'network' && err.type !== 'server-error') {
                        setStatusMessage(t('connectionFailed'));
                        forceStopLiveFeed();
                   }
              }
          });

          // C. Answer the Call
          peer.on('call', (call) => {
              console.log('Receiving Audio Stream...');
              setStatusMessage(t('streamReceived'));
              setFeedState('live'); // GO LIVE
              
              call.answer(); // Answer without sending stream
              
              call.on('stream', (remoteStream) => {
                  if (liveContextRef.current) {
                      // LATENCY FIX: Use an HTMLAudioElement to manage buffering/drift
                      // We pipe this element into the Web Audio API for volume control
                      
                      const audioEl = new Audio();
                      audioEl.srcObject = remoteStream;
                      audioEl.muted = false; // We mute this *if* we weren't piping to WebAudio, but we want the element to 'play'
                      audioEl.autoplay = true;
                      
                      // Critical: we need to ensure this audio element is actually playing 
                      // but we route it to the context, so we don't hear it twice.
                      // Note: Cross-origin streams into MediaElementSource can be tricky, 
                      // but usually fine with srcObject from WebRTC.
                      
                      incomingAudioRef.current = audioEl;

                      // Start playing
                      audioEl.play().catch(e => console.error("Audio element play error", e));

                      const source = liveContextRef.current.createMediaElementSource(audioEl);
                      // const source = liveContextRef.current.createMediaStreamSource(remoteStream); // OLD METHOD causing drift
                      
                      liveSourceRef.current = source;
                      
                      const gainNode = liveContextRef.current.createGain();
                      liveGainRef.current = gainNode;
                      
                      const compressor = liveContextRef.current.createDynamicsCompressor();
                      liveCompressorRef.current = compressor;

                      gainNode.gain.value = liveVolume; 

                      compressor.threshold.value = -24;
                      compressor.ratio.value = 12;
                      
                      source.connect(gainNode);
                      gainNode.connect(compressor);
                      compressor.connect(liveContextRef.current.destination);
                      
                      if (liveContextRef.current.state === 'suspended') {
                          liveContextRef.current.resume();
                      }

                      // --- DRIFT CORRECTION LOOP ---
                      // Check more frequently (every 500ms) to detect delay
                      if (driftCheckIntervalRef.current) clearInterval(driftCheckIntervalRef.current);
                      
                      driftCheckIntervalRef.current = setInterval(() => {
                          if (audioEl && !audioEl.paused && audioEl.buffered.length > 0) {
                              const bufferedEnd = audioEl.buffered.end(audioEl.buffered.length - 1);
                              const current = audioEl.currentTime;
                              const drift = bufferedEnd - current;

                              // Latency Fix: If we are more than 150ms behind, jump to near the end
                              if (drift > 0.15) {
                                  console.log(`Drift detected: ${drift.toFixed(3)}s. Syncing...`);
                                  // Jump to 0.05s before the end to avoid stalling
                                  audioEl.currentTime = bufferedEnd - 0.05;
                              }
                          }
                      }, 500);
                  }
              });
          });

      } catch (e) {
          console.error("Receiver Start Error:", e);
          forceStopLiveFeed();
      }
  };


  const forceStopLiveFeed = async () => {
      setFeedState('stopping');
      disableBackgroundMode();
      
      // Clear Intervals
      if (heartbeatIntervalRef.current) clearInterval(heartbeatIntervalRef.current);
      if (pruningIntervalRef.current) clearInterval(pruningIntervalRef.current);
      if (driftCheckIntervalRef.current) clearInterval(driftCheckIntervalRef.current);

      // Cleanup Event Listeners (iOS Fix)
      if (cleanupListenersRef.current) {
          cleanupListenersRef.current();
          cleanupListenersRef.current = null;
      }

      // 1. Close PeerJS
      if (peerRef.current) {
          peerRef.current.destroy();
          peerRef.current = null;
      }
      activeMediaCallsRef.current.clear();
      activeDataConnsRef.current.clear();
      listenerLastSeenRef.current.clear();

      // 2. Stop Hardware (Broadcaster)
      if (liveStreamRef.current) {
          liveStreamRef.current.getTracks().forEach(track => track.stop());
          liveStreamRef.current = null;
      }
      // Stop Silent Generator
      if (silentGenContextRef.current) {
          try { await silentGenContextRef.current.close(); } catch(e) {}
          silentGenContextRef.current = null;
      }
      silentStreamRef.current = null;

      // 3. Stop Audio Context (Receiver)
      if (liveContextRef.current) {
          try {
            if (liveContextRef.current.state !== 'closed') {
                await liveContextRef.current.close();
            }
          } catch(e) {}
          liveContextRef.current = null;
      }
      
      // Stop HTML Audio Element
      if (incomingAudioRef.current) {
          incomingAudioRef.current.pause();
          incomingAudioRef.current.srcObject = null;
          incomingAudioRef.current = null;
      }

      // 4. Reset Refs
      liveSourceRef.current = null;
      liveGainRef.current = null;
      liveCompressorRef.current = null;

      setTimeout(() => {
          setFeedState('idle');
          setStatusMessage('');
          setListeners([]);
          setTargetIds([]);
      }, 500);
  };

  // Update volume in real-time (Receiver Only)
  useEffect(() => {
      if (liveGainRef.current && liveContextRef.current) {
          try {
            liveGainRef.current.gain.setTargetAtTime(liveVolume, liveContextRef.current.currentTime, 0.1);
          } catch (e) {}
      }
  }, [liveVolume]);

  // --- LISTENER TOGGLE ---
  const toggleListenerTarget = (id: string) => {
      setTargetIds(prev => {
          if (prev.includes(id)) {
              const newVal = prev.filter(tid => tid !== id);
              return newVal;
          } else {
              return [...prev, id];
          }
      });
  };
  
  const resetToBroadcastAll = () => {
      setTargetIds([]);
  };


  // Styles based on mode
  const containerClasses = isAssistantMode 
    ? "fixed inset-0 z-50 rounded-none h-screen w-screen p-8"
    : "rounded-3xl p-6 h-full border border-red-300/30";

  return (
    <div className={`bg-gradient-to-br from-red-950/95 to-red-900/95 backdrop-blur-xl shadow-2xl relative overflow-hidden group flex flex-col transition-all duration-500 ${containerClasses}`}>
      
      {/* Hidden audio element for background keep-alive */}
      <audio ref={silentAudioRef} src={SILENT_MP3} loop playsInline hidden />

      {/* Decorative Shine */}
      <div className={`absolute top-0 right-0 w-32 h-32 rounded-full blur-3xl -mr-10 -mt-10 pointer-events-none z-0 transition-colors duration-500 bg-blue-500/20`}></div>
      
      {/* Header & Mode Switch */}
      <div className="relative z-10 flex items-center justify-between mb-6 border-b border-red-200/20 pb-4 shrink-0">
        <div className="flex items-center gap-3">
            <div className={`p-2 rounded-full border transition-colors bg-blue-600/20 border-blue-500/50`}>
                <Zap className="text-blue-300 w-6 h-6" />
            </div>
            <div>
            <h2 className={`font-bold text-white tracking-wide font-cinzel ${isAssistantMode ? 'text-3xl' : 'text-2xl'}`}>
                {t('liveBroadcast')}
            </h2>
            <p className={`text-blue-200/60 uppercase tracking-wider ${isAssistantMode ? 'text-sm' : 'text-xs'}`}>
                {isAssistantMode ? t('assistantMode') : t('p2p')}
            </p>
            </div>
        </div>
        
        {/* Toggle Assistant Mode */}
        <button
            onClick={onToggleAssistantMode}
            className="p-2 hover:bg-white/10 rounded-full transition-colors text-white/70 hover:text-white ml-4"
            title={isAssistantMode ? "Exit Assistant Mode" : "Enter Assistant Mode"}
        >
            {isAssistantMode ? <Minimize2 className="w-6 h-6" /> : <Maximize2 className="w-6 h-6" />}
        </button>
      </div>

      {/* Content Container - Scrollable Area */}
      <div className={`relative z-10 flex-1 overflow-y-auto overflow-x-hidden ${isAssistantMode ? 'scrollbar-hide' : 'custom-scrollbar'}`}>
        
        <div className="flex flex-col min-h-full animate-fade-in-up space-y-4 pb-12">
            
            {/* Role Switcher (Visible only when IDLE and NOT in Assistant Mode) */}
            {feedState === 'idle' && !isAssistantMode && (
                <div className="flex w-full bg-black/30 rounded-xl p-1 mb-4 border border-blue-500/20">
                    <button 
                        onClick={() => setRole('broadcaster')}
                        className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-lg text-xs font-bold uppercase transition-all ${role === 'broadcaster' ? 'bg-blue-600 text-white shadow' : 'text-blue-200/40 hover:text-blue-200'}`}
                    >
                        <Cast className="w-4 h-4" /> {t('broadcast')}
                    </button>
                    <button 
                        onClick={() => setRole('receiver')}
                        className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-lg text-xs font-bold uppercase transition-all ${role === 'receiver' ? 'bg-emerald-600 text-white shadow' : 'text-emerald-200/40 hover:text-emerald-200'}`}
                    >
                        <Headphones className="w-4 h-4" /> {t('listen')}
                    </button>
                </div>
            )}

            {/* Receiver Inputs */}
            {role === 'receiver' && feedState === 'idle' && (
                <div className={`mb-6 flex flex-col gap-4 ${isAssistantMode ? 'mt-8 items-center' : ''}`}>
                    <div className="w-full max-w-sm">
                        <label className="text-xs text-blue-200/60 uppercase font-bold mb-2 block pl-1 text-center">{t('stationId')}</label>
                        <input 
                            type="text" 
                            maxLength={4}
                            value={targetStationId}
                            onChange={(e) => setTargetStationId(e.target.value.toUpperCase())}
                            placeholder="ABCD"
                            className={`bg-black/40 border border-blue-500/30 text-center font-mono text-white rounded-xl py-4 tracking-[0.2em] focus:outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-400
                                ${isAssistantMode ? 'text-5xl w-full h-24' : 'text-2xl w-full'}
                            `}
                        />
                    </div>
                    
                    <div className="w-full max-w-sm">
                        <label className="text-xs text-emerald-200/60 uppercase font-bold mb-2 block pl-1 text-center">{t('yourName')}</label>
                        <input 
                            type="text"
                            maxLength={15} 
                            value={userName}
                            onChange={(e) => setUserName(e.target.value)}
                            placeholder="Diana"
                            className={`bg-black/40 border border-emerald-500/30 text-center text-emerald-100 rounded-xl py-3 focus:outline-none focus:border-emerald-400 focus:ring-1 focus:ring-emerald-400
                                ${isAssistantMode ? 'text-2xl w-full h-16' : 'text-lg w-full'}
                            `}
                        />
                    </div>
                </div>
            )}

            <div className={`flex-1 bg-black/30 rounded-xl p-4 border border-blue-500/20 flex flex-col items-center justify-center relative overflow-hidden gap-6 ${isAssistantMode ? 'min-h-[400px]' : 'min-h-[250px]'}`}>
                
                {/* Active Info Overlay - Relative Flow, No Overlap */}
                {feedState === 'live' && role === 'broadcaster' && (
                    <div className="w-full text-center animate-fade-in-up z-20">
                        <p className="text-[10px] text-blue-300 uppercase tracking-widest mb-1">{t('stationId')}</p>
                        <div className="text-4xl font-mono font-black text-white tracking-widest drop-shadow-md">
                            {stationId.split('-')[1]}
                        </div>
                    </div>
                )}
                
                {/* Receiver Info */}
                {feedState === 'live' && role === 'receiver' && (
                    <div className="w-full text-center animate-fade-in-up z-20">
                         <p className="text-[10px] text-emerald-300 uppercase tracking-widest mb-1">{t('connectedTeam')}</p>
                         <div className="text-2xl font-bold text-white drop-shadow-md">
                            {userName}
                        </div>
                    </div>
                )}

                {/* Big Control Button */}
                <button
                    onClick={toggleLiveFeed}
                    disabled={feedState === 'starting' || feedState === 'stopping'}
                    className={`relative rounded-full border-[6px] flex flex-col items-center justify-center transition-all duration-300 z-10 shrink-0
                        ${isAssistantMode ? 'w-64 h-64' : 'w-40 h-40'}
                        ${feedState === 'live'
                            ? 'bg-red-600 border-red-400 shadow-[0_0_60px_rgba(220,38,38,0.6)] scale-110 animate-pulse-slow' 
                            : feedState === 'idle'
                                ? role === 'broadcaster' 
                                    ? 'bg-gradient-to-br from-blue-900 to-slate-900 border-blue-500/30 hover:border-blue-400 hover:shadow-[0_0_30px_rgba(59,130,246,0.3)]'
                                    : 'bg-gradient-to-br from-emerald-900 to-slate-900 border-emerald-500/30 hover:border-emerald-400 hover:shadow-[0_0_30px_rgba(16,185,129,0.3)]'
                                : 'bg-slate-800 border-slate-600 cursor-wait'
                        }
                    `}
                >
                    {feedState === 'idle' && (
                        <div className="flex flex-col items-center">
                            {role === 'broadcaster' ? (
                                <Radio className={`${isAssistantMode ? 'w-20 h-20' : 'w-12 h-12'} text-blue-300 mb-2`} />
                            ) : (
                                <Headphones className={`${isAssistantMode ? 'w-20 h-20' : 'w-12 h-12'} text-emerald-300 mb-2`} />
                            )}
                            <span className={`${role === 'broadcaster' ? 'text-blue-200/50' : 'text-emerald-200/50'} font-bold tracking-widest ${isAssistantMode ? 'text-xl' : 'text-sm'} uppercase`}>
                                {role === 'broadcaster' ? t('goLive') : t('tuneIn')}
                            </span>
                        </div>
                    )}

                    {feedState === 'starting' && (
                        <div className="flex flex-col items-center">
                            <Loader2 className={`${isAssistantMode ? 'w-20 h-20' : 'w-12 h-12'} text-blue-300 animate-spin mb-2`} />
                            <span className="text-blue-300 font-bold tracking-widest text-xs">{t('connecting')}</span>
                        </div>
                    )}

                    {feedState === 'live' && (
                        <div className="flex flex-col items-center pt-8">
                            <Mic className={`${isAssistantMode ? 'w-20 h-20' : 'w-12 h-12'} text-white mb-2 drop-shadow-md`} />
                            <span className="text-white font-black tracking-widest text-lg drop-shadow-md">{t('onAir')}</span>
                        </div>
                    )}

                    {feedState === 'stopping' && (
                            <div className="flex flex-col items-center">
                            <Power className={`${isAssistantMode ? 'w-20 h-20' : 'w-12 h-12'} text-red-300 animate-pulse mb-2`} />
                            <span className="text-red-300 font-bold tracking-widest text-xs">{t('cutting')}</span>
                        </div>
                    )}
                </button>
                
                {/* Status Message */}
                {statusMessage && (
                    <div className="text-sm font-mono text-white/70 bg-black/50 px-3 py-1 rounded-full text-center max-w-full truncate">{statusMessage}</div>
                )}
            </div>

            {/* Receiver Controls */}
            {role === 'receiver' && (
                <div className={`bg-black/20 rounded-xl border border-white/5 ${isAssistantMode ? 'mt-8 p-6' : 'mt-4 p-3'}`}>
                    <div className="flex items-center justify-between mb-4">
                        <div className="flex items-center gap-2 text-emerald-200">
                            <Sliders className="w-5 h-5" />
                            <span className="text-sm font-bold uppercase">{t('headphoneBoost')}</span>
                        </div>
                        <span className="text-sm font-mono text-emerald-400">{Math.round(liveVolume * 10)}%</span>
                    </div>
                    <input 
                        type="range" 
                        min="1" 
                        max="8" 
                        step="0.1" 
                        value={liveVolume}
                        onChange={(e) => setLiveVolume(parseFloat(e.target.value))}
                        disabled={feedState !== 'live'}
                        className={`w-full accent-emerald-500 h-4 bg-emerald-900/30 rounded-lg appearance-none cursor-pointer ${feedState !== 'live' ? 'opacity-50 cursor-not-allowed' : ''}`}
                    />
                </div>
            )}
            
            {/* Broadcaster: Connected Team List & Selective Broadcast */}
            {role === 'broadcaster' && feedState === 'live' && (
                <div className="mt-4 bg-black/40 rounded-xl p-3 border border-white/10 overflow-hidden flex flex-col">
                    <div className="flex items-center justify-between mb-3 border-b border-white/5 pb-2">
                        <p className="text-xs text-blue-200/50 uppercase font-bold">{t('connectedTeam')} ({listeners.length})</p>
                        
                        {/* Broadcast All / Selective Toggle Indicator */}
                        <button 
                            onClick={resetToBroadcastAll}
                            disabled={targetIds.length === 0}
                            className={`text-[10px] font-bold uppercase px-2 py-1 rounded transition-all flex items-center gap-1
                                ${targetIds.length === 0 
                                    ? 'bg-green-500 text-white shadow-lg shadow-green-900/50' 
                                    : 'bg-white/5 text-white/30 hover:bg-white/10'}
                            `}
                        >
                             <Users className="w-3 h-3" /> {t('broadcastingToAll')}
                        </button>
                    </div>
                    
                    <div className="overflow-y-auto custom-scrollbar max-h-40 space-y-2">
                        {listeners.length === 0 ? (
                            <p className="text-center text-white/20 text-xs py-4 italic">{t('nobodyListening')}</p>
                        ) : (
                            listeners.map(listener => {
                                const isTargeted = targetIds.length === 0 || targetIds.includes(listener.id);
                                return (
                                    <button
                                        key={listener.id}
                                        onClick={() => toggleListenerTarget(listener.id)}
                                        className={`w-full flex items-center justify-between p-2 rounded-lg transition-all border
                                            ${isTargeted 
                                                ? 'bg-blue-500/10 border-blue-500/30 hover:bg-blue-500/20' 
                                                : 'bg-black/20 border-white/5 opacity-50 hover:opacity-70'}
                                        `}
                                    >
                                        <div className="flex items-center gap-2">
                                            <div className={`p-1 rounded-full ${isTargeted ? 'bg-green-500 text-white' : 'bg-gray-700 text-gray-400'}`}>
                                                <User className="w-3 h-3" />
                                            </div>
                                            <span className={`text-sm font-bold ${isTargeted ? 'text-white' : 'text-gray-400'}`}>
                                                {listener.name}
                                            </span>
                                        </div>
                                        
                                        {isTargeted ? (
                                            <div className="flex items-center gap-1 text-[10px] text-green-400 font-mono">
                                                <Signal className="w-3 h-3 animate-pulse" /> {t('onAir')}
                                            </div>
                                        ) : (
                                            <div className="flex items-center gap-1 text-[10px] text-red-400 font-mono">
                                                <Lock className="w-3 h-3" /> MUTED
                                            </div>
                                        )}
                                    </button>
                                );
                            })
                        )}
                    </div>
                    
                    {targetIds.length > 0 && (
                         <div className="mt-2 text-center">
                            <p className="text-[10px] text-yellow-500 uppercase font-bold tracking-widest animate-pulse">
                                ⚠ {t('privateChannel')}
                            </p>
                         </div>
                    )}
                </div>
            )}
        </div>

      </div>

      <style>{`
        .scrollbar-hide::-webkit-scrollbar {
            display: none;
        }
        .scrollbar-hide {
            -ms-overflow-style: none;
            scrollbar-width: none;
        }
      `}</style>
    </div>
  );
};

// Helper component for volume icon
const Sliders: React.FC<{className?: string}> = ({className}) => (
    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}><line x1="4" x2="4" y1="21" y2="14"/><line x1="4" x2="4" y1="10" y2="3"/><line x1="12" x2="12" y1="21" y2="12"/><line x1="12" x2="12" y1="8" y2="3"/><line x1="20" x2="20" y1="21" y2="16"/><line x1="20" x2="20" y1="12" y2="3"/><line x1="2" x2="6" y1="14" y2="14"/><line x1="10" x2="14" y1="8" y2="8"/><line x1="18" x2="22" y1="16" y2="16"/></svg>
);

export default BilingualAnnouncer;
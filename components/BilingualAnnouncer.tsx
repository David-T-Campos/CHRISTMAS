import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Mic, Loader2, Signal, Radio, Zap, Power, Cast, Headphones, Maximize2, Minimize2, Users, User, Lock } from 'lucide-react';
import { Peer, MediaConnection, DataConnection } from 'peerjs';
import { useLanguage } from '../contexts/LanguageContext';

type BroadcastRole = 'broadcaster' | 'receiver';
type FeedState = 'idle' | 'starting' | 'live' | 'stopping';

interface Listener {
    id: string;
    name: string;
}

// ============================================================
// FIX #1: HEARTBEAT TIMING CONSTANTS
// Increased timeouts to be more forgiving of network conditions
// ============================================================
const HEARTBEAT_INTERVAL_MS = 3000;  // Receiver sends every 3s (was implicit 2s)
const HEARTBEAT_TIMEOUT_MS = 15000;  // Broadcaster prunes after 15s (was 5s)
const PRUNING_CHECK_INTERVAL_MS = 5000; // Check less frequently (was 1s)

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
  
  const [role, setRole] = useState<BroadcastRole>('broadcaster');
  const [feedState, setFeedState] = useState<FeedState>('idle');
  const [liveVolume, setLiveVolume] = useState(4.0);
  
  const [stationId, setStationId] = useState('');
  const [targetStationId, setTargetStationId] = useState('');
  const [userName, setUserName] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  
  const [listeners, setListeners] = useState<Listener[]>([]);
  const [targetIds, setTargetIds] = useState<string[]>([]);
  
  // Audio Refs
  const liveContextRef = useRef<AudioContext | null>(null);
  const liveStreamRef = useRef<MediaStream | null>(null);
  const liveSourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const liveGainRef = useRef<GainNode | null>(null);
  const liveCompressorRef = useRef<DynamicsCompressorNode | null>(null);
  const incomingAudioRef = useRef<HTMLAudioElement | null>(null);
  const driftCheckIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  
  // Silent Stream Refs
  const silentGenContextRef = useRef<AudioContext | null>(null);
  const silentStreamRef = useRef<MediaStream | null>(null);

  // PeerJS Refs
  const peerRef = useRef<Peer | null>(null);
  const activeMediaCallsRef = useRef<Map<string, MediaConnection>>(new Map());
  const activeDataConnsRef = useRef<Map<string, DataConnection>>(new Map());
  
  // Heartbeat Refs
  const listenerLastSeenRef = useRef<Map<string, number>>(new Map());
  const heartbeatIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pruningIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Background Keep-Alive Refs
  const silentAudioRef = useRef<HTMLAudioElement | null>(null);
  const wakeLockRef = useRef<any>(null); // Use any for WakeLockSentinel compatibility
  const cleanupListenersRef = useRef<(() => void) | null>(null);
  
  // ============================================================
  // FIX #2: AGGRESSIVE AUDIO CONTEXT RESUME
  // Centralized function to be called on any user interaction
  // ============================================================
  const resumeAudioContext = useCallback(() => {
    if (liveContextRef.current) {
      const ctx = liveContextRef.current;
      if (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted') {
        ctx.resume()
          .then(() => console.log('AudioContext resumed successfully'))
          .catch(e => console.warn('AudioContext resume failed:', e));
      }
    }
  }, []);

  // Effect: Enforce Assistant Mode Rules
  useEffect(() => {
    if (isAssistantMode) {
        setRole('receiver');
        if (feedState === 'live' && role === 'broadcaster') {
            forceStopLiveFeed();
        }
    }
  }, [isAssistantMode]);

  // Effect: Update Audio Routing when targets change
  useEffect(() => {
      if (role === 'broadcaster' && feedState === 'live' && liveStreamRef.current) {
          updateAudioRouting();
      }
  }, [targetIds, listeners]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      forceStopLiveFeed();
    };
  }, []);
  
  // ============================================================
  // FIX #2 CONTINUED: Global interaction listeners for audio resume
  // ============================================================
  useEffect(() => {
    const handleInteraction = () => resumeAudioContext();
    
    window.addEventListener('touchstart', handleInteraction, { passive: true });
    window.addEventListener('click', handleInteraction, { passive: true });
    window.addEventListener('keydown', handleInteraction, { passive: true });
    
    return () => {
      window.removeEventListener('touchstart', handleInteraction);
      window.removeEventListener('click', handleInteraction);
      window.removeEventListener('keydown', handleInteraction);
    };
  }, [resumeAudioContext]);

  const updateAudioRouting = () => {
      const audioTrack = liveStreamRef.current?.getAudioTracks()[0];
      const silentTrack = silentStreamRef.current?.getAudioTracks()[0];
      
      if (!audioTrack || !silentTrack) return;

      activeMediaCallsRef.current.forEach((call, peerId) => {
          const sender = call.peerConnection?.getSenders().find(s => s.track?.kind === 'audio');
          if (sender) {
              const shouldHear = targetIds.length === 0 || targetIds.includes(peerId);
              const trackToSend = shouldHear ? audioTrack : silentTrack;
              
              sender.replaceTrack(trackToSend).catch(err => {
                  console.warn(`Failed to replace track for ${peerId}`, err);
              });
          }
      });
  };

  const initSilentStream = () => {
      if (!silentGenContextRef.current) {
          const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
          const ctx = new AudioContextClass();
          silentGenContextRef.current = ctx;
          
          const dst = ctx.createMediaStreamDestination();
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          gain.gain.value = 0;
          
          osc.connect(gain);
          gain.connect(dst);
          osc.start();
          
          silentStreamRef.current = dst.stream;
      }
  };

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

  const toggleLiveFeed = async () => {
      if (feedState === 'starting' || feedState === 'stopping') return;

      // FIX #2: Resume audio context on any state change attempt
      resumeAudioContext();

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
              enableBackgroundMode();
              startReceiver();
          }
      }
  };

  // ============================================================
  // BROADCASTER LOGIC - With Fixed Heartbeat/Pruning
  // ============================================================
  const startBroadcast = async () => {
      try {
          setFeedState('starting');
          setStatusMessage(t('initializingStation'));
          setListeners([]);
          setTargetIds([]);
          listenerLastSeenRef.current.clear();
          activeDataConnsRef.current.clear();
          activeMediaCallsRef.current.clear();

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
          initSilentStream();

          const myId = `np-${generateStationId()}`;
          setStationId(myId);

          const peer = new Peer(myId, PEER_CONFIG);
          peerRef.current = peer;

          peer.on('open', (id) => {
              console.log('Broadcaster Peer ID:', id);
              setStatusMessage(t('readyForListeners'));
              setFeedState('live');
              
              // ============================================================
              // FIX #1: Less aggressive pruning with longer timeout
              // ============================================================
              pruningIntervalRef.current = setInterval(() => {
                  const now = Date.now();
                  const listenersToRemove: string[] = [];
                  
                  listenerLastSeenRef.current.forEach((timestamp, listenerId) => {
                      const timeSinceLastSeen = now - timestamp;
                      if (timeSinceLastSeen > HEARTBEAT_TIMEOUT_MS) {
                          console.log(`Listener ${listenerId} timed out after ${timeSinceLastSeen}ms`);
                          listenersToRemove.push(listenerId);
                      }
                  });

                  if (listenersToRemove.length > 0) {
                      console.log("Pruning dead listeners:", listenersToRemove);
                      
                      setListeners(prev => prev.filter(l => !listenersToRemove.includes(l.id)));
                      setTargetIds(prev => prev.filter(tid => !listenersToRemove.includes(tid)));
                      
                      listenersToRemove.forEach(id => {
                          listenerLastSeenRef.current.delete(id);
                          
                          const dataConn = activeDataConnsRef.current.get(id);
                          if (dataConn) {
                              try { dataConn.close(); } catch(e) {}
                              activeDataConnsRef.current.delete(id);
                          }
                          
                          const mediaCall = activeMediaCallsRef.current.get(id);
                          if (mediaCall) {
                              try { mediaCall.close(); } catch(e) {}
                              activeMediaCallsRef.current.delete(id);
                          }
                      });
                  }
              }, PRUNING_CHECK_INTERVAL_MS);
          });

          peer.on('error', (err) => {
              console.error('Broadcaster peer error:', err);
              setStatusMessage(t('connectionError'));
              forceStopLiveFeed();
          });

          peer.on('disconnected', () => {
             console.log('Peer disconnected, reconnecting...');
             peer.reconnect();
          });

          // Handle Incoming Data Connections
          peer.on('connection', (conn) => {
              const theirId = conn.peer;
              const theirName = conn.metadata?.name || 'Unknown Elf';
              
              console.log(`New data connection from ${theirName} (${theirId})`);
              
              // ============================================================
              // FIX #1: Mark alive with a generous initial timestamp
              // Add extra buffer time for initial connection setup
              // ============================================================
              const initialTimestamp = Date.now() + 5000; // 5s grace period
              listenerLastSeenRef.current.set(theirId, initialTimestamp);
              activeDataConnsRef.current.set(theirId, conn);

              // Add to UI list
              setListeners(prev => {
                  if (prev.find(l => l.id === theirId)) return prev;
                  return [...prev, { id: theirId, name: theirName }];
              });
              setStatusMessage(`${t('newListener')}: ${theirName}`);
              
              conn.on('open', () => {
                  console.log(`Data channel open with ${theirName}`);
                  // Update timestamp on successful open
                  listenerLastSeenRef.current.set(theirId, Date.now());
                  
                  // ============================================================
                  // FIX #3: Signal receiver we're ready, then make the call
                  // This replaces the arbitrary 1-second timeout
                  // ============================================================
                  conn.send({ type: 'ready-for-call' });
              });
              
              // Handle incoming messages
              conn.on('data', (data: unknown) => {
                  if (data === 'heartbeat') {
                      listenerLastSeenRef.current.set(theirId, Date.now());
                  } else if (typeof data === 'object' && data !== null) {
                      const msg = data as { type?: string };
                      if (msg.type === 'ready-to-receive') {
                          // ============================================================
                          // FIX #3: Make call when receiver signals ready
                          // ============================================================
                          if (liveStreamRef.current && peerRef.current && !activeMediaCallsRef.current.has(theirId)) {
                              console.log(`Making call to ${theirName}`);
                              const call = peerRef.current.call(theirId, liveStreamRef.current);
                              activeMediaCallsRef.current.set(theirId, call);
                              
                              call.on('close', () => {
                                  console.log(`Media call closed with ${theirId}`);
                                  activeMediaCallsRef.current.delete(theirId);
                              });

                              call.on('error', (err) => {
                                  console.error(`Media call error with ${theirId}:`, err);
                              });

                              // Apply routing after a short delay for track readiness
                              setTimeout(updateAudioRouting, 200);
                          }
                      }
                  }
              });

              // ============================================================
              // FIX #1: Use conn.on('close') as primary cleanup
              // ============================================================
              conn.on('close', () => {
                  console.log(`Data connection closed: ${theirId}`);
                  listenerLastSeenRef.current.delete(theirId);
                  activeDataConnsRef.current.delete(theirId);
                  setListeners(prev => prev.filter(l => l.id !== theirId));
                  setTargetIds(prev => prev.filter(tid => tid !== theirId));
                  
                  // Also close media call if exists
                  const mediaCall = activeMediaCallsRef.current.get(theirId);
                  if (mediaCall) {
                      try { mediaCall.close(); } catch(e) {}
                      activeMediaCallsRef.current.delete(theirId);
                  }
              });
              
              conn.on('error', (err) => {
                  console.error(`Data connection error with ${theirId}:`, err);
              });
          });

      } catch (e) {
          console.error("Broadcast Start Error:", e);
          setStatusMessage(t('micDenied'));
          forceStopLiveFeed();
      }
  };

  // ============================================================
  // RECEIVER LOGIC - With Simplified Audio Pipeline
  // ============================================================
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

          // ============================================================
          // FIX #2: Initialize AudioContext early, with immediate resume attempt
          // ============================================================
          const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
          const ctx = new AudioContextClass({ latencyHint: 'interactive' });
          liveContextRef.current = ctx;

          // Try to resume immediately (may work if this is from user gesture)
          if (ctx.state === 'suspended') {
              ctx.resume().catch(() => {});
          }

          // Keep-alive oscillator
          const keepAliveOsc = ctx.createOscillator();
          const keepAliveGain = ctx.createGain();
          keepAliveOsc.type = 'sine';
          keepAliveOsc.frequency.value = 60;
          keepAliveGain.gain.value = 0.001;
          keepAliveOsc.connect(keepAliveGain);
          keepAliveGain.connect(ctx.destination);
          keepAliveOsc.start();

          // Auto-resume on visibility/interaction
          const handleResume = () => {
              if (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted') {
                  ctx.resume().then(() => console.log("AudioContext Resumed"));
              }
          };

          const onVisibilityChange = () => {
              if (document.visibilityState === 'visible') {
                  handleResume();
                  // Also try to resume any paused audio element
                  if (incomingAudioRef.current && incomingAudioRef.current.paused) {
                      incomingAudioRef.current.play().catch(() => {});
                  }
              }
          };
          
          ctx.onstatechange = () => {
              console.log(`AudioContext State: ${ctx.state}`);
              if ((ctx.state as string) === 'interrupted') {
                  setTimeout(() => ctx.resume().catch(() => {}), 100);
              }
          };

          window.addEventListener('touchstart', handleResume, { passive: true });
          window.addEventListener('click', handleResume, { passive: true });
          document.addEventListener('visibilitychange', onVisibilityChange);

          cleanupListenersRef.current = () => {
              window.removeEventListener('touchstart', handleResume);
              window.removeEventListener('click', handleResume);
              document.removeEventListener('visibilitychange', onVisibilityChange);
              try { keepAliveOsc.stop(); } catch(e) {}
              if (liveContextRef.current) liveContextRef.current.onstatechange = null;
          };

          // Initialize PeerJS
          const peer = new Peer(PEER_CONFIG);
          peerRef.current = peer;
          
          // Store reference to data connection for heartbeat
          let dataConnection: DataConnection | null = null;

          peer.on('open', (id) => {
              console.log('Receiver Peer ID:', id);
              
              const fullTargetId = `np-${targetStationId.toUpperCase()}`;
              
              const conn = peer.connect(fullTargetId, { 
                  reliable: true,
                  metadata: { name: userName }
              });
              
              dataConnection = conn;
              
              conn.on('open', () => {
                  console.log('Data connection opened');
                  setStatusMessage(t('handshakeSuccess'));
                  
                  // ============================================================
                  // FIX #1: Send heartbeat IMMEDIATELY on connection open
                  // ============================================================
                  conn.send('heartbeat');
                  
                  // Then start regular heartbeat interval
                  heartbeatIntervalRef.current = setInterval(() => {
                      if (conn.open) {
                          conn.send('heartbeat');
                      }
                  }, HEARTBEAT_INTERVAL_MS);
              });
              
              conn.on('data', (data: unknown) => {
                  if (typeof data === 'object' && data !== null) {
                      const msg = data as { type?: string };
                      if (msg.type === 'ready-for-call') {
                          // ============================================================
                          // FIX #3: Signal broadcaster we're ready to receive the call
                          // ============================================================
                          console.log('Broadcaster ready, signaling ready-to-receive');
                          conn.send({ type: 'ready-to-receive' });
                      }
                  }
              });
              
              conn.on('close', () => {
                  console.log('Data connection closed by broadcaster');
                  setStatusMessage(t('stationOffline'));
                  forceStopLiveFeed();
              });
              
              conn.on('error', (err) => {
                  console.error("Data Connection Error:", err);
                  setStatusMessage(t('hqNotFound'));
                  forceStopLiveFeed();
              });
          });

          peer.on('disconnected', () => {
              console.log('Peer disconnected, attempting reconnect...');
              peer.reconnect();
          });

          peer.on('error', (err: any) => {
              console.error('Peer error:', err);
              if (err.type === 'peer-unavailable') {
                   setStatusMessage(t('stationOfflineOrIdIncorrect'));
                   setTimeout(() => forceStopLiveFeed(), 2000);
              } else if (err.type !== 'disconnected' && err.type !== 'network' && err.type !== 'server-error') {
                   setStatusMessage(t('connectionFailed'));
                   forceStopLiveFeed();
              }
          });

          // Handle incoming media call
          peer.on('call', (call) => {
              console.log('Receiving incoming call...');
              setStatusMessage(t('streamReceived'));
              setFeedState('live');
              
              call.answer();
              
              call.on('stream', (remoteStream) => {
                  console.log('Remote stream received');
                  
                  // ============================================================
                  // FIX #2: SIMPLIFIED AUDIO PIPELINE
                  // Try direct HTMLAudioElement first (most reliable on iOS)
                  // Then optionally pipe through WebAudio for volume boost
                  // ============================================================
                  
                  const audioEl = document.createElement('audio');
                  audioEl.srcObject = remoteStream;
                  audioEl.autoplay = true;
                  (audioEl as any).playsInline = true;
                  // Important: Don't set muted - we want to hear it
                  // @ts-ignore - Safari webkit prefix
                  (audioEl as any).webkitPlaysInline = true;
                  
                  incomingAudioRef.current = audioEl;

                  // Try to play immediately
                  const playPromise = audioEl.play();
                  
                  if (playPromise !== undefined) {
                      playPromise
                          .then(() => {
                              console.log('Audio element playing successfully');
                              // ============================================================
                              // FIX #2: Now try to add WebAudio processing for volume boost
                              // If this fails, audio still plays through the element directly
                              // ============================================================
                              tryConnectWebAudio(audioEl, remoteStream);
                          })
                          .catch(err => {
                              console.error("Audio play error, waiting for interaction:", err);
                              setStatusMessage('TAP SCREEN TO ENABLE AUDIO');
                              
                              // Set up one-time interaction handler to start audio
                              const startAudioOnInteraction = () => {
                                  audioEl.play()
                                      .then(() => {
                                          console.log('Audio started after interaction');
                                          setStatusMessage(t('streamReceived'));
                                          tryConnectWebAudio(audioEl, remoteStream);
                                      })
                                      .catch(e => console.error('Still cannot play:', e));
                                  window.removeEventListener('touchstart', startAudioOnInteraction);
                                  window.removeEventListener('click', startAudioOnInteraction);
                              };
                              
                              window.addEventListener('touchstart', startAudioOnInteraction, { once: true });
                              window.addEventListener('click', startAudioOnInteraction, { once: true });
                          });
                  }
              });
              
              call.on('close', () => {
                  console.log('Media call closed');
              });
              
              call.on('error', (err) => {
                  console.error('Media call error:', err);
              });
          });

      } catch (e) {
          console.error("Receiver Start Error:", e);
          forceStopLiveFeed();
      }
  };
  
  // ============================================================
  // FIX #2: Separate function to try WebAudio connection
  // If this fails, audio still plays directly through the element
  // ============================================================
  const tryConnectWebAudio = (audioEl: HTMLAudioElement, remoteStream: MediaStream) => {
      const ctx = liveContextRef.current;
      if (!ctx) {
          console.log('No AudioContext, using direct playback');
          return;
      }
      
      // Resume context first
      if (ctx.state === 'suspended') {
          ctx.resume().catch(() => {});
      }
      
      try {
          // ============================================================
          // FIX #2: Use MediaStreamSource instead of MediaElementSource
          // This is more reliable for WebRTC streams on iOS
          // We keep the audio element playing directly as a fallback
          // ============================================================
          
          // First, mute the audio element to prevent double audio
          audioEl.muted = true;
          
          // Create source from the stream directly (more reliable than MediaElementSource)
          const source = ctx.createMediaStreamSource(remoteStream);
          
          const gainNode = ctx.createGain();
          liveGainRef.current = gainNode;
          
          const compressor = ctx.createDynamicsCompressor();
          liveCompressorRef.current = compressor;

          gainNode.gain.value = liveVolume; 

          compressor.threshold.value = -24;
          compressor.ratio.value = 12;
          
          source.connect(gainNode);
          gainNode.connect(compressor);
          compressor.connect(ctx.destination);
          
          console.log('WebAudio pipeline connected successfully');
          
          // ============================================================
          // FIX #2: Fallback mechanism - if WebAudio stops working,
          // unmute the audio element
          // ============================================================
          let webAudioWorking = true;
          
          const checkWebAudio = setInterval(() => {
              if (!liveContextRef.current || liveContextRef.current.state === 'closed') {
                  clearInterval(checkWebAudio);
                  return;
              }
              
              // If context gets suspended/interrupted and we can't resume, fall back
              if ((ctx.state === 'suspended' || (ctx.state as string) === 'interrupted') && webAudioWorking) {
                  ctx.resume().catch(() => {
                      console.log('WebAudio failed, falling back to direct playback');
                      webAudioWorking = false;
                      if (incomingAudioRef.current) {
                          incomingAudioRef.current.muted = false;
                      }
                  });
              }
          }, 1000);
          
          // Store cleanup
          const originalCleanup = cleanupListenersRef.current;
          cleanupListenersRef.current = () => {
              clearInterval(checkWebAudio);
              if (originalCleanup) originalCleanup();
          };
          
      } catch (e) {
          console.error('Failed to connect WebAudio, using direct playback:', e);
          // Unmute audio element to enable direct playback
          audioEl.muted = false;
      }
      
      // ============================================================
      // Drift correction (keep this as it's useful)
      // ============================================================
      if (driftCheckIntervalRef.current) clearInterval(driftCheckIntervalRef.current);
      
      driftCheckIntervalRef.current = setInterval(() => {
          if (audioEl && !audioEl.paused && audioEl.buffered.length > 0) {
              try {
                  const bufferedEnd = audioEl.buffered.end(audioEl.buffered.length - 1);
                  const current = audioEl.currentTime;
                  const drift = bufferedEnd - current;

                  if (drift > 0.15) {
                      console.log(`Drift detected: ${drift.toFixed(3)}s. Syncing...`);
                      audioEl.currentTime = bufferedEnd - 0.05;
                  }
              } catch (e) {
                  // Buffered range may be empty, ignore
              }
          }
      }, 500);
  };

  const forceStopLiveFeed = async () => {
      setFeedState('stopping');
      disableBackgroundMode();
      
      // Clear all intervals
      if (heartbeatIntervalRef.current) {
          clearInterval(heartbeatIntervalRef.current);
          heartbeatIntervalRef.current = null;
      }
      if (pruningIntervalRef.current) {
          clearInterval(pruningIntervalRef.current);
          pruningIntervalRef.current = null;
      }
      if (driftCheckIntervalRef.current) {
          clearInterval(driftCheckIntervalRef.current);
          driftCheckIntervalRef.current = null;
      }

      // Cleanup event listeners
      if (cleanupListenersRef.current) {
          cleanupListenersRef.current();
          cleanupListenersRef.current = null;
      }

      // Close PeerJS
      if (peerRef.current) {
          try { peerRef.current.destroy(); } catch(e) {}
          peerRef.current = null;
      }
      activeMediaCallsRef.current.clear();
      activeDataConnsRef.current.clear();
      listenerLastSeenRef.current.clear();

      // Stop microphone (Broadcaster)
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

      // Stop Audio Context (Receiver)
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
          try {
              incomingAudioRef.current.pause();
              incomingAudioRef.current.srcObject = null;
          } catch(e) {}
          incomingAudioRef.current = null;
      }

      // Reset refs
      liveSourceRef.current = null;
      liveGainRef.current = null;
      liveCompressorRef.current = null;

      setTimeout(() => {
          setFeedState('idle');
          setStatusMessage('');
          setListeners([]);
          setTargetIds([]);
      }, 300);
  };

  // Update volume in real-time
  useEffect(() => {
      if (liveGainRef.current) {
          try {
            const ctx = liveContextRef.current;
            if (ctx && ctx.state !== 'closed') {
                liveGainRef.current.gain.setTargetAtTime(liveVolume, ctx.currentTime, 0.1);
            }
          } catch (e) {}
      }
  }, [liveVolume]);

  const toggleListenerTarget = (id: string) => {
      setTargetIds(prev => {
          if (prev.includes(id)) {
              return prev.filter(tid => tid !== id);
          } else {
              return [...prev, id];
          }
      });
  };
  
  const resetToBroadcastAll = () => {
      setTargetIds([]);
  };

  const containerClasses = isAssistantMode 
    ? "fixed inset-0 z-50 rounded-none h-screen w-screen p-8"
    : "rounded-3xl p-6 h-full border border-red-300/30";

  return (
    <div className={`bg-gradient-to-br from-red-950/95 to-red-900/95 backdrop-blur-xl shadow-2xl relative overflow-hidden group flex flex-col transition-all duration-500 ${containerClasses}`}>
      
      <audio ref={silentAudioRef} src={SILENT_MP3} loop playsInline hidden />

      <div className={`absolute top-0 right-0 w-32 h-32 rounded-full blur-3xl -mr-10 -mt-10 pointer-events-none z-0 transition-colors duration-500 bg-blue-500/20`}></div>
      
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
        
        <button
            onClick={onToggleAssistantMode}
            className="p-2 hover:bg-white/10 rounded-full transition-colors text-white/70 hover:text-white ml-4"
            title={isAssistantMode ? "Exit Assistant Mode" : "Enter Assistant Mode"}
        >
            {isAssistantMode ? <Minimize2 className="w-6 h-6" /> : <Maximize2 className="w-6 h-6" />}
        </button>
      </div>

      <div className={`relative z-10 flex-1 overflow-y-auto overflow-x-hidden ${isAssistantMode ? 'scrollbar-hide' : 'custom-scrollbar'}`}>
        
        <div className="flex flex-col min-h-full animate-fade-in-up space-y-4 pb-12">
            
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
                
                {feedState === 'live' && role === 'broadcaster' && (
                    <div className="w-full text-center animate-fade-in-up z-20">
                        <p className="text-[10px] text-blue-300 uppercase tracking-widest mb-1">{t('stationId')}</p>
                        <div className="text-4xl font-mono font-black text-white tracking-widest drop-shadow-md">
                            {stationId.split('-')[1]}
                        </div>
                    </div>
                )}
                
                {feedState === 'live' && role === 'receiver' && (
                    <div className="w-full text-center animate-fade-in-up z-20">
                         <p className="text-[10px] text-emerald-300 uppercase tracking-widest mb-1">{t('connectedTeam')}</p>
                         <div className="text-2xl font-bold text-white drop-shadow-md">
                            {userName}
                        </div>
                    </div>
                )}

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
                
                {statusMessage && (
                    <div className="text-sm font-mono text-white/70 bg-black/50 px-3 py-1 rounded-full text-center max-w-full truncate">{statusMessage}</div>
                )}
            </div>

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
            
            {role === 'broadcaster' && feedState === 'live' && (
                <div className="mt-4 bg-black/40 rounded-xl p-3 border border-white/10 overflow-hidden flex flex-col">
                    <div className="flex items-center justify-between mb-3 border-b border-white/5 pb-2">
                        <p className="text-xs text-blue-200/50 uppercase font-bold">{t('connectedTeam')} ({listeners.length})</p>
                        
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

const Sliders: React.FC<{className?: string}> = ({className}) => (
    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}><line x1="4" x2="4" y1="21" y2="14"/><line x1="4" x2="4" y1="10" y2="3"/><line x1="12" x2="12" y1="21" y2="12"/><line x1="12" x2="12" y1="8" y2="3"/><line x1="20" x2="20" y1="21" y2="16"/><line x1="20" x2="20" y1="12" y2="3"/><line x1="2" x2="6" y1="14" y2="14"/><line x1="10" x2="14" y1="8" y2="8"/><line x1="18" x2="22" y1="16" y2="16"/></svg>
);

export default BilingualAnnouncer;
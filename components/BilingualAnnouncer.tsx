import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Mic, MicOff, Loader2, Signal, Radio, Zap, Power, Cast, Headphones, Maximize2, Minimize2, Users, User, Lock } from 'lucide-react';
import { Peer, MediaConnection, DataConnection } from 'peerjs';
import { useLanguage } from '../contexts/LanguageContext';

type BroadcastRole = 'broadcaster' | 'receiver';
type FeedState = 'idle' | 'starting' | 'live' | 'stopping';

interface Listener {
    id: string;
    name: string;
}

// ============================================
// CONFIGURATION CONSTANTS
// ============================================
const HEARTBEAT_INTERVAL = 3000;    // Receiver sends heartbeat every 3s
const PRUNE_TIMEOUT = 15000;        // Broadcaster removes listener after 15s of silence
const PRUNE_CHECK_INTERVAL = 5000;  // Broadcaster checks for dead listeners every 5s

const PEER_CONFIG = {
  debug: 1,
  config: {
    iceServers: [],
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
  
  // State
  const [role, setRole] = useState<BroadcastRole>(() => {
    const saved = localStorage.getItem('announcer_role');
    return (saved as BroadcastRole) || 'broadcaster';
  });
  const [feedState, setFeedState] = useState<FeedState>('idle');
  const [liveVolume, setLiveVolume] = useState(4.0);
  const [stationId, setStationId] = useState('');
  const [targetStationId, setTargetStationId] = useState('');
  const [userName, setUserName] = useState(() => {
    return localStorage.getItem('announcer_username') || '';
  });
  const [statusMessage, setStatusMessage] = useState('');
  const [listeners, setListeners] = useState<Listener[]>([]);
  const [targetIds, setTargetIds] = useState<string[]>([]);
  const [isMuted, setIsMuted] = useState(false);
  
  // Audio Refs
  const liveContextRef = useRef<AudioContext | null>(null);
  const liveStreamRef = useRef<MediaStream | null>(null);
  const liveGainRef = useRef<GainNode | null>(null);
  const incomingAudioRef = useRef<HTMLAudioElement | null>(null);

  // Silent Stream Refs
  const silentGenContextRef = useRef<AudioContext | null>(null);
  const silentStreamRef = useRef<MediaStream | null>(null);

  // PeerJS Refs
  const peerRef = useRef<Peer | null>(null);
  const activeMediaCallsRef = useRef<Map<string, MediaConnection>>(new Map());
  const activeDataConnsRef = useRef<Map<string, DataConnection>>(new Map());
  
  // Heartbeat & Pruning Refs
  const listenerLastSeenRef = useRef<Map<string, number>>(new Map());
  const heartbeatIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pruningIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Background Keep-Alive Refs
  const silentAudioRef = useRef<HTMLAudioElement | null>(null);
  const wakeLockRef = useRef<any>(null); // Use any for WakeLockSentinel compatibility
  const wantWakeLockRef = useRef<boolean>(false);
  const cleanupListenersRef = useRef<(() => void) | null>(null);

  // ============================================
  // EFFECTS
  // ============================================
  
  useEffect(() => {
    localStorage.setItem('announcer_role', role);
  }, [role]);

  useEffect(() => {
    localStorage.setItem('announcer_username', userName);
  }, [userName]);

  useEffect(() => {
    if (isAssistantMode) {
        setRole('receiver');
        if (feedState === 'live' && role === 'broadcaster') {
            forceStopLiveFeed();
        }
    }
  }, [isAssistantMode]);

  useEffect(() => {
      if (role === 'broadcaster' && feedState === 'live' && liveStreamRef.current) {
          updateAudioRouting();
      }
  }, [targetIds, listeners]);

  useEffect(() => {
    return () => {
      forceStopLiveFeed();
    };
  }, []);

  // Volume control effect
  useEffect(() => {
      if (liveGainRef.current && liveContextRef.current) {
          try {
            liveGainRef.current.gain.setTargetAtTime(liveVolume, liveContextRef.current.currentTime, 0.1);
          } catch (e) {}
      }
      // Also update direct audio element volume as fallback
      if (incomingAudioRef.current) {
          // Normalize: liveVolume ranges 1-8, map to 0.125 - 1.0 for audio element
          incomingAudioRef.current.volume = Math.min(1, liveVolume / 8);
      }
  }, [liveVolume]);

  // ============================================
  // WAKE LOCK & BACKGROUND HANDLING
  // ============================================

  const requestWakeLock = useCallback(async () => {
    if (!wantWakeLockRef.current) return;
    try {
        if ('wakeLock' in navigator) {
            // Only request if not already active or released
            if (!wakeLockRef.current || (wakeLockRef.current as any).released) {
                wakeLockRef.current = await (navigator as any).wakeLock.request('screen');
                console.log("Wake Lock Acquired");
                
                wakeLockRef.current.addEventListener('release', () => {
                    console.log("Wake Lock Released");
                    // If we still want it and document is visible, try re-acquire immediately
                    if (wantWakeLockRef.current && document.visibilityState === 'visible') {
                        requestWakeLock();
                    }
                });
            }
        }
    } catch (err) {
        console.warn("Wake Lock request failed:", err);
    }
  }, []);

  // Aggressive AudioContext resume helper
  const ensureAudioContextResumed = useCallback(() => {
      if (liveContextRef.current && liveContextRef.current.state !== 'running') {
          liveContextRef.current.resume().then(() => {
              console.log("AudioContext resumed:", liveContextRef.current?.state);
          }).catch(console.warn);
      }
  }, []);

  // Handle Visibility Change to recover state
  useEffect(() => {
    const handleVisibilityChange = () => {
        if (document.visibilityState === 'visible') {
            if (wantWakeLockRef.current) {
                requestWakeLock();
            }
            ensureAudioContextResumed();
            // Ensure silent audio is playing
            if (silentAudioRef.current && silentAudioRef.current.paused) {
                silentAudioRef.current.play().catch(() => {});
            }
            // Ensure incoming audio is playing
            if (incomingAudioRef.current && incomingAudioRef.current.paused && incomingAudioRef.current.srcObject) {
                incomingAudioRef.current.play().catch(() => {});
            }
        }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [requestWakeLock, ensureAudioContextResumed]);

  // Periodic heartbeat to keep AudioContext alive
  useEffect(() => {
      const interval = setInterval(() => {
          if (feedState === 'live' && role === 'receiver') {
               ensureAudioContextResumed();
               if (silentAudioRef.current && silentAudioRef.current.paused) {
                   silentAudioRef.current.play().catch(() => {});
               }
          }
      }, 5000);
      return () => clearInterval(interval);
  }, [feedState, role, ensureAudioContextResumed]);

  // ============================================
  // AUDIO ROUTING (Selective Broadcast)
  // ============================================
  
  const updateAudioRouting = useCallback(() => {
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
  }, [targetIds]);

  // ============================================
  // HELPER FUNCTIONS
  // ============================================

  const initSilentStream = useCallback(() => {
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
  }, []);

  const enableBackgroundMode = useCallback(async () => {
    // Note: Audio playback moved to toggleLiveFeed for immediate user gesture trigger
    wantWakeLockRef.current = true;
    requestWakeLock();
  }, [requestWakeLock]);

  const disableBackgroundMode = useCallback(() => {
      wantWakeLockRef.current = false;
      
      if (silentAudioRef.current) {
          silentAudioRef.current.pause();
          silentAudioRef.current.currentTime = 0;
      }
      if (wakeLockRef.current) {
          wakeLockRef.current.release().catch(() => {});
          wakeLockRef.current = null;
      }
  }, []);

  const toggleMic = useCallback(() => {
    if (liveStreamRef.current) {
        const track = liveStreamRef.current.getAudioTracks()[0];
        if (track) {
            track.enabled = !track.enabled;
            setIsMuted(!track.enabled);
        }
    }
  }, []);

  // ============================================
  // MAIN CONTROL
  // ============================================

  const toggleLiveFeed = async () => {
      // FIX: Play silent audio immediately on user interaction to enable background audio
      if (role === 'receiver' && feedState === 'idle') {
          if (silentAudioRef.current) {
              silentAudioRef.current.volume = 0.01;
              silentAudioRef.current.play().catch(e => console.warn("Background audio trigger failed", e));
          }
      }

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
              // Resume AudioContext just in case
              ensureAudioContextResumed();
              enableBackgroundMode();
              startReceiver();
          }
      }
  };

  // ============================================
  // BROADCASTER LOGIC
  // ============================================

  const startBroadcast = async () => {
      try {
          setFeedState('starting');
          setStatusMessage(t('initializingStation'));
          setListeners([]);
          setTargetIds([]);
          listenerLastSeenRef.current.clear();
          activeDataConnsRef.current.clear();
          activeMediaCallsRef.current.clear();

          // Get microphone
          const stream = await navigator.mediaDevices.getUserMedia({ 
              audio: { 
                  echoCancellation: false, 
                  noiseSuppression: false, 
                  autoGainControl: false,
                  channelCount: 1,
              }
          });
          liveStreamRef.current = stream;
          setIsMuted(false); // Reset mute state
          initSilentStream();

          // Generate Station ID & Init Peer
          const myId = `np-${generateStationId()}`;
          setStationId(myId);

          const peer = new Peer(myId, PEER_CONFIG);
          peerRef.current = peer;

          peer.on('open', (id) => {
              console.log('Broadcaster Peer ID:', id);
              setStatusMessage(t('readyForListeners'));
              setFeedState('live');
              
              // Start pruning interval (less aggressive now)
              pruningIntervalRef.current = setInterval(() => {
                  const now = Date.now();
                  const listenersToRemove: string[] = [];
                  
                  listenerLastSeenRef.current.forEach((timestamp, listenerId) => {
                      if (now - timestamp > PRUNE_TIMEOUT) {
                          listenersToRemove.push(listenerId);
                      }
                  });

                  if (listenersToRemove.length > 0) {
                      console.log("Pruning inactive listeners:", listenersToRemove);
                      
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
              }, PRUNE_CHECK_INTERVAL);
          });

          peer.on('error', (err) => {
              console.error("Broadcaster Peer Error:", err);
              setStatusMessage(t('connectionError'));
              forceStopLiveFeed();
          });

          peer.on('disconnected', () => {
             console.log('Broadcaster disconnected, reconnecting...');
             peer.reconnect();
          });

          // Handle incoming data connections from receivers
          peer.on('connection', (conn) => {
              const theirId = conn.peer;
              const theirName = conn.metadata?.name || 'Unknown';
              
              console.log(`New data connection from ${theirName} (${theirId})`);
              
              activeDataConnsRef.current.set(theirId, conn);
              
              // Mark as alive IMMEDIATELY
              listenerLastSeenRef.current.set(theirId, Date.now());

              // Add to UI list
              setListeners(prev => {
                  if (prev.find(l => l.id === theirId)) return prev;
                  return [...prev, { id: theirId, name: theirName }];
              });
              setStatusMessage(`${t('newListener')}: ${theirName}`);
              
              conn.on('open', () => {
                  // Mark alive again on open to be safe
                  listenerLastSeenRef.current.set(theirId, Date.now());
              });
              
              conn.on('data', (data: unknown) => {
                  if (data === 'heartbeat') {
                      listenerLastSeenRef.current.set(theirId, Date.now());
                  } else if (data === 'ready') {
                      // Receiver is ready to receive the call!
                      console.log(`Receiver ${theirId} is ready, initiating call...`);
                      listenerLastSeenRef.current.set(theirId, Date.now());
                      
                      if (liveStreamRef.current && peerRef.current && !activeMediaCallsRef.current.has(theirId)) {
                          const call = peerRef.current.call(theirId, liveStreamRef.current);
                          activeMediaCallsRef.current.set(theirId, call);
                          
                          call.on('close', () => {
                              activeMediaCallsRef.current.delete(theirId);
                          });

                          // Apply routing after a brief moment for tracks to initialize
                          setTimeout(updateAudioRouting, 200);
                      }
                  }
              });

              conn.on('close', () => {
                  console.log(`Data connection closed: ${theirId}`);
                  listenerLastSeenRef.current.delete(theirId);
                  activeDataConnsRef.current.delete(theirId);
                  setListeners(prev => prev.filter(l => l.id !== theirId));
                  setTargetIds(prev => prev.filter(tid => tid !== theirId));
                  
                  const mediaCall = activeMediaCallsRef.current.get(theirId);
                  if (mediaCall) {
                      try { mediaCall.close(); } catch(e) {}
                      activeMediaCallsRef.current.delete(theirId);
                  }
              });
              
              conn.on('error', (err) => {
                  console.warn(`Data connection error with ${theirId}:`, err);
              });
          });

      } catch (e) {
          console.error("Broadcast Start Error:", e);
          setStatusMessage(t('micDenied'));
          forceStopLiveFeed();
      }
  };

  // ============================================
  // RECEIVER LOGIC (Simplified & Robust Audio)
  // ============================================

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

          // Create AudioContext (for optional gain control)
          const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
          const ctx = new AudioContextClass({ latencyHint: 'interactive' });
          liveContextRef.current = ctx;

          // Resume immediately (user just clicked)
          await ctx.resume();

          // Setup resume listeners for resilience
          const resumeAudio = () => {
              ensureAudioContextResumed();
              // Also try to play the audio element if it got paused
              if (incomingAudioRef.current && incomingAudioRef.current.paused && incomingAudioRef.current.srcObject) {
                  incomingAudioRef.current.play().catch(() => {});
              }
          };

          const onVisibilityChange = () => {
              if (document.visibilityState === 'visible') {
                  resumeAudio();
              }
          };
          
          ctx.onstatechange = () => {
              console.log(`AudioContext state: ${ctx.state}`);
              if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
                  setTimeout(() => ctx.resume().catch(() => {}), 100);
              }
          };

          window.addEventListener('touchstart', resumeAudio, { passive: true });
          window.addEventListener('click', resumeAudio, { passive: true });
          document.addEventListener('visibilitychange', onVisibilityChange);

          cleanupListenersRef.current = () => {
              window.removeEventListener('touchstart', resumeAudio);
              window.removeEventListener('click', resumeAudio);
              document.removeEventListener('visibilitychange', onVisibilityChange);
              if (liveContextRef.current) liveContextRef.current.onstatechange = null;
          };

          // Init PeerJS
          const peer = new Peer(PEER_CONFIG);
          peerRef.current = peer;
          
          let dataConn: DataConnection | null = null;

          peer.on('open', (myId) => {
              console.log('Receiver Peer ID:', myId);
              
              const fullTargetId = `np-${targetStationId.toUpperCase()}`;
              
              const conn = peer.connect(fullTargetId, { 
                  reliable: true,
                  metadata: { name: userName }
              });
              
              dataConn = conn;
              
              conn.on('open', () => {
                  console.log("Data connection open, sending ready signal...");
                  setStatusMessage(t('handshakeSuccess'));
                  
                  // Send immediate heartbeat to mark ourselves alive on broadcaster
                  conn.send('heartbeat');
                  
                  // Signal that we are ready to receive the call
                  conn.send('ready');
                  
                  // Start regular heartbeat
                  heartbeatIntervalRef.current = setInterval(() => {
                      if (conn.open) {
                          conn.send('heartbeat');
                      }
                  }, HEARTBEAT_INTERVAL);
              });
              
              conn.on('close', () => {
                  console.log("Data connection closed by broadcaster");
                  setStatusMessage(t('disconnected'));
                  forceStopLiveFeed();
              });
              
              conn.on('error', (err) => {
                  console.error("Data Connection Error:", err);
                  setStatusMessage(t('hqNotFound'));
                  forceStopLiveFeed();
              });
          });

          peer.on('disconnected', () => {
              console.log('Receiver peer disconnected, reconnecting...');
              peer.reconnect();
          });

          peer.on('error', (err: any) => {
              console.error("Receiver Peer Error:", err);
              if (err.type === 'peer-unavailable') {
                   setStatusMessage(t('stationOfflineOrIdIncorrect'));
                   setTimeout(() => forceStopLiveFeed(), 2000);
              } else if (err.type !== 'disconnected' && err.type !== 'network') {
                   setStatusMessage(t('connectionFailed'));
                   forceStopLiveFeed();
              }
          });

          // Answer incoming calls
          peer.on('call', (call) => {
              console.log('Incoming audio call, answering...');
              setStatusMessage(t('streamReceived'));
              setFeedState('live');
              
              call.answer(); // Answer without sending a stream back
              
              call.on('stream', (remoteStream) => {
                  console.log("Remote stream received, setting up audio...");
                  
                  // ==============================================
                  // SIMPLIFIED AUDIO PIPELINE
                  // Priority: HEAR AUDIO FIRST, then enhance
                  // ==============================================
                  
                  // Step 1: Create audio element and play directly (guaranteed to work)
                  const audioEl = document.createElement('audio');
                  audioEl.srcObject = remoteStream;
                  audioEl.autoplay = true;
                  (audioEl as any).playsInline = true;
                  audioEl.volume = Math.min(1, liveVolume / 8); // Direct volume control
                  
                  incomingAudioRef.current = audioEl;
                  
                  // Play the audio element (this should produce sound on all platforms)
                  const playPromise = audioEl.play();
                  
                  playPromise.then(() => {
                      console.log("Audio element playing successfully");
                      
                      // Step 2: Try to add WebAudio gain control (optional enhancement)
                      // This may fail on some browsers/platforms, but audio will still play
                      tryEnhanceWithWebAudio(remoteStream, audioEl);
                      
                  }).catch((err) => {
                      console.error("Audio element play failed:", err);
                      setStatusMessage(t('audioPlaybackFailed'));
                  });
              });
              
              call.on('close', () => {
                  console.log("Media call closed");
              });
              
              call.on('error', (err) => {
                  console.error("Media call error:", err);
              });
          });

      } catch (e) {
          console.error("Receiver Start Error:", e);
          setStatusMessage(t('connectionFailed'));
          forceStopLiveFeed();
      }
  };

  // Optional WebAudio enhancement (gain boost beyond 100%)
  const tryEnhanceWithWebAudio = (remoteStream: MediaStream, audioEl: HTMLAudioElement) => {
      if (!liveContextRef.current) return;
      
      const ctx = liveContextRef.current;
      
      try {
          // Mute the direct audio element output since we'll route through WebAudio
          // ONLY do this if WebAudio setup succeeds
          
          // Create source from the stream (safer than createMediaElementSource on mobile)
          const source = ctx.createMediaStreamSource(remoteStream);
          
          // Create gain node for volume boost
          const gainNode = ctx.createGain();
          gainNode.gain.value = liveVolume;
          liveGainRef.current = gainNode;
          
          // Optional: Add compressor for consistent levels
          const compressor = ctx.createDynamicsCompressor();
          compressor.threshold.value = -24;
          compressor.ratio.value = 8;
          compressor.attack.value = 0.003;
          compressor.release.value = 0.25;
          
          // Connect the graph
          source.connect(gainNode);
          gainNode.connect(compressor);
          compressor.connect(ctx.destination);
          
          // Now mute the audio element (WebAudio takes over)
          audioEl.volume = 0;
          audioEl.muted = true;
          
          console.log("WebAudio enhancement active (gain boost enabled)");
          
          // Ensure context is running
          if (ctx.state !== 'running') {
              ctx.resume();
          }
          
      } catch (err) {
          console.warn("WebAudio enhancement failed, using direct playback:", err);
          // Audio element continues to play directly - no action needed
          // Just make sure it's not muted
          audioEl.muted = false;
          audioEl.volume = Math.min(1, liveVolume / 8);
      }
  };

  // ============================================
  // CLEANUP
  // ============================================

  const forceStopLiveFeed = async () => {
      setFeedState('stopping');
      disableBackgroundMode();
      
      // Clear intervals
      if (heartbeatIntervalRef.current) {
          clearInterval(heartbeatIntervalRef.current);
          heartbeatIntervalRef.current = null;
      }
      if (pruningIntervalRef.current) {
          clearInterval(pruningIntervalRef.current);
          pruningIntervalRef.current = null;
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

      // Stop mic stream (Broadcaster)
      if (liveStreamRef.current) {
          liveStreamRef.current.getTracks().forEach(track => track.stop());
          liveStreamRef.current = null;
      }
      
      // Stop silent generator
      if (silentGenContextRef.current) {
          try { await silentGenContextRef.current.close(); } catch(e) {}
          silentGenContextRef.current = null;
      }
      silentStreamRef.current = null;

      // Close audio context (Receiver)
      if (liveContextRef.current) {
          try {
            if (liveContextRef.current.state !== 'closed') {
                await liveContextRef.current.close();
            }
          } catch(e) {}
          liveContextRef.current = null;
      }
      
      // Stop audio element
      if (incomingAudioRef.current) {
          incomingAudioRef.current.pause();
          incomingAudioRef.current.srcObject = null;
          incomingAudioRef.current = null;
      }

      // Reset refs
      liveGainRef.current = null;

      setTimeout(() => {
          setFeedState('idle');
          setStatusMessage('');
          setListeners([]);
          setTargetIds([]);
      }, 500);
  };

  // ============================================
  // LISTENER TARGETING (Broadcaster)
  // ============================================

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

  // ============================================
  // RENDER
  // ============================================

  const containerClasses = isAssistantMode 
    ? "fixed inset-0 z-50 rounded-none h-screen w-screen p-8"
    : "rounded-3xl p-6 h-full border border-red-300/30";

  return (
    <div className={`bg-gradient-to-br from-red-950/95 to-red-900/95 backdrop-blur-xl shadow-2xl relative overflow-hidden group flex flex-col transition-all duration-500 ${containerClasses}`}>
      
      {/* Hidden audio element for background keep-alive */}
      <audio ref={silentAudioRef} src={SILENT_MP3} loop playsInline hidden />

      {/* Decorative Shine */}
      <div className="absolute top-0 right-0 w-32 h-32 rounded-full blur-3xl -mr-10 -mt-10 pointer-events-none z-0 bg-blue-500/20" />
      
      {/* Header & Mode Switch */}
      <div className="relative z-10 flex items-center justify-between mb-6 border-b border-red-200/20 pb-4 shrink-0">
        <div className="flex items-center gap-3">
            <div className="p-2 rounded-full border bg-blue-600/20 border-blue-500/50">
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

      {/* Content Container */}
      <div className={`relative z-10 flex-1 overflow-y-auto overflow-x-hidden ${isAssistantMode ? 'scrollbar-hide' : 'custom-scrollbar'}`}>
        
        <div className="flex flex-col min-h-full animate-fade-in-up space-y-4 pb-12">
            
            {/* Role Switcher */}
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
                
                {/* Station ID Display (Broadcaster) */}
                {feedState === 'live' && role === 'broadcaster' && (
                    <div className="w-full text-center animate-fade-in-up z-20">
                        <p className="text-[10px] text-blue-300 uppercase tracking-widest mb-1">{t('stationId')}</p>
                        <div className="text-4xl font-mono font-black text-white tracking-widest drop-shadow-md">
                            {stationId.split('-')[1]}
                        </div>
                    </div>
                )}
                
                {/* User Info (Receiver) */}
                {feedState === 'live' && role === 'receiver' && (
                    <div className="w-full text-center animate-fade-in-up z-20">
                         <p className="text-[10px] text-emerald-300 uppercase tracking-widest mb-1">{t('connectedTeam')}</p>
                         <div className="text-2xl font-bold text-white drop-shadow-md">
                            {userName}
                        </div>
                    </div>
                )}

                {/* Main Control Button */}
                <button
                    onClick={toggleLiveFeed}
                    disabled={feedState === 'starting' || feedState === 'stopping'}
                    className={`relative rounded-full border-[6px] flex flex-col items-center justify-center transition-all duration-300 z-10 shrink-0
                        ${isAssistantMode ? 'w-64 h-64' : 'w-40 h-40'}
                        ${feedState === 'live'
                            ? isMuted
                                ? 'bg-yellow-600 border-yellow-400 shadow-[0_0_60px_rgba(234,179,8,0.6)] scale-110 animate-pulse-slow'
                                : 'bg-red-600 border-red-400 shadow-[0_0_60px_rgba(220,38,38,0.6)] scale-110 animate-pulse-slow' 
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
                            {isMuted ? (
                                <MicOff className={`${isAssistantMode ? 'w-20 h-20' : 'w-12 h-12'} text-white/70 mb-2 drop-shadow-md`} />
                            ) : (
                                <Mic className={`${isAssistantMode ? 'w-20 h-20' : 'w-12 h-12'} text-white mb-2 drop-shadow-md`} />
                            )}
                            <span className="text-white font-black tracking-widest text-lg drop-shadow-md">
                                {isMuted ? t('muted') : t('onAir')}
                            </span>
                        </div>
                    )}

                    {feedState === 'stopping' && (
                        <div className="flex flex-col items-center">
                            <Power className={`${isAssistantMode ? 'w-20 h-20' : 'w-12 h-12'} text-red-300 animate-pulse mb-2`} />
                            <span className="text-red-300 font-bold tracking-widest text-xs">{t('cutting')}</span>
                        </div>
                    )}
                </button>

                {/* Mute Control Button */}
                {feedState === 'live' && role === 'broadcaster' && (
                    <button
                        onClick={toggleMic}
                        className={`flex items-center gap-2 px-4 py-2 rounded-full font-bold text-xs uppercase tracking-widest transition-all border ${
                            isMuted 
                            ? 'bg-red-900/50 text-red-300 border-red-500/50 hover:bg-red-900/70' 
                            : 'bg-white/5 text-white/50 border-white/10 hover:bg-white/10 hover:text-white'
                        }`}
                    >
                        {isMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                        {isMuted ? t('unmuteMic') : t('muteMic')}
                    </button>
                )}
                
                {/* Status Message */}
                {statusMessage && (
                    <div className="text-sm font-mono text-white/70 bg-black/50 px-3 py-1 rounded-full text-center max-w-full truncate">
                        {statusMessage}
                    </div>
                )}
            </div>

            {/* Receiver Volume Control */}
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
            
            {/* Broadcaster: Listener List */}
            {role === 'broadcaster' && feedState === 'live' && (
                <div className="mt-4 bg-black/40 rounded-xl p-3 border border-white/10 overflow-hidden flex flex-col">
                    <div className="flex items-center justify-between mb-3 border-b border-white/5 pb-2">
                        <p className="text-xs text-blue-200/50 uppercase font-bold">
                            {t('connectedTeam')} ({listeners.length})
                        </p>
                        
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
        .scrollbar-hide::-webkit-scrollbar { display: none; }
        .scrollbar-hide { -ms-overflow-style: none; scrollbar-width: none; }
      `}</style>
    </div>
  );
};

// Helper component
const Sliders: React.FC<{className?: string}> = ({className}) => (
    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
        <line x1="4" x2="4" y1="21" y2="14"/><line x1="4" x2="4" y1="10" y2="3"/>
        <line x1="12" x2="12" y1="21" y2="12"/><line x1="12" x2="12" y1="8" y2="3"/>
        <line x1="20" x2="20" y1="21" y2="16"/><line x1="20" x2="20" y1="12" y2="3"/>
        <line x1="2" x2="6" y1="14" y2="14"/><line x1="10" x2="14" y1="8" y2="8"/><line x1="18" x2="22" y1="16" y2="16"/>
    </svg>
);

export default BilingualAnnouncer;
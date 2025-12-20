import React, { useState, useEffect, useRef } from 'react';
import { Bell, Radio, Check, X, Eye, Activity, Music, ArrowRight, XCircle, AlertTriangle, Loader2 } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { db } from '../services/firebase';
import { doc, onSnapshot, updateDoc, setDoc, collection, query, orderBy, getDocs, serverTimestamp, Timestamp } from 'firebase/firestore';
import { EventItem } from '../types';

type SignalStatus = 'IDLE' | 'PENDING' | 'ACCEPTED' | 'REJECTED';

interface SignalState {
  status: SignalStatus;
  timestamp?: any;
}

const AudienceSignals: React.FC = () => {
  const { t, language } = useLanguage();
  const [mode, setMode] = useState<'SELECT' | 'SPOTTER' | 'CONTROL'>(() => {
    const saved = localStorage.getItem('audience_mode');
    return (saved as 'SELECT' | 'SPOTTER' | 'CONTROL') || 'SELECT';
  });
  
  // Data State
  const [nextEvent, setNextEvent] = useState<EventItem | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [signalState, setSignalState] = useState<SignalState>({ status: 'IDLE' });
  const [events, setEvents] = useState<EventItem[]>([]);

  // Audio Ref
  const audioCtxRef = useRef<AudioContext | null>(null);
  const hasPlayedAlertRef = useRef(false);

  // --- Subscriptions ---

  useEffect(() => {
    localStorage.setItem('audience_mode', mode);
  }, [mode]);

  // 1. Listen to Events & Global State (To determine Next Event)
  useEffect(() => {
    // Events
    const q = query(collection(db, "events"), orderBy("order"));
    const unsubEvents = onSnapshot(q, (snapshot) => {
      const evts = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as EventItem));
      setEvents(evts);
    });

    // Global State (Current Index)
    const unsubGlobal = onSnapshot(doc(db, "state", "global"), (docSnap) => {
      if (docSnap.exists()) {
        setCurrentIndex(docSnap.data().currentEventIndex || 0);
      }
    });

    return () => {
      unsubEvents();
      unsubGlobal();
    };
  }, []);

  // Calculate Next Event
  useEffect(() => {
    if (events.length > 0) {
      const next = events[currentIndex + 1];
      setNextEvent(next || null);
    }
  }, [events, currentIndex]);

  // 2. Listen to Signal State
  useEffect(() => {
    const unsubSignal = onSnapshot(doc(db, "state", "audience_signal"), (docSnap) => {
      if (docSnap.exists()) {
        const data = docSnap.data() as SignalState;
        setSignalState(data);

        // Control Mode Sound Trigger
        if (mode === 'CONTROL' && data.status === 'PENDING' && !hasPlayedAlertRef.current) {
            // Check if timestamp is recent (within 5 seconds) to avoid playing old alerts on load
            const now = Date.now();
            const signalTime = data.timestamp instanceof Timestamp ? data.timestamp.toMillis() : now;
            
            if (now - signalTime < 10000) {
                playTripleDing();
                hasPlayedAlertRef.current = true;
            }
        }
        
        // Reset played flag if idle
        if (data.status === 'IDLE') {
            hasPlayedAlertRef.current = false;
        }
      } else {
        setDoc(doc(db, "state", "audience_signal"), { status: 'IDLE' });
      }
    });

    return () => unsubSignal();
  }, [mode]);


  // --- Logic ---

  const sendSignal = async () => {
    try {
      await setDoc(doc(db, "state", "audience_signal"), {
        status: 'PENDING',
        timestamp: serverTimestamp()
      });
    } catch (e) {
      console.error("Failed to send signal", e);
    }
  };

  const approveSignal = async () => {
    try {
      // 1. Advance Event
      const nextIdx = currentIndex + 1;
      await updateDoc(doc(db, "state", "global"), {
        currentEventIndex: nextIdx
      });

      // 2. Update Signal Status
      await updateDoc(doc(db, "state", "audience_signal"), {
        status: 'ACCEPTED'
      });

      // 3. Reset to IDLE after a delay
      setTimeout(() => {
          updateDoc(doc(db, "state", "audience_signal"), { status: 'IDLE' });
      }, 5000);

    } catch (e) {
      console.error("Failed to approve", e);
    }
  };

  const rejectSignal = async () => {
    try {
      await updateDoc(doc(db, "state", "audience_signal"), {
        status: 'REJECTED'
      });

       // Reset to IDLE after a delay
       setTimeout(() => {
        updateDoc(doc(db, "state", "audience_signal"), { status: 'IDLE' });
      }, 5000);
    } catch (e) {
      console.error("Failed to reject", e);
    }
  };

  // --- Audio Engine ---
  const playTripleDing = () => {
    if (!audioCtxRef.current) {
        const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
        audioCtxRef.current = new AudioContextClass();
    }
    const ctx = audioCtxRef.current;
    if (ctx.state === 'suspended') ctx.resume();

    const playDing = (time: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        
        osc.type = 'sine';
        osc.frequency.setValueAtTime(1200, time); 
        osc.frequency.exponentialRampToValueAtTime(600, time + 0.5);

        gain.gain.setValueAtTime(0.5, time);
        gain.gain.exponentialRampToValueAtTime(0.01, time + 0.5);

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.start(time);
        osc.stop(time + 0.5);
    };

    const now = ctx.currentTime;
    playDing(now);
    playDing(now + 0.3);
    playDing(now + 0.6);
  };

  // --- Render Helpers ---
  const getEventTitle = (evt: EventItem | null) => {
      if (!evt) return t('endOfShow');
      return language === 'pt' && evt.titlePt ? evt.titlePt : evt.title;
  };

  // --- Views ---

  if (mode === 'SPOTTER') {
      return (
          <div className="fixed inset-0 z-[100] bg-black flex flex-col items-center justify-between p-6 animate-fade-in">
              <div className="w-full flex justify-between items-center mb-8">
                  <div className="flex items-center gap-2 text-white/50">
                      <Eye className="w-5 h-5" />
                      <span className="text-xs font-bold uppercase tracking-widest">{t('spotterMode')}</span>
                  </div>
                  <button onClick={() => setMode('SELECT')} className="p-2 bg-white/10 rounded-full text-white/50 hover:text-white">
                      <X className="w-5 h-5" />
                  </button>
              </div>

              {signalState.status === 'ACCEPTED' ? (
                  <div className="flex flex-col items-center justify-center flex-1 animate-bounce">
                      <div className="w-32 h-32 bg-green-500 rounded-full flex items-center justify-center mb-6 shadow-[0_0_50px_rgba(34,197,94,0.6)]">
                          <Check className="w-16 h-16 text-black" />
                      </div>
                      <h2 className="text-3xl font-bold text-green-500 text-center uppercase tracking-widest">{t('signalAccepted')}</h2>
                      <p className="text-white/60 mt-2 text-center max-w-xs">{t('movingToNext')}</p>
                  </div>
              ) : signalState.status === 'REJECTED' ? (
                 <div className="flex flex-col items-center justify-center flex-1">
                      <div className="w-32 h-32 bg-red-900 rounded-full flex items-center justify-center mb-6 border-4 border-red-500 shadow-[0_0_50px_rgba(220,38,38,0.4)]">
                          <X className="w-16 h-16 text-red-500" />
                      </div>
                      <h2 className="text-3xl font-bold text-red-500 text-center uppercase tracking-widest">{t('signalRejected')}</h2>
                      <p className="text-white/60 mt-2 text-center max-w-xs">{t('holdPosition')}</p>
                 </div>
              ) : (
                <>
                    <div className="flex-1 flex flex-col items-center justify-center w-full max-w-md">
                        <div className="w-full bg-gradient-to-b from-gray-900 to-black border border-white/10 rounded-3xl p-8 mb-8 text-center">
                            <p className="text-blue-400 text-xs font-bold uppercase tracking-widest mb-2">{t('upNext')}</p>
                            <h3 className="text-2xl md:text-4xl font-christmas text-white leading-tight">
                                {getEventTitle(nextEvent)}
                            </h3>
                            {nextEvent?.time && <p className="text-white/30 font-mono mt-2">{nextEvent.time}</p>}
                        </div>

                        <button 
                            onClick={sendSignal}
                            disabled={signalState.status === 'PENDING' || !nextEvent}
                            className={`w-64 h-64 rounded-full border-8 flex flex-col items-center justify-center transition-all duration-300 shadow-2xl relative
                                ${signalState.status === 'PENDING'
                                    ? 'bg-yellow-900/20 border-yellow-600/30 cursor-wait'
                                    : 'bg-gradient-to-br from-red-700 to-red-900 border-red-500 hover:scale-105 active:scale-95 hover:shadow-[0_0_80px_rgba(220,38,38,0.5)]'
                                }
                            `}
                        >
                            {signalState.status === 'PENDING' ? (
                                <>
                                    <div className="absolute inset-0 rounded-full border-t-4 border-yellow-500 animate-spin"></div>
                                    <span className="text-yellow-500 font-bold uppercase tracking-widest animate-pulse">{t('signalSent')}</span>
                                </>
                            ) : (
                                <>
                                    <Bell className="w-24 h-24 text-white mb-4 drop-shadow-md" />
                                    <span className="text-white font-black text-xl uppercase tracking-widest">{t('notifyControl')}</span>
                                </>
                            )}
                        </button>
                    </div>
                    <p className="text-white/30 text-xs mt-8 text-center max-w-xs">
                        {t('notifyDesc')}
                    </p>
                </>
              )}
          </div>
      );
  }

  // DEFAULT VIEW (SELECT or CONTROL)
  return (
    <div className="bg-black/40 backdrop-blur-xl border border-white/10 rounded-3xl p-6 shadow-2xl col-span-1 md:col-span-2 lg:col-span-3 min-h-[240px] relative overflow-hidden flex flex-col transition-all">
      
      {/* Component Header */}
      <div className="flex items-center gap-3 mb-6 border-b border-white/10 pb-4 relative z-10 shrink-0">
        <div className="bg-white/5 p-2 rounded-full border border-white/20">
          <Activity className="text-red-300 w-6 h-6" />
        </div>
        <div>
          <h2 className="text-2xl font-bold text-white tracking-wide font-cinzel">{t('audienceSignals')}</h2>
          <p className="text-red-200/60 text-xs uppercase tracking-wider">{t('crowdCoordSystem')}</p>
        </div>
      </div>

      {mode === 'SELECT' && (
        <div className="flex-1 flex flex-col md:flex-row gap-6 items-center justify-center py-6 animate-fade-in-up">
           <button 
             onClick={() => setMode('SPOTTER')}
             className="group flex-1 w-full h-full min-h-[160px] bg-gradient-to-br from-slate-900 to-black border border-white/10 hover:border-blue-500/50 rounded-2xl p-6 flex flex-col items-center justify-center gap-4 transition-all hover:shadow-[0_0_30px_rgba(59,130,246,0.15)]"
           >
              <div className="p-4 bg-blue-500/10 rounded-full group-hover:bg-blue-500/20 transition-colors">
                  <Eye className="w-8 h-8 text-blue-400" />
              </div>
              <div className="text-center">
                  <h3 className="text-lg font-bold text-white uppercase tracking-widest mb-1">{t('spotterMode')}</h3>
                  <p className="text-xs text-white/40">{t('spotterDesc')}</p>
              </div>
           </button>

           <div className="w-px h-16 bg-white/10 hidden md:block"></div>

           <button 
             onClick={() => setMode('CONTROL')}
             className="group flex-1 w-full h-full min-h-[160px] bg-gradient-to-br from-slate-900 to-black border border-white/10 hover:border-red-500/50 rounded-2xl p-6 flex flex-col items-center justify-center gap-4 transition-all hover:shadow-[0_0_30px_rgba(239,68,68,0.15)]"
           >
              <div className="p-4 bg-red-500/10 rounded-full group-hover:bg-red-500/20 transition-colors">
                  <Radio className="w-8 h-8 text-red-400" />
              </div>
              <div className="text-center">
                  <h3 className="text-lg font-bold text-white uppercase tracking-widest mb-1">{t('controlMode')}</h3>
                  <p className="text-xs text-white/40">{t('controlDesc')}</p>
              </div>
           </button>
        </div>
      )}

      {mode === 'CONTROL' && (
          <div className="flex-1 relative flex flex-col">
              {/* Header */}
              <div className="flex items-center justify-between mb-4 border-b border-white/10 pb-2">
                  <div className="flex items-center gap-2">
                      <Radio className="w-5 h-5 text-red-400" />
                      <span className="text-sm font-bold text-white uppercase tracking-widest">{t('signalControl')}</span>
                  </div>
                  <button onClick={() => setMode('SELECT')} className="text-xs text-white/40 hover:text-white uppercase">{t('exit')}</button>
              </div>

              {/* Status Display */}
              <div className="flex-1 flex flex-col justify-center relative min-h-[160px]">
                  
                  {signalState.status === 'PENDING' ? (
                      <div className="w-full h-full flex flex-col items-center justify-center bg-red-950/40 rounded-xl border border-red-500/30 p-4 animate-in fade-in duration-300">
                          <div className="flex flex-col items-center text-center mb-6">
                            <div className="flex items-center gap-2 mb-2">
                                <AlertTriangle className="w-6 h-6 text-red-500 animate-pulse" />
                                <span className="text-red-400 font-mono text-xs uppercase tracking-[0.2em] animate-pulse">ACTION REQUIRED</span>
                            </div>
                            <h2 className="text-2xl md:text-3xl font-black text-white text-center uppercase tracking-widest drop-shadow-lg leading-tight">
                                {t('incomingSignal')}
                            </h2>
                            <p className="text-red-200/60 font-mono text-xs mt-2 max-w-md mb-4">{t('authorizeProgress')}</p>
                            
                            {/* NEW: Display Next Event if available */}
                            {nextEvent && (
                                <div className="px-6 py-3 bg-black/50 border border-white/10 rounded-xl mb-2 backdrop-blur-sm min-w-[200px]">
                                    <span className="text-[10px] text-blue-300 uppercase font-bold tracking-widest block mb-1 opacity-70">{t('upNext')}</span>
                                    <span className="text-lg md:text-xl font-christmas text-white">{getEventTitle(nextEvent)}</span>
                                    {nextEvent.time && <span className="text-white/40 text-xs font-mono ml-2">({nextEvent.time})</span>}
                                </div>
                            )}

                          </div>
                          
                          <div className="flex flex-col sm:flex-row gap-3 w-full max-w-md">
                              <button 
                                onClick={approveSignal}
                                className="flex-1 bg-gradient-to-r from-green-700 to-green-600 hover:from-green-600 hover:to-green-500 text-white font-bold py-3 px-4 rounded-lg shadow-lg shadow-green-900/20 hover:scale-[1.02] transition-all flex items-center justify-center gap-2 uppercase tracking-wider text-sm border border-green-400/20"
                              >
                                  <Check className="w-4 h-4" /> {t('approve')}
                              </button>
                              <button 
                                onClick={rejectSignal}
                                className="flex-1 bg-black/40 hover:bg-red-900/20 text-red-200 font-bold py-3 px-4 rounded-lg border border-red-500/20 hover:border-red-500/50 hover:text-white transition-all flex items-center justify-center gap-2 uppercase tracking-wider text-sm"
                              >
                                  <X className="w-4 h-4" /> {t('reject')}
                              </button>
                          </div>
                      </div>
                  ) : (
                      /* Idle State */
                      <div className="w-full flex flex-col items-center justify-center opacity-40 py-4">
                           <div className="relative w-16 h-16 mb-4">
                               <div className="absolute inset-0 border border-white/20 rounded-full"></div>
                               <div className="absolute inset-[40%] bg-red-500 rounded-full animate-ping"></div>
                               <div className="absolute inset-0 border-t border-red-500 rounded-full animate-spin"></div>
                           </div>
                           <p className="text-white/60 font-mono uppercase tracking-widest text-xs">{t('waitingForSignal')}</p>
                      </div>
                  )}

              </div>
          </div>
      )}

    </div>
  );
};

export default AudienceSignals;
import React, { useState, useEffect, useRef } from 'react';
import { Clock, Gift, Settings, Bell, X, Loader2, Lock, KeyRound, Check, ChevronDown, Plus } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { db } from '../services/firebase';
import { doc, onSnapshot, setDoc, Timestamp, collection, addDoc, query, where, orderBy, deleteDoc, serverTimestamp } from 'firebase/firestore';

interface Provision {
  id: string;
  type: 'santa_countdown';
  targetTime: any; // Firestore Timestamp
  timestamp: any;
}

const SantaCountdown: React.FC = () => {
  const { t } = useLanguage();
  const [targetTime, setTargetTime] = useState<Date | null>(null);
  const [timeLeft, setTimeLeft] = useState<{ hours: number; minutes: number; seconds: number } | null>(null);
  const [isArriving, setIsArriving] = useState(false);
  const [loading, setLoading] = useState(true);

  // Local View State
  const [localEditMode, setLocalEditMode] = useState(false);
  const [isDirectWrite, setIsDirectWrite] = useState(false); // New: Direct Override Mode

  // Provisions / Auth State
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [showProvisionsModal, setShowProvisionsModal] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [authError, setAuthError] = useState(false);
  
  // Provisions Data
  const [pendingProvisions, setPendingProvisions] = useState<Provision[]>([]);

  // Time Selection State (Main Setup)
  const [selectedHour, setSelectedHour] = useState(10);
  const [selectedMinute, setSelectedMinute] = useState(0);
  const [selectedPeriod, setSelectedPeriod] = useState('PM');

  // Edit Pending State
  const [editProvisionId, setEditProvisionId] = useState<string | null>(null);
  const [editProvHour, setEditProvHour] = useState(10);
  const [editProvMinute, setEditProvMinute] = useState(0);
  const [editProvPeriod, setEditProvPeriod] = useState('PM');

  // Audio Refs
  const alarmContextRef = useRef<AudioContext | null>(null);
  const nextNoteTimeRef = useRef<number>(0);
  const schedulerTimerRef = useRef<number | null>(null);
  const isPlayingRef = useRef<boolean>(false);

  // Firestore Subscription
  useEffect(() => {
    const unsubscribe = onSnapshot(doc(db, 'state', 'countdown'), (docSnap) => {
      if (docSnap.exists()) {
        const data = docSnap.data();
        if (data.targetTime) {
          const newTargetTime = data.targetTime.toDate();
          setTargetTime(newTargetTime);
          
          // If the new target time is in the future (> 5 seconds buffer), reset arrival state
          if (newTargetTime.getTime() > Date.now() + 5000) {
              setIsArriving(false);
              stopAlarm();
          }
        } else {
          // Timer cleared
          setTargetTime(null);
          setIsArriving(false);
          stopAlarm();
        }
      } else {
        // No doc found
        setTargetTime(null);
      }
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!targetTime) {
        setTimeLeft(null);
        return;
    }

    const interval = setInterval(() => {
      const now = new Date();
      const diffMs = targetTime.getTime() - now.getTime();
      
      if (diffMs <= 0) {
        setTimeLeft({ hours: 0, minutes: 0, seconds: 0 });
        if (!isArriving) {
            triggerArrival();
        }
        return;
      }

      const hoursLeft = Math.floor(diffMs / (1000 * 60 * 60));
      const minutesLeft = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
      const secondsLeft = Math.floor((diffMs % (1000 * 60)) / 1000);

      setTimeLeft({ hours: hoursLeft, minutes: minutesLeft, seconds: secondsLeft });
    }, 1000);

    return () => clearInterval(interval);
  }, [targetTime, isArriving]);

  // Clean up audio on unmount
  useEffect(() => {
      return () => stopAlarm();
  }, []);

  const initAudioEngine = () => {
    // We initialize the context ON USER CLICK to bypass autoplay policies.
    if (!alarmContextRef.current) {
        const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
        const ctx = new AudioContextClass();
        alarmContextRef.current = ctx;

        // Play silent sound to keep engine hot
        const oscillator = ctx.createOscillator();
        const gain = ctx.createGain();
        gain.gain.value = 0.001; // Nearly silent
        oscillator.connect(gain);
        gain.connect(ctx.destination);
        oscillator.start();
    } else if (alarmContextRef.current.state === 'suspended') {
        alarmContextRef.current.resume();
    }
  };

  const triggerArrival = () => {
      setIsArriving(true);
      playChristmasAlarm();
  };

  const stopAlarm = () => {
      isPlayingRef.current = false;
      if (schedulerTimerRef.current) {
          window.cancelAnimationFrame(schedulerTimerRef.current);
          schedulerTimerRef.current = null;
      }
      
      if (alarmContextRef.current) {
          alarmContextRef.current.close();
          alarmContextRef.current = null;
      }
  };

  const resetCountdown = async () => {
      stopAlarm();
      setIsArriving(false);
      
      try {
        await setDoc(doc(db, 'state', 'countdown'), {
            targetTime: null
        });
      } catch (e) {
          console.error("Error resetting timer:", e);
      }
  };

  // --- MUSIC ENGINE ---
  // (Music engine logic unchanged)
  const playNote = (ctx: AudioContext, dest: AudioNode, freq: number, time: number, dur: number) => {
      const osc1 = ctx.createOscillator();
      osc1.type = 'sine';
      osc1.frequency.value = freq;
      
      const osc2 = ctx.createOscillator();
      osc2.type = 'triangle';
      osc2.frequency.value = freq;
      
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, time);
      gain.gain.linearRampToValueAtTime(0.4, time + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.01, time + dur);

      osc1.connect(gain);
      osc2.connect(gain);
      gain.connect(dest);

      osc1.start(time);
      osc1.stop(time + dur + 0.1);
      osc2.start(time);
      osc2.stop(time + dur + 0.1);
  };

  const playSleighBell = (ctx: AudioContext, dest: AudioNode, time: number) => {
      const bufferSize = ctx.sampleRate * 0.1;
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
          data[i] = Math.random() * 2 - 1;
      }

      const noise = ctx.createBufferSource();
      noise.buffer = buffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.value = 4000;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.1, time);
      gain.gain.exponentialRampToValueAtTime(0.01, time + 0.05);

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(dest);

      noise.start(time);
  };

  const playBlaringSiren = (ctx: AudioContext, dest: AudioNode, start: number, dur: number) => {
      const osc1 = ctx.createOscillator();
      osc1.type = 'sawtooth';
      
      const osc2 = ctx.createOscillator();
      osc2.type = 'square'; 

      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = 4; 

      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 500; 

      lfo.connect(lfoGain);
      lfoGain.connect(osc1.frequency);
      lfoGain.connect(osc2.frequency);

      osc1.frequency.value = 800;
      osc2.frequency.value = 815; 

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.6, start); 
      gain.gain.setValueAtTime(0.6, start + dur - 0.2);
      gain.gain.linearRampToValueAtTime(0, start + dur);

      osc1.connect(gain);
      osc2.connect(gain);
      gain.connect(dest);

      osc1.start(start);
      osc2.start(start);
      lfo.start(start);

      osc1.stop(start + dur);
      osc2.stop(start + dur);
      lfo.stop(start + dur);
  };

  const scheduleJingleBells = (startTime: number, dest: AudioNode, ctx: AudioContext) => {
      const E5 = 659.25;
      const G5 = 783.99;
      const C5 = 523.25;
      const D5 = 587.33;
      const F5 = 698.46;
      
      const tempo = 0.3; 

      const sequence = [
          { f: E5, d: 1 }, { f: E5, d: 1 }, { f: E5, d: 2 },
          { f: E5, d: 1 }, { f: E5, d: 1 }, { f: E5, d: 2 },
          { f: E5, d: 1 }, { f: G5, d: 1 }, { f: C5, d: 1.5 }, { f: D5, d: 0.5 }, { f: E5, d: 4 },
          { f: F5, d: 1 }, { f: F5, d: 1 }, { f: F5, d: 1 }, { f: F5, d: 1 },
          { f: F5, d: 1 }, { f: E5, d: 1 }, { f: E5, d: 1 }, { f: E5, d: 0.5 }, { f: E5, d: 0.5 },
          { f: E5, d: 1 }, { f: D5, d: 1 }, { f: D5, d: 1 }, { f: E5, d: 1 }, { f: D5, d: 2 }, { f: G5, d: 2 }
      ];

      let cursor = startTime;
      
      sequence.forEach(note => {
          playNote(ctx, dest, note.f, cursor, note.d * tempo * 0.8); 
          
          if (note.d >= 1) {
              playSleighBell(ctx, dest, cursor);
              if (note.d >= 2) playSleighBell(ctx, dest, cursor + tempo);
              if (note.d >= 4) {
                 playSleighBell(ctx, dest, cursor + tempo * 2);
                 playSleighBell(ctx, dest, cursor + tempo * 3);
              }
          }
          
          cursor += note.d * tempo;
      });

      return cursor - startTime;
  };

  const playChristmasAlarm = () => {
    if (isPlayingRef.current) return;
    
    if (!alarmContextRef.current) {
        initAudioEngine();
    }
    const ctx = alarmContextRef.current!;
    isPlayingRef.current = true;
    
    const masterGain = ctx.createGain();
    masterGain.gain.value = 1.0; 
    
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -20;
    compressor.knee.value = 30;
    compressor.ratio.value = 12;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.25;

    masterGain.connect(compressor);
    compressor.connect(ctx.destination);
    
    const now = ctx.currentTime;
    
    playBlaringSiren(ctx, masterGain, now, 5.0);

    nextNoteTimeRef.current = now + 5.0;

    const scheduler = () => {
        if (!isPlayingRef.current) return;

        while (nextNoteTimeRef.current < ctx.currentTime + 1.5) {
            const duration = scheduleJingleBells(nextNoteTimeRef.current, masterGain, ctx);
            nextNoteTimeRef.current += duration;
        }

        schedulerTimerRef.current = requestAnimationFrame(scheduler);
    };

    scheduler();
  };

  // --- SETUP & PROVISIONS ---

  const handleStartClick = async () => {
    // Calculate target date
    const now = new Date();
    let targetDate = new Date();
    
    let hours = selectedHour;
    if (selectedPeriod === 'PM' && hours !== 12) hours += 12;
    if (selectedPeriod === 'AM' && hours === 12) hours = 0;

    targetDate.setHours(hours, selectedMinute, 0, 0);

    // If time is in the past (more than 1 min), assume it's for tomorrow
    if (targetDate.getTime() <= now.getTime() - 60000) { 
        targetDate.setDate(targetDate.getDate() + 1);
    }

    try {
        // Start audio engine on user interaction
        initAudioEngine();
        
        if (isDirectWrite) {
             // DIRECT OVERRIDE: Write to State
             await setDoc(doc(db, 'state', 'countdown'), {
                targetTime: Timestamp.fromDate(targetDate)
            });
            // alert(t('saveAndApprove'));
        } else {
            // PROVISION MODE: Submit Request
            await addDoc(collection(db, 'provisions'), {
                type: 'santa_countdown',
                targetTime: Timestamp.fromDate(targetDate),
                timestamp: serverTimestamp()
            });
            alert(t('scheduleUpdateRequest'));
        }

        setLocalEditMode(false);
        setIsDirectWrite(false);
    } catch (e) {
        console.error("Error submitting provision:", e);
        alert("Error submitting request.");
    }
  };

  const handleSettingsClick = () => {
    setLocalEditMode(true);
    setIsDirectWrite(false); // Default to request
  };

  const handleCancelEdit = () => {
    setLocalEditMode(false);
  };

  // --- Provisions Management ---

  const handleProvisionsClick = () => {
      if (isAuthenticated) {
          setShowProvisionsModal(true);
      } else {
          setShowAuthModal(true);
          setPasswordInput('');
          setAuthError(false);
      }
  };

  const verifyPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (passwordInput === 'christmas') {
      setIsAuthenticated(true);
      setShowAuthModal(false);
      setShowProvisionsModal(true);
    } else {
      setAuthError(true);
    }
  };

  // Fetch provisions when modal is open
  useEffect(() => {
    if (!showProvisionsModal) return;

    const q = query(collection(db, 'provisions'), where('type', '==', 'santa_countdown'));
    
    const unsubscribe = onSnapshot(q, (snapshot) => {
        const provs = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as Provision));
        
        // Client-side Sort
        provs.sort((a, b) => {
             const tA = a.timestamp?.seconds || Date.now() / 1000;
             const tB = b.timestamp?.seconds || Date.now() / 1000;
             return tB - tA;
        });
        
        setPendingProvisions(provs);
    }, (error) => {
        console.error("Error fetching countdown provisions:", error);
    });

    return () => unsubscribe();
  }, [showProvisionsModal]);

  const toggleEditProvision = (prov: Provision) => {
      if (editProvisionId === prov.id) {
          setEditProvisionId(null);
      } else {
          setEditProvisionId(prov.id);
          const date = new Date(prov.targetTime.seconds * 1000);
          let h = date.getHours();
          const p = h >= 12 ? 'PM' : 'AM';
          if (h > 12) h -= 12;
          if (h === 0) h = 12;
          
          setEditProvHour(h);
          setEditProvMinute(date.getMinutes());
          setEditProvPeriod(p);
      }
  };

  const approveProvision = async (provision: Provision) => {
      try {
        let finalDate;
        
        if (editProvisionId === provision.id) {
            // Use edited time
            const now = new Date();
            finalDate = new Date();
            let hours = editProvHour;
            if (editProvPeriod === 'PM' && hours !== 12) hours += 12;
            if (editProvPeriod === 'AM' && hours === 12) hours = 0;
            
            finalDate.setHours(hours, editProvMinute, 0, 0);
            
            // Logic to prevent setting time to yesterday if hours passed
            // If the time is more than 12 hours in the past relative to now, assume next day?
            // Simple logic: if constructed time < now - 1 min, add 1 day
             if (finalDate.getTime() <= now.getTime() - 60000) { 
                 finalDate.setDate(finalDate.getDate() + 1);
            }
        } else {
            // Use original provision time
            finalDate = new Date(provision.targetTime.seconds * 1000);
        }

        // 1. Update State
        await setDoc(doc(db, 'state', 'countdown'), {
            targetTime: Timestamp.fromDate(finalDate)
        });

        // 2. Delete Provision
        await deleteDoc(doc(db, 'provisions', provision.id));
        setEditProvisionId(null);
      } catch (e) {
          console.error("Approval failed", e);
      }
  };

  const rejectProvision = async (id: string) => {
      try {
          await deleteDoc(doc(db, 'provisions', id));
          if (editProvisionId === id) setEditProvisionId(null);
      } catch (e) {
          console.error("Rejection failed", e);
      }
  };

  const handleDirectOverride = () => {
      setShowProvisionsModal(false);
      setLocalEditMode(true);
      setIsDirectWrite(true);
  };

  // Logic: Show setup if no time set in DB OR if user explicitly entered edit mode
  const showSetup = !targetTime || localEditMode;
  const showHours = timeLeft && timeLeft.hours > 0;

  // Render helpers
  const hoursArray = Array.from({ length: 12 }, (_, i) => i + 1);
  const minutesArray = Array.from({ length: 60 }, (_, i) => i);

  // Dynamic Styles for arrival
  const containerClasses = isArriving 
    ? "bg-gradient-to-br from-red-600 to-green-600 animate-[pulse_0.5s_ease-in-out_infinite] border-yellow-400" 
    : "bg-gradient-to-br from-slate-900/90 to-slate-800/90 border-slate-600/30";

  if (loading) {
    return (
        <div className="bg-gradient-to-br from-slate-900/90 to-slate-800/90 backdrop-blur-xl border border-slate-600/30 rounded-3xl p-6 shadow-2xl flex flex-col items-center justify-center h-full">
            <Loader2 className="w-8 h-8 text-blue-400 animate-spin" />
            <p className="text-blue-200/50 text-xs mt-2 uppercase tracking-widest">{t('syncing')}</p>
        </div>
    );
  }

  return (
    <div className={`${containerClasses} backdrop-blur-xl border rounded-3xl p-6 shadow-2xl relative h-full flex flex-col justify-between overflow-hidden transition-all duration-500`}>
      
      {/* Visual Bubbles/Sparkles for Arrival - z-0 to stay behind content */}
      {isArriving && (
          <div className="absolute inset-0 pointer-events-none overflow-hidden z-0">
             {[...Array(20)].map((_, i) => (
                 <div 
                    key={i}
                    className="absolute rounded-full bg-white/30 animate-float-up"
                    style={{
                        left: `${Math.random() * 100}%`,
                        width: `${Math.random() * 40 + 10}px`,
                        height: `${Math.random() * 40 + 10}px`,
                        animationDuration: `${Math.random() * 2 + 1}s`,
                        animationDelay: `${Math.random() * 0.5}s`,
                        bottom: '-50px'
                    }}
                 />
             ))}
          </div>
      )}

      {/* Decorative Icon - z-0 to stay behind content */}
      <div className={`absolute top-0 right-0 p-4 pointer-events-none transition-all duration-300 z-0 ${isArriving ? 'opacity-30 scale-125 animate-bounce' : 'opacity-10'}`}>
        <Gift size={120} className="text-white" />
      </div>

      <div className="flex items-center gap-3 mb-6 border-b border-white/10 pb-4 relative z-10 shrink-0">
        <div className={`p-2 rounded-full border transition-colors ${isArriving ? 'bg-yellow-500 border-white animate-spin' : 'bg-blue-600/20 border-blue-500/50'}`}>
          {isArriving ? <Bell className="text-white w-6 h-6" /> : <Clock className="text-blue-300 w-6 h-6" />}
        </div>
        <div>
          <h2 className="text-xl md:text-2xl font-bold text-white tracking-wide font-cinzel">
            {isArriving ? t('santasEntrance') : t('santaArrival')}
          </h2>
          <p className={`${isArriving ? 'text-white' : 'text-blue-200/60'} text-[10px] md:text-xs uppercase tracking-wider`}>
            {isArriving ? t('goGoGo') : t('grandEntrance')}
          </p>
        </div>
        
        {/* Settings / Gear Icon - Only visible when countdown is running and not arriving */}
        {!isArriving && !showSetup && (
            <button 
                onClick={handleSettingsClick}
                className="ml-auto p-2 bg-white/5 hover:bg-white/10 rounded-full text-blue-200 transition-colors z-20"
            >
                <Settings className="w-4 h-4" />
            </button>
        )}

        {/* Cancel Edit Button - Only visible if editing an existing countdown */}
        {localEditMode && targetTime && (
            <button 
                onClick={handleCancelEdit}
                className="ml-auto p-2 bg-white/5 hover:bg-white/10 rounded-full text-red-200 transition-colors z-20"
                title="Cancel Edit"
            >
                <X className="w-4 h-4" />
            </button>
        )}

        {/* Stop Alarm Button - Only visible when arriving */}
        {isArriving && (
             <button 
                onClick={resetCountdown}
                className="ml-auto p-2 bg-black/40 hover:bg-black/60 rounded-full text-white transition-colors border border-white/20 z-20"
                title={t('stopAlarm')}
             >
                 <X className="w-6 h-6" />
             </button>
        )}
      </div>

      <div className="flex flex-col items-center justify-center relative z-10 flex-1 w-full">
        
        {showSetup ? (
            <div className="w-full flex flex-col items-center animate-fade-in-up">
                <div className={`mb-4 text-center px-4 py-1 rounded-full border ${isDirectWrite ? 'bg-red-900/30 border-red-500/50' : 'bg-blue-900/30 border-blue-500/50'}`}>
                    <label className={`block text-xs font-bold uppercase tracking-widest ${isDirectWrite ? 'text-red-300' : 'text-blue-200'}`}>
                        {isDirectWrite ? t('directOverride') : t('setExactTime')}
                    </label>
                </div>
                
                <div className="flex items-center justify-center gap-2 mb-6 bg-black/40 p-4 rounded-2xl border border-white/10 shadow-inner">
                    {/* Hours */}
                    <div className="flex flex-col items-center">
                        <span className="text-[10px] text-white/30 uppercase mb-1">{t('hour')}</span>
                        <select 
                            value={selectedHour}
                            onChange={(e) => setSelectedHour(Number(e.target.value))}
                            className="bg-transparent text-3xl font-mono text-white font-bold appearance-none outline-none text-center cursor-pointer hover:text-blue-400"
                        >
                            {hoursArray.map(h => <option key={h} value={h} className="bg-slate-900">{h}</option>)}
                        </select>
                    </div>
                    
                    <span className="text-2xl text-white/20 pb-4">:</span>

                    {/* Minutes */}
                    <div className="flex flex-col items-center">
                        <span className="text-[10px] text-white/30 uppercase mb-1">{t('min')}</span>
                        <select 
                            value={selectedMinute}
                            onChange={(e) => setSelectedMinute(Number(e.target.value))}
                            className="bg-transparent text-3xl font-mono text-white font-bold appearance-none outline-none text-center cursor-pointer hover:text-blue-400"
                        >
                            {minutesArray.map(m => (
                                <option key={m} value={m} className="bg-slate-900">{String(m).padStart(2, '0')}</option>
                            ))}
                        </select>
                    </div>

                    <div className="w-px h-10 bg-white/10 mx-2"></div>

                    {/* AM/PM */}
                    <div className="flex flex-col gap-1">
                         <button 
                            onClick={() => setSelectedPeriod('AM')}
                            className={`text-xs font-bold px-2 py-1 rounded ${selectedPeriod === 'AM' ? 'bg-blue-500 text-white' : 'text-white/30 hover:bg-white/5'}`}
                         >{t('am')}</button>
                         <button 
                            onClick={() => setSelectedPeriod('PM')}
                            className={`text-xs font-bold px-2 py-1 rounded ${selectedPeriod === 'PM' ? 'bg-blue-500 text-white' : 'text-white/30 hover:bg-white/5'}`}
                         >{t('pm')}</button>
                    </div>
                </div>

                <button 
                    onClick={handleStartClick}
                    className={`w-full py-3 bg-gradient-to-r text-white font-bold uppercase tracking-widest rounded-xl shadow-lg transition-all active:scale-95
                        ${isDirectWrite 
                            ? 'from-red-600 to-red-500 hover:from-red-500 hover:to-red-400 shadow-red-900/50'
                            : 'from-blue-600 to-blue-500 hover:from-blue-500 hover:to-blue-400 shadow-blue-900/50'
                        }
                    `}
                >
                    {isDirectWrite ? t('saveAndApprove') : t('startCountdown')}
                </button>
                <p className="text-[10px] text-blue-200/40 mt-3 text-center">
                    {isDirectWrite ? 'Updates database immediately.' : 'Submits a request to the Orchestrator.'}
                </p>
            </div>
        ) : (
             <div className="text-center w-full">
                 
                 {isArriving ? (
                     <div className="animate-bounce">
                         <h1 className="text-6xl font-black font-christmas text-white drop-shadow-md mb-2">{t('hoHoHo')}</h1>
                         <p className="text-xl font-bold uppercase tracking-[0.5em] text-yellow-300">{t('itsShowtime')}</p>
                     </div>
                 ) : timeLeft && (
                     <div className="flex items-end justify-center gap-2 font-mono text-white">
                         {showHours ? (
                            /* Layout: HH:MM */
                            <>
                                <div className="bg-black/40 rounded-xl p-4 min-w-[90px] border border-white/10 backdrop-blur-md">
                                    <span className="text-5xl md:text-6xl font-bold block">{timeLeft.hours}</span>
                                    <span className="text-[10px] text-blue-400 uppercase tracking-widest">{t('hours')}</span>
                                </div>
                                <span className="text-4xl mb-6 text-blue-500/50">:</span>
                                <div className="bg-black/40 rounded-xl p-4 min-w-[90px] border border-white/10 backdrop-blur-md">
                                    <span className="text-5xl md:text-6xl font-bold block">{String(timeLeft.minutes).padStart(2, '0')}</span>
                                    <span className="text-[10px] text-blue-400 uppercase tracking-widest">{t('minutes')}</span>
                                </div>
                            </>
                         ) : (
                             /* Layout: MM:SS (Hours is 0) */
                             <>
                                <div className="bg-black/40 rounded-xl p-4 min-w-[90px] border border-white/10 backdrop-blur-md">
                                    <span className="text-5xl md:text-6xl font-bold block">{String(timeLeft.minutes).padStart(2, '0')}</span>
                                    <span className="text-[10px] text-blue-400 uppercase tracking-widest">{t('minutes')}</span>
                                </div>
                                <span className="text-4xl mb-6 text-blue-500/50">:</span>
                                <div className="bg-black/40 rounded-xl p-4 min-w-[90px] border border-white/10 backdrop-blur-md shadow-[0_0_30px_rgba(239,68,68,0.2)]">
                                    <span className={`text-5xl md:text-6xl font-bold block text-red-400`}>
                                        {String(timeLeft.seconds).padStart(2, '0')}
                                    </span>
                                    <span className="text-[10px] text-red-400 uppercase tracking-widest">{t('seconds')}</span>
                                </div>
                             </>
                         )}
                     </div>
                 )}
                 {!isArriving && (
                    <div className="mt-8 text-center">
                         {targetTime && (
                            <span className="px-4 py-2 rounded-full bg-blue-500/10 text-blue-200 text-sm border border-blue-500/20 font-bold tracking-widest">
                                {t('tMinusTo')} {targetTime.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}
                            </span>
                         )}
                    </div>
                 )}
             </div>
        )}
      </div>

      {/* Footer Controls - High z-index to ensure clickability */}
      <div className="absolute bottom-6 right-6 z-50">
        <button 
            onClick={handleProvisionsClick}
            className="w-10 h-10 rounded-full bg-black/60 hover:bg-black/80 border border-white/20 flex items-center justify-center text-white/70 hover:text-white transition-all shadow-lg hover:scale-110"
            title="Orchestrator Provisions"
        >
            <Lock className="w-4 h-4" />
        </button>
      </div>

      {/* Password Modal */}
      {showAuthModal && (
        <div className="absolute inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-6 animate-fade-in">
          <div className="w-full max-w-xs bg-gradient-to-br from-slate-900 to-black border border-blue-500/20 rounded-2xl p-6 shadow-2xl relative">
            <button 
              onClick={() => setShowAuthModal(false)}
              className="absolute top-2 right-2 p-2 text-white/30 hover:text-white transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
            
            <div className="text-center mb-6">
              <div className="w-12 h-12 bg-blue-900/30 border border-blue-500/30 rounded-full flex items-center justify-center mx-auto mb-3">
                <Lock className="w-6 h-6 text-blue-400" />
              </div>
              <h3 className="text-lg font-bold text-white font-cinzel">{t('orchestratorAccess')}</h3>
              <p className="text-xs text-slate-400 uppercase tracking-wider mt-1">{t('reviewProvisions')}</p>
            </div>

            <form onSubmit={verifyPassword} className="space-y-4">
              <div className="relative">
                <KeyRound className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
                <input 
                  type="password"
                  autoFocus
                  value={passwordInput}
                  onChange={(e) => {
                    setPasswordInput(e.target.value);
                    setAuthError(false);
                  }}
                  className={`w-full bg-black/50 border rounded-lg pl-10 pr-4 py-3 text-white text-sm focus:outline-none transition-all
                    ${authError ? 'border-red-500/50 focus:border-red-500 animate-pulse' : 'border-blue-500/30 focus:border-blue-500'}
                  `}
                  placeholder={t('password')}
                />
              </div>
              
              <button 
                type="submit"
                className="w-full bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-bold py-2 rounded-lg text-sm uppercase tracking-widest shadow-lg shadow-blue-900/20 transition-all active:scale-95"
              >
                {t('access')}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Provisions List Modal */}
      {showProvisionsModal && (
          <div className="absolute inset-0 z-50 bg-black/90 backdrop-blur-xl flex flex-col p-6 animate-fade-in">
              <div className="flex items-center justify-between mb-6 border-b border-white/10 pb-4">
                  <h3 className="text-xl font-bold text-white font-cinzel">{t('countdownRequests')}</h3>
                  <div className="flex gap-2">
                    <button 
                        onClick={handleDirectOverride}
                        className="p-2 bg-red-600/20 border border-red-500/50 text-red-300 rounded-full hover:bg-red-600/40 hover:text-white transition-colors"
                        title={t('directOverride')}
                    >
                        <Plus className="w-5 h-5" />
                    </button>
                    <button onClick={() => setShowProvisionsModal(false)} className="p-2 bg-white/10 rounded-full text-white hover:bg-white/20">
                        <X className="w-5 h-5" />
                    </button>
                  </div>
              </div>

              <div className="flex-1 overflow-y-auto space-y-4 custom-scrollbar">
                  {pendingProvisions.length === 0 ? (
                      <div className="text-center py-12 text-white/30 italic">{t('noPendingRequests')}</div>
                  ) : (
                      pendingProvisions.map((prov) => {
                          const date = new Date(prov.targetTime.seconds * 1000);
                          const timeStr = date.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'});
                          const isEditingThis = editProvisionId === prov.id;
                          
                          return (
                            <div key={prov.id} className="bg-slate-900/80 border border-blue-500/20 rounded-xl overflow-hidden p-4 flex flex-col gap-4">
                                <div className="flex items-center justify-between">
                                    <div className="flex items-center gap-4">
                                        <Clock className="w-5 h-5 text-blue-400" />
                                        <div>
                                            {isEditingThis ? (
                                                <div className="flex items-center gap-2">
                                                    <select value={editProvHour} onChange={(e) => setEditProvHour(Number(e.target.value))} className="bg-black text-white p-1 rounded text-sm">
                                                        {hoursArray.map(h => <option key={h} value={h}>{h}</option>)}
                                                    </select>
                                                    <span>:</span>
                                                    <select value={editProvMinute} onChange={(e) => setEditProvMinute(Number(e.target.value))} className="bg-black text-white p-1 rounded text-sm">
                                                        {minutesArray.map(m => <option key={m} value={m}>{String(m).padStart(2, '0')}</option>)}
                                                    </select>
                                                    <button onClick={() => setEditProvPeriod(editProvPeriod === 'AM' ? 'PM' : 'AM')} className="bg-black text-white p-1 rounded text-sm">
                                                        {editProvPeriod}
                                                    </button>
                                                </div>
                                            ) : (
                                                <p className="text-lg font-bold text-white">{t('target')}: {timeStr}</p>
                                            )}
                                            
                                            <p className="text-xs text-gray-400">
                                              {t('requested')}: {prov.timestamp ? new Date(prov.timestamp.seconds * 1000).toLocaleTimeString() : t('justNow')}
                                            </p>
                                        </div>
                                    </div>
                                    <button onClick={() => toggleEditProvision(prov)} className="p-2 text-gray-400 hover:text-white">
                                        <Settings className="w-4 h-4" />
                                    </button>
                                </div>
                                
                                <div className="flex gap-2">
                                    <button 
                                      onClick={() => approveProvision(prov)}
                                      className="flex-1 bg-green-600 hover:bg-green-500 rounded-lg text-white py-2 flex items-center justify-center gap-2 text-sm font-bold"
                                    >
                                        <Check className="w-4 h-4" /> {isEditingThis ? t('saveAndApprove') : t('approve')}
                                    </button>
                                    <button 
                                      onClick={() => rejectProvision(prov.id)}
                                      className="flex-1 bg-red-900/50 hover:bg-red-900/80 text-red-200 rounded-lg py-2 flex items-center justify-center gap-2 text-sm font-bold"
                                    >
                                        <X className="w-4 h-4" /> {t('decline')}
                                    </button>
                                </div>
                            </div>
                          );
                      })
                  )}
              </div>
          </div>
      )}

      <style>{`
        @keyframes float-up {
          0% { transform: translateY(0) scale(0.5); opacity: 0; }
          20% { opacity: 0.8; }
          100% { transform: translateY(-500px) scale(1.2); opacity: 0; }
        }
        .animate-float-up {
          animation-name: float-up;
          animation-timing-function: ease-in;
          animation-iteration-count: infinite;
        }
      `}</style>
    </div>
  );
};

export default SantaCountdown;
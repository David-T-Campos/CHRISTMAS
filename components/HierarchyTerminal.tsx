import React, { useState, useRef } from 'react';
import { Shield, ShieldAlert, Scan, Search, User, Unlock, Fingerprint, Crown, Star, Utensils, Ticket } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';

type ScanStatus = 'IDLE' | 'SCANNING' | 'GRANTED' | 'DENIED';
type RoleType = 'LEVEL_5' | 'LEVEL_4' | 'LEVEL_3' | 'LEVEL_2' | 'LEVEL_1';

interface ScanResult {
    name: string;
    role: RoleType;
    notes: string;
}

const HierarchyTerminal: React.FC = () => {
  const { t } = useLanguage();
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<ScanStatus>('IDLE');
  const [result, setResult] = useState<ScanResult | null>(null);
  
  const audioCtxRef = useRef<AudioContext | null>(null);

  const playSound = (type: 'SCAN' | 'GRANT' | 'DENY') => {
    if (!audioCtxRef.current) {
        const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
        audioCtxRef.current = new AudioContextClass();
    }
    const ctx = audioCtxRef.current;
    if (ctx.state === 'suspended') ctx.resume();

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    const now = ctx.currentTime;

    if (type === 'SCAN') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(800, now);
        osc.frequency.exponentialRampToValueAtTime(1200, now + 0.1);
        gain.gain.setValueAtTime(0.1, now);
        gain.gain.linearRampToValueAtTime(0, now + 0.15);
        osc.start(now);
        osc.stop(now + 0.15);
    } else if (type === 'GRANT') {
        // Positive Chime
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(440, now); // A4
        osc.frequency.setValueAtTime(554.37, now + 0.1); // C#5
        gain.gain.setValueAtTime(0.2, now);
        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.6);
        osc.start(now);
        osc.stop(now + 0.6);
        
        // Harmony
        const osc2 = ctx.createOscillator();
        const gain2 = ctx.createGain();
        osc2.connect(gain2);
        gain2.connect(ctx.destination);
        osc2.type = 'sine';
        osc2.frequency.setValueAtTime(880, now);
        gain2.gain.setValueAtTime(0.1, now);
        gain2.gain.exponentialRampToValueAtTime(0.01, now + 0.6);
        osc2.start(now);
        osc2.stop(now + 0.6);

    } else if (type === 'DENY') {
        // Error Buzzer
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(150, now);
        osc.frequency.linearRampToValueAtTime(100, now + 0.3);
        gain.gain.setValueAtTime(0.3, now);
        gain.gain.linearRampToValueAtTime(0, now + 0.3);
        osc.start(now);
        osc.stop(now + 0.3);
    }
  };

  const handleScan = (e: React.FormEvent) => {
    e.preventDefault();
    if (!query) return;

    setStatus('SCANNING');
    setResult(null);

    // Fake scanning delay loop
    let ticks = 0;
    const interval = setInterval(() => {
        playSound('SCAN');
        ticks++;
        if (ticks > 5) {
            clearInterval(interval);
            finishScan();
        }
    }, 150);
  };

  const finishScan = () => {
      const input = query.trim().toUpperCase();
      let matchedResult: ScanResult;

      // SPECIFIC HIERARCHY LOGIC
      if (input.includes('DAVID')) {
          matchedResult = {
              name: 'David',
              role: 'LEVEL_5',
              notes: 'Supreme Authority. The Orchestrator.'
          };
      } else if (input.includes('DIANA')) {
          matchedResult = {
              name: 'Diana',
              role: 'LEVEL_4',
              notes: 'Executive Assistant to David & Actress.'
          };
      } else if (input.includes('CAROLINA')) {
          matchedResult = {
              name: 'Carolina',
              role: 'LEVEL_3',
              notes: 'Actor & Assistant (Shared).'
          };
      } else if (input.includes('VERA') || input.includes('DANIEL')) {
          matchedResult = {
              name: input.includes('VERA') ? 'Vera' : 'Daniel',
              role: 'LEVEL_2',
              notes: 'Logistics, Setup & Catering.'
          };
      } else {
          matchedResult = {
              name: query,
              role: 'LEVEL_1',
              notes: 'Standard Visitor Clearance.'
          };
      }

      setResult(matchedResult);
      setStatus('GRANTED'); 
      playSound('GRANT');
  };

  const getRoleColor = (role: RoleType) => {
      switch(role) {
          case 'LEVEL_5': return 'text-red-500 border-red-500 bg-gradient-to-b from-red-950 to-black shadow-[0_0_50px_rgba(220,38,38,0.5)]';
          case 'LEVEL_4': return 'text-emerald-400 border-emerald-400 bg-gradient-to-b from-emerald-950 to-black shadow-[0_0_40px_rgba(52,211,153,0.3)]';
          case 'LEVEL_3': return 'text-purple-400 border-purple-400 bg-gradient-to-b from-purple-950 to-black shadow-[0_0_30px_rgba(168,85,247,0.3)]';
          case 'LEVEL_2': return 'text-amber-400 border-amber-400 bg-gradient-to-b from-amber-950 to-black shadow-[0_0_30px_rgba(251,191,36,0.3)]';
          case 'LEVEL_1': return 'text-slate-300 border-slate-500 bg-gradient-to-b from-slate-900 to-black';
          default: return 'text-gray-400 border-gray-400 bg-gray-900';
      }
  };

  const getRoleIcon = (role: RoleType) => {
      switch(role) {
          case 'LEVEL_5': return <Crown className="w-16 h-16 animate-pulse" />;
          case 'LEVEL_4': return <Star className="w-16 h-16" />;
          case 'LEVEL_3': return <User className="w-16 h-16" />;
          case 'LEVEL_2': return <Utensils className="w-16 h-16" />; 
          case 'LEVEL_1': return <Ticket className="w-16 h-16" />;
          default: return <User className="w-16 h-16" />;
      }
  };

  return (
    <div className="bg-black/80 backdrop-blur-xl border border-white/10 rounded-3xl p-6 shadow-2xl flex flex-col h-full relative overflow-hidden">
      
      {/* Decorative Grid Background */}
      <div className="absolute inset-0 bg-[linear-gradient(rgba(0,255,0,0.03)_1px,transparent_1px),linear-gradient(90deg,rgba(0,255,0,0.03)_1px,transparent_1px)] bg-[size:20px_20px] pointer-events-none"></div>

      <div className="flex items-center gap-3 mb-6 border-b border-white/10 pb-4 relative z-10">
        <div className="bg-white/5 p-2 rounded-full border border-white/20">
          <Shield className="text-blue-300 w-6 h-6" />
        </div>
        <div>
          <h2 className="text-2xl font-bold text-white tracking-wide font-cinzel">{t('securityTerminal')}</h2>
          <p className="text-blue-200/60 text-xs uppercase tracking-wider">{t('hierarchyEnforcement')}</p>
        </div>
      </div>

      <div className="flex-1 flex flex-col relative z-10">
        
        {/* Input Area */}
        <form onSubmit={handleScan} className="flex gap-2 mb-8">
            <div className="relative flex-1 group">
                <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={t('enterBadgeOrName')}
                    className="w-full bg-black/50 border border-blue-500/30 text-blue-100 rounded-xl px-12 py-4 focus:outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-400 font-mono tracking-widest uppercase transition-all"
                />
                <Scan className="absolute left-4 top-1/2 -translate-y-1/2 text-blue-500/50 w-6 h-6 group-focus-within:text-blue-400" />
            </div>
            <button 
                type="submit"
                disabled={!query || status === 'SCANNING'}
                className="bg-blue-600 hover:bg-blue-500 text-white px-8 rounded-xl font-bold tracking-widest uppercase transition-all disabled:opacity-50 disabled:cursor-not-allowed shadow-[0_0_20px_rgba(37,99,235,0.3)]"
            >
                {status === 'SCANNING' ? '...' : 'SCAN'}
            </button>
        </form>

        {/* Results Area */}
        <div className="flex-1 flex items-center justify-center min-h-[300px]">
            
            {status === 'IDLE' && (
                <div className="text-center opacity-30">
                    <Fingerprint className="w-32 h-32 mx-auto mb-4 text-blue-500 animate-pulse" />
                    <p className="text-blue-400 font-mono tracking-[0.5em] text-sm">{t('readyToScan')}</p>
                </div>
            )}

            {status === 'SCANNING' && (
                <div className="text-center">
                    <div className="w-32 h-32 mx-auto mb-4 relative">
                        <div className="absolute inset-0 border-4 border-blue-500/30 rounded-full animate-ping"></div>
                        <div className="absolute inset-0 border-4 border-t-blue-500 rounded-full animate-spin"></div>
                    </div>
                    <p className="text-blue-400 font-mono tracking-widest animate-pulse">{t('identifying')}</p>
                </div>
            )}

            {status === 'GRANTED' && result && (
                <div className={`w-full max-w-md border-2 rounded-2xl p-8 text-center relative overflow-hidden animate-fade-in-up ${getRoleColor(result.role)}`}>
                    
                    {/* Scan Line Animation */}
                    <div className="absolute inset-0 bg-gradient-to-b from-transparent via-white/5 to-transparent h-[20%] w-full animate-[scan_2s_linear_infinite] pointer-events-none"></div>

                    <div className="relative z-10 flex flex-col items-center">
                        <div className="mb-6 p-6 rounded-full bg-black/40 border border-white/10 backdrop-blur-md">
                            {getRoleIcon(result.role)}
                        </div>

                        <h2 className="text-5xl font-black uppercase font-cinzel tracking-wider mb-2 drop-shadow-lg">
                            {result.name}
                        </h2>

                        <div className="h-px w-full bg-current opacity-30 my-4"></div>

                        <h3 className="text-lg font-bold uppercase tracking-[0.2em] mb-4">
                            {t(result.role)}
                        </h3>

                        <div className="bg-black/40 rounded-lg p-4 w-full backdrop-blur-sm border border-white/5">
                            <p className="text-xs uppercase opacity-50 font-bold mb-1 tracking-widest">{t('notes')}</p>
                            <p className="text-sm font-mono opacity-90">{result.notes}</p>
                        </div>

                        <div className="mt-6 flex items-center gap-2 text-xs font-bold uppercase tracking-[0.2em] opacity-70">
                            <Unlock className="w-4 h-4" />
                            {t('accessGranted')}
                        </div>
                    </div>
                </div>
            )}
        </div>
      </div>
      
      <style>{`
        @keyframes scan {
            0% { top: -20%; }
            100% { top: 120%; }
        }
      `}</style>
    </div>
  );
};

export default HierarchyTerminal;
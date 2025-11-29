import React, { useState, useEffect, useRef } from 'react';
import { EnergyLevel, EventItem } from '../types';
import { Calendar, Activity, ChevronRight, ChevronLeft, Zap, Edit2, Save, Trash2, Plus, Loader2, Lock, Unlock, X, KeyRound, Globe } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { db } from '../services/firebase';
import { collection, doc, onSnapshot, query, orderBy, addDoc, updateDoc, deleteDoc, writeBatch, setDoc, getDoc } from 'firebase/firestore';
import { translateToPortuguese } from '../services/translationService';

const initialEventsData: EventItem[] = [
  { id: '1', title: 'Guests Arrival & Cocktails', titlePt: 'Chegada dos Convidados e Cocktails', time: '6:00 PM', order: 0 },
  { id: '2', title: 'Grand Dinner Feast', titlePt: 'Grande Banquete de Jantar', time: '7:30 PM', order: 1 },
  { id: '3', title: 'Santa\'s Secret Entrance', titlePt: 'Entrada Secreta do Pai Natal', time: '10:00 PM', order: 2 },
  { id: '4', title: 'Gift Exchange', titlePt: 'Troca de Presentes', time: '10:30 PM', order: 3 },
  { id: '5', title: 'Midnight Cocoa', titlePt: 'Cacau da Meia-Noite', time: '12:00 AM', order: 4 },
];

const EventTracker: React.FC = () => {
  const { t, language } = useLanguage();
  
  // Data State
  const [events, setEvents] = useState<EventItem[]>([]);
  const [currentEventIndex, setCurrentEventIndex] = useState(0);
  const [energyLevel, setEnergyLevel] = useState<EnergyLevel>(EnergyLevel.CALM);
  
  // UI State
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const initializedRef = useRef(false);

  // Edit Mode State (Draft)
  const [draftEvents, setDraftEvents] = useState<EventItem[]>([]);

  // Auth State
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [authError, setAuthError] = useState(false);

  // --- Firestore Subscriptions ---
  useEffect(() => {
    // 1. Subscribe to Events Collection (Ordered)
    const q = query(collection(db, "events"), orderBy("order"));
    const unsubEvents = onSnapshot(q, (snapshot) => {
      // Only seed if empty AND it's the very first load.
      if (snapshot.empty && !initializedRef.current) {
        seedDatabase();
      } else {
        const newEvents = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as EventItem));
        setEvents(newEvents);
        setLoading(false);
      }
      initializedRef.current = true;
    });

    // 2. Subscribe to Global State (Current Index & Energy)
    const globalRef = doc(db, "state", "global");
    const unsubState = onSnapshot(globalRef, (docSnap) => {
      if (docSnap.exists()) {
        const data = docSnap.data();
        if (data.currentEventIndex !== undefined) setCurrentEventIndex(data.currentEventIndex);
        if (data.energyLevel) setEnergyLevel(data.energyLevel as EnergyLevel);
      } else {
        // Initialize state doc if missing
        setDoc(globalRef, { currentEventIndex: 0, energyLevel: EnergyLevel.CALM });
      }
    });

    return () => {
      unsubEvents();
      unsubState();
    };
  }, []);

  const seedDatabase = async () => {
    try {
      const batch = writeBatch(db);
      initialEventsData.forEach((evt, idx) => {
        const ref = doc(collection(db, 'events'));
        batch.set(ref, { 
          title: evt.title, 
          titlePt: evt.titlePt || evt.title, 
          time: evt.time, 
          order: idx 
        });
      });
      await batch.commit();
    } catch (e) {
      console.error("Seeding failed", e);
    }
  };

  const updateGlobalState = async (updates: Partial<{ currentEventIndex: number; energyLevel: string }>) => {
    try {
      const globalRef = doc(db, "state", "global");
      await updateDoc(globalRef, updates);
    } catch (e) {
      console.error("Failed to update global state", e);
    }
  };

  // --- Handlers ---

  const handleNextEvent = () => {
    if (currentEventIndex < events.length - 1) {
      updateGlobalState({ currentEventIndex: currentEventIndex + 1 });
    }
  };

  const handlePrevEvent = () => {
    if (currentEventIndex > 0) {
      updateGlobalState({ currentEventIndex: currentEventIndex - 1 });
    }
  };

  const handleUpdateEnergy = (level: EnergyLevel) => {
    updateGlobalState({ energyLevel: level });
  };

  // --- Draft Mode Handlers ---

  const handleUpdateDraftField = (id: string, field: keyof EventItem, value: string) => {
    setDraftEvents(prev => prev.map(evt => 
      evt.id === id ? { ...evt, [field]: value } : evt
    ));
  };

  const handleAddDraftEvent = () => {
    const maxOrder = draftEvents.length > 0 ? Math.max(...draftEvents.map(e => e.order || 0)) : -1;
    const newEvent: EventItem = {
      id: `temp-${Date.now()}`, // Temporary ID
      title: t('newEvent'),
      time: '12:00 PM',
      order: maxOrder + 1
    };
    setDraftEvents([...draftEvents, newEvent]);
  };

  const handleDeleteDraftEvent = (id: string) => {
    setDraftEvents(prev => prev.filter(evt => evt.id !== id));
  };

  // --- Save Logic with Translation ---

  const saveChanges = async () => {
    setIsSaving(true);
    try {
      // 1. Process Translations for New/Changed Titles
      const processedEvents = await Promise.all(draftEvents.map(async (draftEvt) => {
        const originalEvt = events.find(e => e.id === draftEvt.id);
        
        // If it's a new event OR the title changed, translate it
        const needsTranslation = !originalEvt || originalEvt.title !== draftEvt.title;
        
        if (needsTranslation && draftEvt.title) {
           console.log(`Translating: ${draftEvt.title}`);
           const translated = await translateToPortuguese(draftEvt.title);
           return { ...draftEvt, titlePt: translated };
        }
        
        // Preserve existing translation if title hasn't changed
        return draftEvt;
      }));

      // 2. Batch Update Firestore
      const batch = writeBatch(db);

      // A. Handle Deletions (IDs in original 'events' but not in 'processedEvents')
      const activeIds = new Set(processedEvents.map(e => e.id));
      events.forEach(original => {
        if (!activeIds.has(original.id)) {
          const ref = doc(db, 'events', original.id);
          batch.delete(ref);
        }
      });

      // B. Handle Updates and Inserts
      processedEvents.forEach((evt, index) => {
        // Ensure order is correct based on list position
        const dataToSave = {
          title: evt.title,
          titlePt: evt.titlePt || evt.title, // Fallback if translation fails/missing
          time: evt.time,
          order: index
        };

        if (evt.id.startsWith('temp-')) {
          // Create new doc
          const newDocRef = doc(collection(db, 'events'));
          batch.set(newDocRef, dataToSave);
        } else {
          // Update existing doc
          const docRef = doc(db, 'events', evt.id);
          batch.update(docRef, dataToSave);
        }
      });

      await batch.commit();
      
      // 3. Cleanup
      // If we deleted the current event, adjust index safely
      if (currentEventIndex >= processedEvents.length) {
         updateGlobalState({ currentEventIndex: Math.max(0, processedEvents.length - 1) });
      }

      setIsEditing(false);
    } catch (e) {
      console.error("Save failed", e);
      alert("Failed to save changes. Please try again.");
    } finally {
      setIsSaving(false);
    }
  };


  // --- Auth Logic ---
  const handleEditClick = () => {
    if (isEditing) {
      // User is clicking SAVE
      saveChanges();
    } else {
      // User is clicking EDIT -> Open Auth
      setShowAuthModal(true);
      setAuthError(false);
      setPasswordInput('');
    }
  };

  const verifyPassword = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (passwordInput === 'poopfart') {
      setIsEditing(true);
      setDraftEvents([...events]); // Initialize draft with current events
      setShowAuthModal(false);
      setPasswordInput('');
      setAuthError(false);
    } else {
      setAuthError(true);
    }
  };

  const currentEvent = events[currentEventIndex] || events[0];
  const nextEvent = events[currentEventIndex + 1];

  // Helper to display bilingual title based on language context
  const getDisplayTitle = (evt?: EventItem) => {
    if (!evt) return '';
    if (language === 'pt' && evt.titlePt) return evt.titlePt;
    return evt.title;
  };

  const getEnergyColor = (level: EnergyLevel) => {
    switch (level) {
      case EnergyLevel.SLEEPY: return 'text-blue-300 bg-blue-500/20 border-blue-400/30';
      case EnergyLevel.CALM: return 'text-emerald-300 bg-emerald-500/20 border-emerald-400/30';
      case EnergyLevel.HAPPY: return 'text-yellow-300 bg-yellow-500/20 border-yellow-400/30';
      case EnergyLevel.EXCITED: return 'text-orange-300 bg-orange-500/20 border-orange-400/30';
      case EnergyLevel.CHAOTIC: return 'text-red-300 bg-red-500/20 border-red-400/30';
      default: return 'text-gray-300 bg-gray-500/20 border-gray-400/30';
    }
  };

  if (loading) {
    return (
        <div className="bg-gradient-to-br from-green-950/80 to-green-900/80 backdrop-blur-xl border border-green-300/30 rounded-3xl p-6 shadow-2xl flex flex-col items-center justify-center h-full">
            <Loader2 className="w-8 h-8 text-green-400 animate-spin" />
            <p className="text-green-200/50 text-xs mt-2 uppercase tracking-widest">{t('syncing')}</p>
        </div>
    );
  }

  return (
    <div className="bg-gradient-to-br from-green-950/80 to-green-900/80 backdrop-blur-xl border border-green-300/30 rounded-3xl p-6 shadow-2xl flex flex-col justify-between h-full relative overflow-hidden transition-all">
      
      {/* Header */}
      <div className="flex items-center justify-between gap-3 mb-6 border-b border-green-200/20 pb-4">
        <div className="flex items-center gap-3">
            <div className="bg-green-600/20 p-2 rounded-full border border-green-500/50">
            <Calendar className="text-green-300 w-6 h-6" />
            </div>
            <div>
            <h2 className="text-2xl font-bold text-white tracking-wide font-cinzel">{t('runOfShow')}</h2>
            <p className="text-green-200/60 text-xs uppercase tracking-wider flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse"></span>
                {t('timelineControl')}
            </p>
            </div>
        </div>
        <button 
            onClick={handleEditClick}
            disabled={isSaving}
            className={`p-2 rounded-full transition-all flex items-center gap-2 
              ${isEditing 
                ? 'bg-green-500 text-white hover:bg-green-400 shadow-[0_0_15px_rgba(34,197,94,0.4)]' 
                : 'hover:bg-white/10 text-green-300'}`}
        >
            {isSaving ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : isEditing ? (
              <Save className="w-5 h-5" />
            ) : (
              <Edit2 className="w-5 h-5" />
            )}
        </button>
      </div>

      {isEditing ? (
        <div className="flex-1 overflow-y-auto pr-2 space-y-3 mb-4 custom-scrollbar">
            {draftEvents.map((evt) => (
                <div key={evt.id} className="flex flex-col gap-2 bg-black/20 p-3 rounded-lg border border-white/5 animate-fade-in-up">
                    <div className="flex items-center gap-2">
                      <input 
                          value={evt.time}
                          onChange={(e) => handleUpdateDraftField(evt.id, 'time', e.target.value)}
                          className="bg-transparent text-green-300 font-mono w-20 text-sm focus:outline-none border-b border-transparent focus:border-green-500 transition-colors"
                          placeholder="Time"
                      />
                      <input 
                          value={evt.title}
                          onChange={(e) => handleUpdateDraftField(evt.id, 'title', e.target.value)}
                          className="bg-transparent text-white flex-1 text-sm focus:outline-none border-b border-transparent focus:border-green-500 transition-colors font-bold"
                          placeholder="Event Title (English)"
                      />
                      <button onClick={() => handleDeleteDraftEvent(evt.id)} className="text-red-400 hover:text-red-300 p-1">
                          <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                    {/* Preview of Translation (Static while editing, updated on save) */}
                    {evt.titlePt && (
                      <div className="flex items-center gap-2 pl-24">
                        <Globe className="w-3 h-3 text-blue-400/50" />
                        <span className="text-xs text-blue-200/50 italic">{evt.titlePt}</span>
                      </div>
                    )}
                </div>
            ))}
            <button onClick={handleAddDraftEvent} className="w-full py-2 flex items-center justify-center gap-2 text-green-400 hover:bg-green-900/30 rounded-lg text-sm border border-dashed border-green-500/30 transition-colors">
                <Plus className="w-4 h-4" /> {t('addEvent')}
            </button>
            <div className="text-center mt-2">
               <p className="text-[10px] text-green-400/50 flex items-center justify-center gap-1">
                  <Zap className="w-3 h-3" />
                  Auto-translates to Portuguese on Save
               </p>
            </div>
        </div>
      ) : (
        /* Events Display */
        <div className="space-y-6 mb-8 animate-fade-in">
            <div className="relative pl-4 border-l-2 border-yellow-500/50 transition-all duration-300">
            <span className="absolute -left-[9px] top-0 w-4 h-4 rounded-full bg-yellow-500 shadow-[0_0_10px_rgba(234,179,8,0.5)]"></span>
            <p className="text-xs text-yellow-500 uppercase font-bold tracking-widest mb-1">{t('nowPlaying')}</p>
            <h3 className="text-3xl font-christmas text-white">
              {getDisplayTitle(currentEvent) || t('noEvents')}
            </h3>
            <p className="text-green-300/50 font-mono mt-1">{currentEvent?.time}</p>
            </div>

            {nextEvent ? (
                <div className="relative pl-4 border-l-2 border-green-800/50 opacity-60">
                <span className="absolute -left-[7px] top-1 w-3 h-3 rounded-full bg-green-800"></span>
                <p className="text-xs text-green-500 uppercase font-bold tracking-widest mb-1">{t('upNext')}</p>
                <h3 className="text-xl font-christmas text-green-200/70">
                   {getDisplayTitle(nextEvent)}
                </h3>
                <p className="text-green-300/30 font-mono mt-1">{nextEvent.time}</p>
                </div>
            ) : (
                <div className="relative pl-4 border-l-2 border-green-900/30 opacity-30">
                     <p className="text-xs text-green-700 uppercase font-bold tracking-widest mb-1">{t('upNext')}</p>
                     <p className="text-sm italic text-green-200/50">End of show</p>
                </div>
            )}

            <div className="flex gap-2">
                <button 
                onClick={handlePrevEvent}
                disabled={currentEventIndex === 0}
                className={`flex-1 flex items-center justify-center gap-2 py-3 rounded-lg text-sm transition-colors border 
                    ${currentEventIndex > 0 
                        ? 'bg-green-900/30 hover:bg-green-800/30 text-green-300 border-green-700/30' 
                        : 'bg-transparent text-green-300/20 border-transparent cursor-not-allowed'}`}
                >
                <ChevronLeft className="w-4 h-4" /> {t('back')}
                </button>

                <button 
                onClick={handleNextEvent}
                disabled={!nextEvent}
                className={`flex-[2] flex items-center justify-center gap-2 py-3 rounded-lg text-sm transition-colors border 
                    ${nextEvent 
                        ? 'bg-green-900/50 hover:bg-green-800/50 text-green-300 border-green-700/30' 
                        : 'bg-transparent text-green-300/20 border-transparent cursor-not-allowed'}`}
                >
                {t('advance')} <ChevronRight className="w-4 h-4" />
                </button>
            </div>
        </div>
      )}

      {/* Energy Level Selector */}
      <div className="bg-black/20 rounded-xl p-4 border border-white/5 shrink-0">
        <div className="flex items-center gap-2 mb-3">
          <Activity className="w-4 h-4 text-green-300" />
          <h4 className="text-sm text-green-100 font-bold uppercase tracking-wider">{t('guestVibe')}</h4>
        </div>
        
        <div className="grid grid-cols-5 gap-1">
          {Object.values(EnergyLevel).map((level) => (
            <button
              key={level}
              onClick={() => handleUpdateEnergy(level)}
              className={`
                flex flex-col items-center justify-center p-2 rounded-lg text-xs font-bold transition-all duration-200
                ${energyLevel === level ? getEnergyColor(level) + ' scale-105 shadow-lg' : 'text-gray-500 hover:bg-white/5 bg-black/20 border border-transparent'}
              `}
            >
              <Zap className={`w-4 h-4 mb-1 ${energyLevel === level ? 'fill-current' : ''}`} />
              <span className="hidden sm:block">{t(level)}</span>
            </button>
          ))}
        </div>
        <p className="text-center text-xs text-white/30 mt-3 italic flex items-center justify-center gap-1">
           <Zap className="w-3 h-3 text-green-500/50" /> Live Sync Active
        </p>
      </div>

      {/* Password Modal */}
      {showAuthModal && (
        <div className="absolute inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-6 animate-fade-in">
          <div className="w-full max-w-xs bg-gradient-to-br from-gray-900 to-black border border-white/20 rounded-2xl p-6 shadow-2xl relative">
            <button 
              onClick={() => setShowAuthModal(false)}
              className="absolute top-2 right-2 p-2 text-white/30 hover:text-white transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
            
            <div className="text-center mb-6">
              <div className="w-12 h-12 bg-red-900/30 border border-red-500/30 rounded-full flex items-center justify-center mx-auto mb-3">
                <Lock className="w-6 h-6 text-red-400" />
              </div>
              <h3 className="text-lg font-bold text-white font-cinzel">Restricted Access</h3>
              <p className="text-xs text-gray-400 uppercase tracking-wider mt-1">Orchestrator Clearance Required</p>
            </div>

            <form onSubmit={verifyPassword} className="space-y-4">
              <div className="relative">
                <KeyRound className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500" />
                <input 
                  type="password"
                  autoFocus
                  value={passwordInput}
                  onChange={(e) => {
                    setPasswordInput(e.target.value);
                    setAuthError(false);
                  }}
                  className={`w-full bg-black/50 border rounded-lg pl-10 pr-4 py-3 text-white text-sm focus:outline-none transition-all
                    ${authError ? 'border-red-500/50 focus:border-red-500 animate-pulse' : 'border-white/10 focus:border-green-500'}
                  `}
                  placeholder="Enter Passcode"
                />
              </div>
              
              <button 
                type="submit"
                className="w-full bg-gradient-to-r from-green-600 to-emerald-600 hover:from-green-500 hover:to-emerald-500 text-white font-bold py-2 rounded-lg text-sm uppercase tracking-widest shadow-lg shadow-green-900/20 transition-all active:scale-95"
              >
                Unlock
              </button>
            </form>
          </div>
        </div>
      )}

    </div>
  );
};

export default EventTracker;
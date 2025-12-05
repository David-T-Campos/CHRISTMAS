import React, { useState, useEffect, useRef } from 'react';
import { EnergyLevel, EventItem } from '../types';
import { Calendar, Activity, ChevronRight, ChevronLeft, Zap, Edit2, Save, Trash2, Plus, Loader2, Lock, X, KeyRound, Globe, FileText, Check, AlertCircle, ArrowRight, History } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { db } from '../services/firebase';
import { collection, doc, onSnapshot, query, orderBy, writeBatch, setDoc, updateDoc, addDoc, deleteDoc, serverTimestamp, getDocs, where } from 'firebase/firestore';
import { translateToPortuguese } from '../services/translationService';

const initialEventsData: EventItem[] = [
  { id: '1', title: 'Guests Arrival & Cocktails', titlePt: 'Chegada dos Convidados e Cocktails', time: '6:00 PM', order: 0 },
  { id: '2', title: 'Grand Dinner Feast', titlePt: 'Grande Banquete de Jantar', time: '7:30 PM', order: 1 },
  { id: '3', title: 'Santa\'s Secret Entrance', titlePt: 'Entrada Secreta do Pai Natal', time: '10:00 PM', order: 2 },
  { id: '4', title: 'Gift Exchange', titlePt: 'Troca de Presentes', time: '10:30 PM', order: 3 },
  { id: '5', title: 'Midnight Cocoa', titlePt: 'Cacau da Meia-Noite', time: '12:00 AM', order: 4 },
];

interface Provision {
  id: string;
  type: 'event_tracker';
  events: EventItem[];
  timestamp: any;
}

// Helper: Word Diff Component
const WordDiff: React.FC<{ oldText: string, newText: string }> = ({ oldText, newText }) => {
    // Tokenize by spaces
    const oldWords = oldText.split(/\s+/);
    const newWords = newText.split(/\s+/);

    // Calculate Deletions (Words in Old that are NOT in New)
    // We use a temp copy of newWords to handle duplicate words correctly
    const newWordsTemp = [...newWords];
    const deletionsIndices = new Set<number>();
    
    oldWords.forEach((word, index) => {
        const foundIndex = newWordsTemp.indexOf(word);
        if (foundIndex === -1) {
            deletionsIndices.add(index);
        } else {
            // Remove found word so duplicates don't get matched multiple times
            newWordsTemp.splice(foundIndex, 1); 
        }
    });

    // Calculate Additions (Words in New that are NOT in Old)
    const oldWordsTemp = [...oldWords];
    const additionsIndices = new Set<number>();
    
    newWords.forEach((word, index) => {
        const foundIndex = oldWordsTemp.indexOf(word);
        if (foundIndex === -1) {
            additionsIndices.add(index);
        } else {
            oldWordsTemp.splice(foundIndex, 1);
        }
    });

    return (
        <div className="flex flex-col items-start gap-2 bg-black/40 p-2 rounded-lg border border-white/5 w-full">
            {/* WAS LINE */}
            <div className="flex flex-wrap gap-1.5 items-center w-full">
                <span className="text-[10px] text-gray-500 font-bold uppercase tracking-wider mr-2 select-none">WAS:</span>
                {oldWords.map((word, i) => {
                    const isDeleted = deletionsIndices.has(i);
                    return (
                        <span key={`old-${i}`} className={`text-sm ${isDeleted 
                            ? "text-red-300 bg-red-900/40 line-through px-1 rounded border border-red-500/20" 
                            : "text-gray-400"
                        }`}>
                            {word}
                        </span>
                    );
                })}
            </div>

            {/* NOW LINE */}
            <div className="flex flex-wrap gap-1.5 items-center w-full border-t border-white/5 pt-2">
                <span className="text-[10px] text-yellow-500 font-bold uppercase tracking-wider mr-2 select-none">NOW:</span>
                {newWords.map((word, i) => {
                    const isAdded = additionsIndices.has(i);
                    return (
                        <span key={`new-${i}`} className={`text-sm font-medium ${isAdded 
                            ? "text-yellow-200 bg-yellow-600/30 px-1 rounded border border-yellow-500/30" 
                            : "text-white"
                        }`}>
                            {word}
                        </span>
                    );
                })}
            </div>
        </div>
    );
};

// Helper: Diff View Component
const ProvisionDiffView: React.FC<{ 
    currentEvents: EventItem[], 
    proposedEvents: EventItem[],
    onEdit: (index: number, field: keyof EventItem, value: string) => void,
    onDelete: (index: number) => void,
    onAdd: () => void
}> = ({ currentEvents, proposedEvents, onEdit, onDelete, onAdd }) => {
    const { t } = useLanguage();

    // 1. Identify Removed Events (In Current but not in Proposed)
    const proposedIds = new Set(proposedEvents.map(e => e.id));
    const removedEvents = currentEvents.filter(e => !proposedIds.has(e.id));

    // 2. Identify Added & Modified (In Proposed)
    const renderRow = (evt: EventItem, index: number) => {
        const original = currentEvents.find(e => e.id === evt.id);
        
        // Status Determination
        let status: 'new' | 'modified' | 'unchanged' = 'unchanged';
        
        if (!original) {
            status = 'new';
        } else {
            // Trim strings to ignore "useless spaces" changes
            const titleChanged = original.title.trim() !== evt.title.trim();
            const timeChanged = original.time?.trim() !== evt.time?.trim();
            
            if (titleChanged || timeChanged) {
                status = 'modified';
            }
        }

        // Styling based on user preference
        let borderClass = 'border-white/10';
        let bgClass = 'bg-black/20';

        if (status === 'new') {
            borderClass = 'border-red-500/50';
            bgClass = 'bg-red-900/20';
        } else if (status === 'modified') {
            borderClass = 'border-yellow-500/50';
            bgClass = 'bg-yellow-900/20';
        }

        return (
            <div key={evt.id} className={`p-3 rounded-lg border ${borderClass} ${bgClass} mb-2 transition-all flex gap-3 items-start`}>
                {/* Inputs for Editing */}
                <div className="flex-1 space-y-2">
                    <div className="flex items-center gap-3">
                         {/* Time Input & Diff */}
                        <div className="flex flex-col min-w-[100px]">
                            {status === 'modified' && original && original.time?.trim() !== evt.time?.trim() && (
                                <span className="text-[10px] text-gray-500 line-through mb-1">{original.time}</span>
                            )}
                            <input 
                                value={evt.time}
                                onChange={(e) => onEdit(index, 'time', e.target.value)}
                                className={`bg-black/40 text-sm px-2 py-1 rounded font-mono focus:outline-none focus:border-white/30 border border-transparent 
                                    ${status === 'modified' && original?.time?.trim() !== evt.time?.trim() ? 'text-yellow-300 bg-yellow-500/10 border-yellow-500/30 font-bold' : 'text-green-400'}
                                `}
                            />
                        </div>

                        {/* Title Input & Diff */}
                        <div className="flex-1">
                            {status === 'modified' && original && original.title.trim() !== evt.title.trim() ? (
                                <div className="mb-3">
                                     <WordDiff oldText={original.title} newText={evt.title} />
                                </div>
                            ) : null}
                            
                            {/* If modified, this acts as the "Editor". If unchanged, it acts as the display. */}
                            <input 
                                value={evt.title}
                                onChange={(e) => onEdit(index, 'title', e.target.value)}
                                className={`w-full bg-black/40 text-sm px-2 py-1 rounded focus:outline-none focus:border-white/30 border border-transparent
                                     ${status === 'new' ? 'text-red-200 font-bold' : 'text-gray-200'}
                                `}
                                placeholder="Event Title"
                            />
                        </div>
                    </div>
                </div>

                {/* Actions */}
                <button 
                    onClick={() => onDelete(index)}
                    className="p-2 text-gray-500 hover:text-red-400 transition-colors"
                >
                    <Trash2 className="w-4 h-4" />
                </button>
            </div>
        );
    };

    return (
        <div className="space-y-4">
             {/* Main List (Existing + New) */}
             <div>
                {proposedEvents.map((evt, idx) => renderRow(evt, idx))}
                
                <button 
                    onClick={onAdd}
                    className="w-full py-2 border border-dashed border-white/20 rounded-lg text-xs text-white/40 hover:text-white hover:border-white/40 hover:bg-white/5 transition-all flex items-center justify-center gap-2 mt-2"
                >
                    <Plus className="w-3 h-3" /> {t('addEvent')}
                </button>
             </div>

             {/* Removed Items Section (Blue) */}
             {removedEvents.length > 0 && (
                 <div className="mt-6 border-t border-blue-500/30 pt-4">
                    <p className="text-xs font-bold text-blue-400 uppercase tracking-widest mb-2 flex items-center gap-2">
                        <Trash2 className="w-3 h-3" /> Removed Events
                    </p>
                    {removedEvents.map(evt => (
                        <div key={evt.id} className="p-3 rounded-lg border border-blue-500/30 bg-blue-900/10 mb-2 opacity-70 flex items-center justify-between">
                             <div>
                                <span className="text-xs text-blue-300 font-mono mr-3 line-through">{evt.time}</span>
                                <span className="text-sm text-blue-200 line-through">{evt.title}</span>
                             </div>
                             <span className="text-[10px] uppercase text-blue-500 font-bold border border-blue-500/30 px-2 py-1 rounded">Deleted</span>
                        </div>
                    ))}
                 </div>
             )}
        </div>
    );
};

const EventTracker: React.FC = () => {
  const { t, language } = useLanguage();
  
  // Data State
  const [events, setEvents] = useState<EventItem[]>([]);
  const [currentEventIndex, setCurrentEventIndex] = useState(0);
  const [energyLevel, setEnergyLevel] = useState<EnergyLevel>(EnergyLevel.CALM);
  
  // UI State
  const [isEditing, setIsEditing] = useState(false);
  const [isDirectWrite, setIsDirectWrite] = useState(false); // New: Direct Override Mode
  const [isSaving, setIsSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const initializedRef = useRef(false);

  // Edit Mode State (Draft)
  const [draftEvents, setDraftEvents] = useState<EventItem[]>([]);

  // Provisions / Auth State
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [showProvisionsModal, setShowProvisionsModal] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState(false); // New: Auth State
  const [passwordInput, setPasswordInput] = useState('');
  const [authError, setAuthError] = useState(false);
  
  // Provisions Data
  const [pendingProvisions, setPendingProvisions] = useState<Provision[]>([]);
  const [expandedProvisionId, setExpandedProvisionId] = useState<string | null>(null);
  
  // Inline Editing for Provisions
  const [editingProvisionData, setEditingProvisionData] = useState<EventItem[] | null>(null);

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

  // --- Submit Provision Logic ---

  const submitProvision = async () => {
    setIsSaving(true);
    try {
      // 1. Process Translations
      const processedEvents = await Promise.all(draftEvents.map(async (draftEvt) => {
        const originalEvt = events.find(e => e.id === draftEvt.id);
        const needsTranslation = !originalEvt || originalEvt.title.trim() !== draftEvt.title.trim();
        
        if (needsTranslation && draftEvt.title) {
           const translated = await translateToPortuguese(draftEvt.title);
           return { ...draftEvt, titlePt: translated };
        }
        return draftEvt;
      }));

      if (isDirectWrite) {
          // DIRECT OVERRIDE MODE: Write directly to events collection
          const batch = writeBatch(db);
          
          // ROBUSTNESS FIX: Fetch current DB state to ensure we delete everything
          // relying on 'events' state variable can be risky if sync is slow
          const currentDocsSnapshot = await getDocs(collection(db, 'events'));
          
          // Delete existing
          currentDocsSnapshot.forEach(doc => {
              batch.delete(doc.ref);
          });
          
          // Create new
          processedEvents.forEach((evt, index) => {
              const newDocRef = doc(collection(db, 'events'));
              batch.set(newDocRef, {
                  title: evt.title,
                  titlePt: evt.titlePt || evt.title,
                  time: evt.time,
                  order: index
              });
          });
          await batch.commit();
          // alert(t('saveAndApprove'));
      } else {
          // PROVISION MODE: Submit to Provisions Collection
          await addDoc(collection(db, 'provisions'), {
              type: 'event_tracker',
              events: processedEvents,
              timestamp: serverTimestamp()
          });
          alert(t('scheduleUpdateRequest'));
      }

      setIsEditing(false);
      setIsDirectWrite(false);
    } catch (e) {
      console.error("Submission failed", e);
      alert("Failed to submit request. Check connection.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleEditClick = () => {
    if (isEditing) {
      // User is clicking SAVE -> Submit Provision
      submitProvision();
    } else {
      // User is clicking EDIT -> Enter Edit Mode Directly
      setDraftEvents([...events]);
      setIsEditing(true);
      setIsDirectWrite(false); // Default to request mode from main screen
    }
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

    const q = query(collection(db, 'provisions'), where('type', '==', 'event_tracker'));
    
    const unsubscribe = onSnapshot(q, (snapshot) => {
        const provs = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as Provision));
        
        // Client-side Sort: Descending by timestamp
        provs.sort((a, b) => {
            const tA = a.timestamp?.seconds || Date.now() / 1000;
            const tB = b.timestamp?.seconds || Date.now() / 1000;
            return tB - tA;
        });
        
        setPendingProvisions(provs);
    }, (error) => {
        console.error("Error fetching provisions:", error);
    });

    return () => unsubscribe();
  }, [showProvisionsModal]);

  // Handle expanding a provision to edit it
  const handleExpandProvision = (prov: Provision) => {
      if (expandedProvisionId === prov.id) {
          setExpandedProvisionId(null);
          setEditingProvisionData(null);
      } else {
          setExpandedProvisionId(prov.id);
          // Clone the events for editing
          setEditingProvisionData(prov.events.map(e => ({...e})));
      }
  };

  const handleEditProvisionEvent = (index: number, field: keyof EventItem, value: string) => {
      if (!editingProvisionData) return;
      const newData = [...editingProvisionData];
      newData[index] = { ...newData[index], [field]: value };
      setEditingProvisionData(newData);
  };
  
  const handleDeleteProvisionEvent = (index: number) => {
      if (!editingProvisionData) return;
      const newData = editingProvisionData.filter((_, i) => i !== index);
      setEditingProvisionData(newData);
  };

  const handleAddProvisionEvent = () => {
      if (!editingProvisionData) return;
      const maxOrder = editingProvisionData.length > 0 ? Math.max(...editingProvisionData.map(e => e.order || 0)) : -1;
      const newEvent: EventItem = {
          id: `temp-prov-${Date.now()}`,
          title: 'New Event',
          time: 'TBD',
          order: maxOrder + 1
      };
      setEditingProvisionData([...editingProvisionData, newEvent]);
  };

  const approveProvision = async (provisionId: string) => {
      // Use editingProvisionData if available for this ID, otherwise use the original provision
      // But we need the provision object to know the ID
      const provision = pendingProvisions.find(p => p.id === provisionId);
      if (!provision) return;

      const eventsToSave = (expandedProvisionId === provisionId && editingProvisionData) 
          ? editingProvisionData 
          : provision.events;
      
      // Auto-translate any new/edited items before saving
      const finalEvents = await Promise.all(eventsToSave.map(async (evt) => {
           // Simple check: if translation missing or looks same as English (and English isn't trivial), re-translate
           // For robustness, if it was edited in the diff view, we might need to re-translate
           if (!evt.titlePt || evt.titlePt === evt.title) {
               return { ...evt, titlePt: await translateToPortuguese(evt.title) };
           }
           return evt;
      }));

      try {
        const batch = writeBatch(db);
        
        // ROBUSTNESS FIX: Fetch fresh snapshot to ensure complete deletion
        const currentDocsSnapshot = await getDocs(collection(db, 'events'));
        
        // 1. Delete all existing events
        currentDocsSnapshot.forEach(doc => {
            batch.delete(doc.ref);
        });

        // 2. Create new events
        finalEvents.forEach((evt, index) => {
            const newDocRef = doc(collection(db, 'events')); // Generate new IDs
            batch.set(newDocRef, {
                title: evt.title,
                titlePt: evt.titlePt || evt.title,
                time: evt.time,
                order: index
            });
        });

        // 3. Delete Provision
        batch.delete(doc(db, 'provisions', provisionId));

        await batch.commit();
        setExpandedProvisionId(null);
        setEditingProvisionData(null);
      } catch (e) {
          console.error("Approval failed", e);
          alert("Failed to approve provision.");
      }
  };

  const rejectProvision = async (id: string) => {
      try {
          await deleteDoc(doc(db, 'provisions', id));
          if (expandedProvisionId === id) {
              setExpandedProvisionId(null);
              setEditingProvisionData(null);
          }
      } catch (e) {
          console.error("Rejection failed", e);
      }
  };

  // Direct Add/Edit from Orchestrator Modal
  const handleDirectOverride = () => {
      setShowProvisionsModal(false);
      setDraftEvents([...events]);
      setIsEditing(true);
      setIsDirectWrite(true);
  };

  // --- Render ---

  const currentEvent = events[currentEventIndex] || events[0];
  const nextEvent = events[currentEventIndex + 1];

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
    <div className="bg-gradient-to-br from-green-950/80 to-green-900/80 backdrop-blur-xl border border-green-300/30 rounded-3xl p-6 shadow-2xl flex flex-col h-full relative overflow-hidden transition-all">
      
      {/* Header - Fixed Height */}
      <div className="flex items-center justify-between gap-3 mb-6 border-b border-green-200/20 pb-4 shrink-0">
        <div className="flex items-center gap-3">
            <div className="bg-green-600/20 p-2 rounded-full border border-green-500/50">
            <Calendar className="text-green-300 w-6 h-6" />
            </div>
            <div>
            <h2 className="text-xl md:text-2xl font-bold text-white tracking-wide font-cinzel truncate">{t('runOfShow')}</h2>
            <p className="text-green-200/60 text-[10px] md:text-xs uppercase tracking-wider flex items-center gap-1">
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
                ? 'bg-yellow-500 text-white hover:bg-yellow-400 shadow-[0_0_15px_rgba(234,179,8,0.4)]' 
                : 'hover:bg-white/10 text-green-300'}`}
            title={isEditing ? "Submit Changes" : "Edit Schedule"}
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

      {/* Main Content Area - Flexible with min-height 0 to allow scrolling */}
      <div className="flex-1 flex flex-col min-h-0 relative">
        {isEditing ? (
          <div className="flex-1 overflow-y-auto pr-2 space-y-3 mb-4 custom-scrollbar relative">
              <div className={`sticky top-0 z-10 backdrop-blur border p-2 rounded-lg mb-4 text-center ${isDirectWrite ? 'bg-red-900/80 border-red-500/30' : 'bg-yellow-900/80 border-yellow-500/30'}`}>
                  <p className={`text-xs font-bold uppercase tracking-wider ${isDirectWrite ? 'text-red-200' : 'text-yellow-200'}`}>
                      {isDirectWrite ? t('directOverride') : t('scheduleUpdateRequest')}
                  </p>
              </div>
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
                  </div>
              ))}
              <button onClick={handleAddDraftEvent} className="w-full py-2 flex items-center justify-center gap-2 text-green-400 hover:bg-green-900/30 rounded-lg text-sm border border-dashed border-green-500/30 transition-colors">
                  <Plus className="w-4 h-4" /> {t('addEvent')}
              </button>
          </div>
        ) : (
          <>
            {/* Events Display Wrapper */}
            <div className="shrink flex-col overflow-y-auto custom-scrollbar pl-6 pb-2 basis-auto">
                <div className="relative pl-4 border-l-2 border-yellow-500/50 transition-all duration-300">
                <span className="absolute -left-[9px] top-0 w-4 h-4 rounded-full bg-yellow-500 shadow-[0_0_10px_rgba(234,179,8,0.5)]"></span>
                <p className="text-xs text-yellow-500 uppercase font-bold tracking-widest mb-1">{t('nowPlaying')}</p>
                <h3 className="text-2xl md:text-3xl font-christmas text-white break-words leading-tight">
                  {getDisplayTitle(currentEvent) || t('noEvents')}
                </h3>
                <p className="text-green-300/50 font-mono mt-1">{currentEvent?.time}</p>
                </div>

                {nextEvent ? (
                    <div className="relative pl-4 border-l-2 border-green-800/50 opacity-60 mt-6">
                    <span className="absolute -left-[7px] top-1 w-3 h-3 rounded-full bg-green-800"></span>
                    <p className="text-xs text-green-500 uppercase font-bold tracking-widest mb-1">{t('upNext')}</p>
                    <h3 className="text-lg md:text-xl font-christmas text-green-200/70 break-words leading-tight">
                      {getDisplayTitle(nextEvent)}
                    </h3>
                    <p className="text-green-300/30 font-mono mt-1">{nextEvent.time}</p>
                    </div>
                ) : (
                    <div className="relative pl-4 border-l-2 border-green-900/30 opacity-30 mt-6">
                        <p className="text-xs text-green-700 uppercase font-bold tracking-widest mb-1">{t('upNext')}</p>
                        <p className="text-sm italic text-green-200/50">End of show</p>
                    </div>
                )}

                <div className="flex gap-2 mt-6">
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

            {/* Provisions Button - Fills the Negative Space */}
            <button 
                onClick={handleProvisionsClick}
                className="flex-grow min-h-[60px] my-3 rounded-xl bg-gradient-to-br from-gray-800 to-black border border-white/10 hover:border-white/30 text-white/60 hover:text-white flex flex-col items-center justify-center gap-1 transition-all group shadow-inner"
            >
                <Lock className="w-4 h-4 group-hover:text-yellow-400 transition-colors" />
                <span className="text-xs font-bold uppercase tracking-widest">{t('orchestratorProvisions')}</span>
            </button>
          </>
        )}
      </div>

      {/* Footer Controls - Vibe Check stays at bottom */}
      <div className="shrink-0 mt-auto">
        {/* Energy Level Selector - Full Width */}
        <div className="bg-black/20 rounded-xl p-2 border border-white/5 flex flex-col justify-center w-full">
            <div className="flex items-center gap-2 mb-2 justify-center">
                <Activity className="w-3 h-3 text-green-300" />
                <h4 className="text-[10px] text-green-100 font-bold uppercase tracking-wider truncate">{t('guestVibe')}</h4>
            </div>
            
            <div className="grid grid-cols-5 gap-1">
            {Object.values(EnergyLevel).map((level) => (
                <button
                key={level}
                onClick={() => handleUpdateEnergy(level)}
                className={`
                    flex flex-col items-center justify-center p-1 rounded-lg transition-all duration-200 min-h-[45px]
                    ${energyLevel === level ? getEnergyColor(level) + ' shadow-lg' : 'text-gray-500 hover:bg-white/5 bg-black/20 border border-transparent'}
                `}
                >
                <Zap className={`w-3 h-3 mb-0.5 ${energyLevel === level ? 'fill-current' : ''}`} />
                <span className="text-[9px] leading-tight w-full text-center font-bold">
                    {t(level)}
                </span>
                </button>
            ))}
            </div>
        </div>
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
              <h3 className="text-lg font-bold text-white font-cinzel">{t('orchestratorAccess')}</h3>
              <p className="text-xs text-gray-400 uppercase tracking-wider mt-1">{t('reviewProvisions')}</p>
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
                  placeholder={t('password')}
                />
              </div>
              
              <button 
                type="submit"
                className="w-full bg-gradient-to-r from-green-600 to-emerald-600 hover:from-green-500 hover:to-emerald-500 text-white font-bold py-2 rounded-lg text-sm uppercase tracking-widest shadow-lg shadow-green-900/20 transition-all active:scale-95"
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
                  <h3 className="text-xl font-bold text-white font-cinzel">{t('pendingProvisions')}</h3>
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
                      pendingProvisions.map((prov) => (
                          <div key={prov.id} className="bg-gray-900/80 border border-white/10 rounded-xl overflow-hidden">
                              <button 
                                onClick={() => handleExpandProvision(prov)}
                                className="w-full flex items-center justify-between p-4 hover:bg-white/5 transition-colors"
                              >
                                  <div className="flex items-center gap-3">
                                      <FileText className="w-5 h-5 text-yellow-500" />
                                      <div className="text-left">
                                          <p className="text-sm font-bold text-white">{t('scheduleUpdateRequest')}</p>
                                          <p className="text-xs text-gray-400">
                                            {t('requested')}: {prov.timestamp ? new Date(prov.timestamp.seconds * 1000).toLocaleString() : t('justNow')}
                                          </p>
                                      </div>
                                  </div>
                                  {expandedProvisionId === prov.id ? <X className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                              </button>

                              {expandedProvisionId === prov.id && (
                                  <div className="p-4 bg-black/40 border-t border-white/10">
                                      
                                      {/* DIFF VIEW */}
                                      <div className="mb-6">
                                        <ProvisionDiffView 
                                            currentEvents={events} 
                                            proposedEvents={editingProvisionData || prov.events}
                                            onEdit={handleEditProvisionEvent}
                                            onDelete={handleDeleteProvisionEvent}
                                            onAdd={handleAddProvisionEvent}
                                        />
                                      </div>
                                      
                                      <div className="flex gap-2">
                                          <button 
                                            onClick={() => approveProvision(prov.id)}
                                            className="flex-1 bg-green-600 hover:bg-green-500 text-white py-2 rounded-lg font-bold text-sm flex items-center justify-center gap-2"
                                          >
                                              <Check className="w-4 h-4" /> 
                                              {/* If data matches original, "Approve", else "Save & Approve" */}
                                              {JSON.stringify(editingProvisionData) === JSON.stringify(prov.events) ? t('approve') : t('saveAndApprove')}
                                          </button>
                                          <button 
                                            onClick={() => rejectProvision(prov.id)}
                                            className="flex-1 bg-red-900/50 hover:bg-red-900/80 text-red-200 py-2 rounded-lg font-bold text-sm flex items-center justify-center gap-2"
                                          >
                                              <X className="w-4 h-4" /> {t('decline')}
                                          </button>
                                      </div>
                                  </div>
                              )}
                          </div>
                      ))
                  )}
              </div>
          </div>
      )}

    </div>
  );
};

export default EventTracker;
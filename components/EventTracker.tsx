import React, { useState } from 'react';
import { EnergyLevel, EventItem } from '../types';
import { Calendar, Activity, ChevronRight, ChevronLeft, Zap, Edit2, Save, Trash2, Plus } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';

const initialEvents: EventItem[] = [
  { id: '1', title: 'Guests Arrival & Cocktails', time: '6:00 PM' },
  { id: '2', title: 'Grand Dinner Feast', time: '7:30 PM' },
  { id: '3', title: 'Santa\'s Secret Entrance', time: '10:00 PM' },
  { id: '4', title: 'Gift Exchange', time: '10:30 PM' },
  { id: '5', title: 'Midnight Cocoa', time: '12:00 AM' },
];

const EventTracker: React.FC = () => {
  const { t } = useLanguage();
  const [events, setEvents] = useState<EventItem[]>(initialEvents);
  const [currentEventIndex, setCurrentEventIndex] = useState(0);
  const [energyLevel, setEnergyLevel] = useState<EnergyLevel>(EnergyLevel.CALM);
  const [isEditing, setIsEditing] = useState(false);

  const currentEvent = events[currentEventIndex];
  const nextEvent = events[currentEventIndex + 1];

  const handleNextEvent = () => {
    if (currentEventIndex < events.length - 1) {
      setCurrentEventIndex(prev => prev + 1);
    }
  };

  const handlePrevEvent = () => {
    if (currentEventIndex > 0) {
      setCurrentEventIndex(prev => prev - 1);
    }
  };

  const handleUpdateEvent = (index: number, field: keyof EventItem, value: string) => {
    const newEvents = [...events];
    newEvents[index] = { ...newEvents[index], [field]: value };
    setEvents(newEvents);
  };

  const handleAddEvent = () => {
    const newEvent: EventItem = {
      id: Date.now().toString(),
      title: t('newEvent'),
      time: '12:00 PM'
    };
    setEvents([...events, newEvent]);
  };

  const handleDeleteEvent = (index: number) => {
    if (events.length <= 1) return;
    const newEvents = events.filter((_, i) => i !== index);
    setEvents(newEvents);
    if (currentEventIndex >= newEvents.length) {
      setCurrentEventIndex(newEvents.length - 1);
    }
  };

  const getEnergyColor = (level: EnergyLevel) => {
    switch (level) {
      case EnergyLevel.SLEEPY: return 'text-blue-300 bg-blue-500/20 border-blue-400/30';
      case EnergyLevel.CALM: return 'text-emerald-300 bg-emerald-500/20 border-emerald-400/30';
      case EnergyLevel.HAPPY: return 'text-yellow-300 bg-yellow-500/20 border-yellow-400/30';
      case EnergyLevel.EXCITED: return 'text-orange-300 bg-orange-500/20 border-orange-400/30';
      case EnergyLevel.CHAOTIC: return 'text-red-300 bg-red-500/20 border-red-400/30';
    }
  };

  return (
    <div className="bg-gradient-to-br from-green-950/80 to-green-900/80 backdrop-blur-xl border border-green-300/30 rounded-3xl p-6 shadow-2xl flex flex-col justify-between h-full relative overflow-hidden">
      
      {/* Header */}
      <div className="flex items-center justify-between gap-3 mb-6 border-b border-green-200/20 pb-4">
        <div className="flex items-center gap-3">
            <div className="bg-green-600/20 p-2 rounded-full border border-green-500/50">
            <Calendar className="text-green-300 w-6 h-6" />
            </div>
            <div>
            <h2 className="text-2xl font-bold text-white tracking-wide font-cinzel">{t('runOfShow')}</h2>
            <p className="text-green-200/60 text-xs uppercase tracking-wider">{t('timelineControl')}</p>
            </div>
        </div>
        <button 
            onClick={() => setIsEditing(!isEditing)}
            className="p-2 hover:bg-white/10 rounded-full transition-colors text-green-300"
        >
            {isEditing ? <Save className="w-5 h-5" /> : <Edit2 className="w-5 h-5" />}
        </button>
      </div>

      {isEditing ? (
        <div className="flex-1 overflow-y-auto pr-2 space-y-3 mb-4 custom-scrollbar">
            {events.map((evt, idx) => (
                <div key={evt.id} className="flex items-center gap-2 bg-black/20 p-2 rounded-lg border border-white/5">
                    <input 
                        value={evt.time}
                        onChange={(e) => handleUpdateEvent(idx, 'time', e.target.value)}
                        className="bg-transparent text-green-300 font-mono w-20 text-sm focus:outline-none border-b border-transparent focus:border-green-500"
                        placeholder="6:00 PM"
                    />
                    <input 
                        value={evt.title}
                        onChange={(e) => handleUpdateEvent(idx, 'title', e.target.value)}
                        className="bg-transparent text-white flex-1 text-sm focus:outline-none border-b border-transparent focus:border-green-500"
                    />
                    <button onClick={() => handleDeleteEvent(idx)} className="text-red-400 hover:text-red-300">
                        <Trash2 className="w-4 h-4" />
                    </button>
                </div>
            ))}
            <button onClick={handleAddEvent} className="w-full py-2 flex items-center justify-center gap-2 text-green-400 hover:bg-green-900/30 rounded-lg text-sm border border-dashed border-green-500/30">
                <Plus className="w-4 h-4" /> {t('addEvent')}
            </button>
        </div>
      ) : (
        /* Events Display */
        <div className="space-y-6 mb-8">
            <div className="relative pl-4 border-l-2 border-yellow-500/50">
            <span className="absolute -left-[9px] top-0 w-4 h-4 rounded-full bg-yellow-500 shadow-[0_0_10px_rgba(234,179,8,0.5)]"></span>
            <p className="text-xs text-yellow-500 uppercase font-bold tracking-widest mb-1">{t('nowPlaying')}</p>
            <h3 className="text-3xl font-christmas text-white">{currentEvent?.title || t('noEvents')}</h3>
            <p className="text-green-300/50 font-mono mt-1">{currentEvent?.time}</p>
            </div>

            {nextEvent && (
                <div className="relative pl-4 border-l-2 border-green-800/50">
                <span className="absolute -left-[7px] top-1 w-3 h-3 rounded-full bg-green-800"></span>
                <p className="text-xs text-green-500 uppercase font-bold tracking-widest mb-1">{t('upNext')}</p>
                <h3 className="text-xl font-christmas text-green-200/70">{nextEvent.title}</h3>
                <p className="text-green-300/30 font-mono mt-1">{nextEvent.time}</p>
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
              onClick={() => setEnergyLevel(level)}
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
        <p className="text-center text-xs text-white/30 mt-3 italic">
          {t('monitorFeeds')}
        </p>
      </div>

    </div>
  );
};

export default EventTracker;
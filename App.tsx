import React, { useState, useEffect } from 'react';
import Snowfall from './components/Snowfall';
import BilingualAnnouncer from './components/BilingualAnnouncer';
import DanceMusic from './components/DanceMusic';
import PAConsole from './components/PAConsole';
import HierarchyTerminal from './components/HierarchyTerminal';
import CameraMonitor from './components/CameraMonitor';
import AudienceSignals from './components/AudienceSignals';
import TheaterPlayer from './components/TheaterPlayer';
import { useLanguage } from './contexts/LanguageContext';
import { Globe } from 'lucide-react';

const App: React.FC = () => {
  const { language, setLanguage, t } = useLanguage();
  const [isAssistantMode, setIsAssistantMode] = useState(() => {
    const saved = localStorage.getItem('is_assistant_mode');
    return saved === 'true';
  });

  useEffect(() => {
    localStorage.setItem('is_assistant_mode', String(isAssistantMode));
  }, [isAssistantMode]);

  const toggleLanguage = () => {
    setLanguage(language === 'en' ? 'pt' : 'en');
  };

  return (
    <div className="min-h-screen text-white relative selection:bg-red-500/30 selection:text-white">
      {/* Dynamic Backgrounds */}
      <div className="fixed inset-0 bg-gradient-to-b from-[#0f0505] via-[#2a0a0a] to-[#0f0505] z-[-2]"></div>
      
      {/* Decorative Lights / Glows */}
      <div className="fixed top-0 left-1/4 w-[500px] h-[500px] bg-red-600/10 rounded-full blur-[100px] z-[-1]"></div>
      <div className="fixed bottom-0 right-1/4 w-[500px] h-[500px] bg-green-600/10 rounded-full blur-[100px] z-[-1]"></div>

      <Snowfall />

      <div className={`relative container mx-auto px-4 py-8 lg:py-12 ${isAssistantMode ? 'h-screen overflow-hidden' : ''}`}>
        {/* Header - Hidden in Assistant Mode */}
        {!isAssistantMode && (
          <header className="mb-12 text-center relative">
            <div className="inline-block relative">
              <div>
                <h1 className="text-4xl md:text-6xl font-cinzel font-black tracking-wider drop-shadow-[0_2px_10px_rgba(234,179,8,0.5)]">
                  <span className="text-transparent bg-clip-text bg-gradient-to-r from-yellow-200 via-yellow-400 to-yellow-200">
                    {t('appTitle')}
                  </span>
                </h1>
              </div>
            </div>
            <p className="text-red-200/60 font-lato mt-4 tracking-[0.2em] text-sm uppercase">{t('appSubtitle')}</p>
            <div className="h-px w-32 bg-gradient-to-r from-transparent via-yellow-500/50 to-transparent mx-auto mt-6"></div>
          </header>
        )}

        {/* Bento Grid Layout */}
        <div className={`grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 lg:gap-8 max-w-7xl mx-auto ${isAssistantMode ? 'h-full block' : ''}`}>
          
          {/* Dedicated manual theater music controls; original dashboard remains unchanged. */}
          {!isAssistantMode && (
            <div className="md:col-span-2 lg:col-span-3">
              <TheaterPlayer />
            </div>
          )}

          {/* Main Live Feed Feature */}
          <div className={`${isAssistantMode ? 'fixed inset-0 z-50 p-0 m-0' : 'lg:col-span-1 h-full'}`}>
             <BilingualAnnouncer 
                isAssistantMode={isAssistantMode} 
                onToggleAssistantMode={() => setIsAssistantMode(!isAssistantMode)} 
             />
          </div>

          {/* Other Components - Hidden in Assistant Mode */}
          {!isAssistantMode && (
            <>
              {/* Dance music — independent, manually cued songs */}
              <div className="lg:col-span-1 h-full">
                <DanceMusic />
              </div>

              {/* PA microphone and recorded announcement */}
              <div className="lg:col-span-1 h-full">
                <PAConsole />
              </div>

              {/* Camera Monitor - Spans Full Width */}
              <CameraMonitor />

              {/* NEW: Audience Signals */}
              <div className="md:col-span-2 lg:col-span-3">
                <AudienceSignals />
              </div>

              {/* Hierarchy Terminal */}
              <div className="md:col-span-2 lg:col-span-3">
                <HierarchyTerminal />
              </div>
            </>
          )}
        </div>

        {/* Footer - Hidden in Assistant Mode */}
        {!isAssistantMode && (
          <footer className="mt-16 text-center text-white/20 text-xs font-mono">
            <p>{t('footerDesign')}</p>
            <p>{t('footerCopy')}</p>
          </footer>
        )}
      </div>

      {/* Language Toggle Fixed Bottom Right */}
      <button
        onClick={toggleLanguage}
        className="fixed bottom-6 right-6 z-[60] flex items-center gap-2 px-4 py-3 bg-black/80 backdrop-blur-xl border border-white/10 rounded-full shadow-2xl hover:bg-white/10 hover:border-white/20 transition-all group"
      >
        <Globe className={`w-5 h-5 ${language === 'pt' ? 'text-green-400' : 'text-blue-400'}`} />
        <span className="font-bold font-mono text-sm">
            {language === 'en' ? 'EN' : 'PT'}
        </span>
        <div className="w-px h-4 bg-white/20 mx-1"></div>
        <img 
            src={language === 'en' 
                ? "https://upload.wikimedia.org/wikipedia/en/a/a4/Flag_of_the_United_States.svg" 
                : "https://upload.wikimedia.org/wikipedia/commons/5/5c/Flag_of_Portugal.svg"
            } 
            alt="Flag"
            className="w-6 h-4 rounded-sm object-cover opacity-80 group-hover:opacity-100 transition-opacity"
        />
      </button>

    </div>
  );
};

export default App;
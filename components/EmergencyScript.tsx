import React, { useState } from 'react';
import { generateQuickActivity } from '../services/geminiService';
import { Lightbulb, Sparkles, Copy, Check } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';

const EmergencyScript: React.FC = () => {
  const { t } = useLanguage();
  const [situation, setSituation] = useState('');
  const [generatedIdea, setGeneratedIdea] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [copied, setCopied] = useState(false);

  const handleGenerate = async () => {
    if (!situation) return;
    setIsGenerating(true);
    const idea = await generateQuickActivity(situation);
    setGeneratedIdea(idea);
    setIsGenerating(false);
  };

  const copyToClipboard = () => {
    navigator.clipboard.writeText(generatedIdea);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="bg-gradient-to-br from-neutral-900/90 to-neutral-800/90 backdrop-blur-xl border border-yellow-500/30 rounded-3xl p-6 shadow-2xl col-span-1 md:col-span-2 lg:col-span-1">
      
      <div className="flex items-center gap-3 mb-6 border-b border-yellow-500/20 pb-4">
        <div className="bg-yellow-600/20 p-2 rounded-full border border-yellow-500/50">
          <Lightbulb className="text-yellow-400 w-6 h-6" />
        </div>
        <div>
          <h2 className="text-2xl font-bold text-white tracking-wide font-cinzel">{t('eventRescue')}</h2>
          <p className="text-yellow-300/60 text-xs uppercase tracking-wider">{t('miniAssistant')}</p>
        </div>
      </div>

      <div className="space-y-4">
        <div>
          <label className="text-xs text-neutral-400 uppercase font-bold mb-1 block">{t('helpQuestion')}</label>
          <div className="flex gap-2">
            <input
              type="text"
              value={situation}
              onChange={(e) => setSituation(e.target.value)}
              placeholder={t('placeholderSituation')}
              className="flex-1 bg-black/40 text-white placeholder-neutral-500 border border-white/10 rounded-xl px-4 py-3 focus:outline-none focus:border-yellow-500/50 font-lato"
            />
            <button
              onClick={handleGenerate}
              disabled={isGenerating || !situation}
              className="bg-gradient-to-br from-yellow-700 to-yellow-600 hover:from-yellow-600 hover:to-yellow-500 text-white p-3 rounded-xl disabled:opacity-50 transition-all border border-yellow-500 shadow-lg shadow-yellow-900/50"
            >
              <Sparkles className={`w-5 h-5 ${isGenerating ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {generatedIdea && (
          <div className="relative group animate-fade-in-up">
            <div className="bg-gradient-to-r from-yellow-950/30 to-black/30 p-4 rounded-xl border border-yellow-500/20 min-h-[100px]">
              <p className="text-yellow-100 font-lato text-lg leading-relaxed"><span className="text-yellow-500 font-bold mr-2">{t('tip')}</span>{generatedIdea}</p>
            </div>
            <button
              onClick={copyToClipboard}
              className="absolute top-2 right-2 p-2 bg-black/60 rounded-lg text-white/50 hover:text-white transition-colors opacity-0 group-hover:opacity-100"
            >
              {copied ? <Check className="w-4 h-4 text-green-400" /> : <Copy className="w-4 h-4" />}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default EmergencyScript;
export enum EnergyLevel {
  SLEEPY = "Sleepy",
  CALM = "Calm",
  HAPPY = "Happy",
  EXCITED = "Excited",
  CHAOTIC = "Chaotic"
}

export interface EventItem {
  id: string;
  title: string;
  titlePt?: string; // Portuguese translation
  time?: string;
  order?: number;
}

export interface ScriptSuggestion {
  original: string;
  suggestion: string;
}

export interface TranslationResult {
  englishText: string;
  portugueseText: string;
  englishAudio: ArrayBuffer | null;
  portugueseAudio: ArrayBuffer | null;
}
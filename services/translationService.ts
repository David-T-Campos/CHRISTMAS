import { GoogleGenAI } from "@google/genai";

const API_KEY = process.env.API_KEY || '';

export const translateToPortuguese = async (text: string): Promise<string> => {
  if (!text || !text.trim()) return '';
  
  // If no API key is available, return original text without modification
  // Do NOT append (PT) as it breaks the UI experience
  if (!API_KEY) {
    console.warn("No API Key found for translation");
    return text; 
  }

  try {
    const ai = new GoogleGenAI({ apiKey: API_KEY });
    
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: `You are a professional translator for a formal event schedule. 
      Translate the following event title from English to European Portuguese.
      
      Rules:
      1. Return ONLY the translated text.
      2. Do NOT add explanations, quotes, or language tags like (PT).
      3. If the text is a name or specific term that shouldn't change, keep it.
      
      Text to translate: "${text}"`,
    });

    const translatedText = response.text?.trim();
    return translatedText || text;
  } catch (error) {
    console.error("Translation failed:", error);
    return text; // Fallback to original text on error
  }
};
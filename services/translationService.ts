import { GoogleGenAI } from "@google/genai";

const API_KEY = process.env.API_KEY || '';

export const translateToPortuguese = async (text: string): Promise<string> => {
  if (!text || !text.trim()) return '';
  
  // If no API key is available (dev mode), return mock or original
  if (!API_KEY) {
    console.warn("No API Key found for translation");
    return text + " (PT)"; 
  }

  try {
    const ai = new GoogleGenAI({ apiKey: API_KEY });
    
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: `Translate the following event title from English to Portuguese (PORTUGAL). Do not put PT next to the translated tet or antyhing like that. Keep it concise and suitable for a formal event schedule. Return ONLY the translated text, no quotes or explanations.\n\nText: "${text}"`,
    });

    const translatedText = response.text?.trim();
    return translatedText || text;
  } catch (error) {
    console.error("Translation failed:", error);
    return text; // Fallback to original text on error
  }
};
import { GoogleGenAI } from "@google/genai";

export const translateToPortuguese = async (text: string): Promise<string> => {
  if (!text || !text.trim()) return '';
  
  // The API key must be obtained exclusively from the environment variable process.env.API_KEY.
  const apiKey = process.env.API_KEY;
  if (!apiKey) {
    console.warn("No API Key found for translation");
    return text; 
  }

  try {
    const ai = new GoogleGenAI({ apiKey });
    
    // For Basic Text Tasks like translation, use 'gemini-3-flash-preview'.
    const response = await ai.models.generateContent({
      model: 'gemini-3-flash-preview',
      contents: `You are a professional translator for a formal event schedule. 
      Translate the following event title from English to European Portuguese.
      
      Rules:
      1. Return ONLY the translated text.
      2. Do NOT add explanations, quotes, or language tags like (PT).
      3. If the text is a name or specific term that shouldn't change, keep it.
      
      Text to translate: "${text}"`,
    });

    // Access the .text property directly as per SDK guidelines.
    const translatedText = response.text?.trim();
    return translatedText || text;
  } catch (error) {
    console.error("Translation failed:", error);
    return text; // Fallback to original text on error
  }
};
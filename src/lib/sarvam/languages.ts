/** Languages supported by both Saaras v4 and Bulbul (the 11 Bulbul codes). */
export const LANGUAGES = {
  "hi-IN": "Hindi",
  "en-IN": "English",
  "bn-IN": "Bengali",
  "gu-IN": "Gujarati",
  "kn-IN": "Kannada",
  "ml-IN": "Malayalam",
  "mr-IN": "Marathi",
  "od-IN": "Odia",
  "pa-IN": "Punjabi",
  "ta-IN": "Tamil",
  "te-IN": "Telugu",
} as const;

export type LanguageCode = keyof typeof LANGUAGES;

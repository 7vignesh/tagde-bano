import type { LanguageCode } from "@/lib/sarvam/languages";
import type { Plan } from "@/lib/habit/plans";

// Chest day, switch to back, form, banter and rest-day recovery.
const lines: Record<LanguageCode, readonly [string, string, string, string, string]> = {
  "en-IN": [
    "It's chest day",
    "Back instead?",
    "Any form tips?",
    "Tell me a gym joke",
    "How should I recover today?",
  ],
  "hi-IN": [
    "आज चेस्ट डे है",
    "उसकी जगह बैक करूँ?",
    "सही फॉर्म कैसे रखूँ?",
    "जिम का कोई जोक सुनाओ",
    "आज रिकवरी कैसे करूँ?",
  ],
  "bn-IN": [
    "আজ চেস্ট ডে",
    "তার বদলে ব্যাক করব?",
    "সঠিক ফর্ম কীভাবে রাখব?",
    "একটা জিমের জোক বলো",
    "আজ কীভাবে রিকভার করব?",
  ],
  "gu-IN": [
    "આજે ચેસ્ટ ડે છે",
    "એના બદલે બૅક કરું?",
    "સાચી ફોર્મ કેવી રીતે રાખું?",
    "જિમની એક મજાક કહો",
    "આજે રિકવરી કેવી રીતે કરું?",
  ],
  "kn-IN": [
    "ಇವತ್ತು ಚೆಸ್ಟ್ ಡೇ",
    "ಅದರ ಬದಲು ಬೆನ್ನು ಮಾಡಲಾ?",
    "ಸರಿಯಾದ ಫಾರ್ಮ್ ಹೇಗೆ ಇಡಲಿ?",
    "ಒಂದು ಜಿಮ್ ಜೋಕ್ ಹೇಳು",
    "ಇವತ್ತು ಚೇತರಿಸಿಕೊಳ್ಳೋದು ಹೇಗೆ?",
  ],
  "ml-IN": [
    "ഇന്ന് ചെസ്റ്റ് ഡേയാണ്",
    "പകരം ബാക്ക് ചെയ്യട്ടെ?",
    "ശരിയായ ഫോം എങ്ങനെ പാലിക്കാം?",
    "ഒരു ജിം തമാശ പറയൂ",
    "ഇന്ന് എങ്ങനെ റിക്കവർ ചെയ്യാം?",
  ],
  "mr-IN": [
    "आज चेस्ट डे आहे",
    "त्याऐवजी बॅक करू?",
    "योग्य फॉर्म कसा ठेवू?",
    "जिमचा एक जोक सांग",
    "आज रिकव्हरी कशी करू?",
  ],
  "od-IN": [
    "ଆଜି ଚେଷ୍ଟ ଡେ",
    "ତା ବଦଳରେ ବ୍ୟାକ୍ କରିବି କି?",
    "ଠିକ୍ ଫର୍ମ କେମିତି ରଖିବି?",
    "ଜିମ୍‌ର ଗୋଟେ ଜୋକ୍ କୁହ",
    "ଆଜି କେମିତି ରିକଭରି କରିବି?",
  ],
  "pa-IN": [
    "ਅੱਜ ਚੈਸਟ ਡੇ ਹੈ",
    "ਉਸ ਦੀ ਥਾਂ ਬੈਕ ਕਰਾਂ?",
    "ਸਹੀ ਫਾਰਮ ਕਿਵੇਂ ਰੱਖਾਂ?",
    "ਜਿਮ ਦਾ ਕੋਈ ਜੋਕ ਸੁਣਾ",
    "ਅੱਜ ਰਿਕਵਰੀ ਕਿਵੇਂ ਕਰਾਂ?",
  ],
  "ta-IN": [
    "இன்னைக்கு செஸ்ட் டே",
    "அதுக்குப் பதிலா பேக் பண்ணலாமா?",
    "சரியான ஃபார்ம் எப்படி வைக்கலாம்?",
    "ஒரு ஜிம் ஜோக் சொல்லு",
    "இன்று எப்படி ரிக்கவர் ஆகலாம்?",
  ],
  "te-IN": [
    "ఈరోజు చెస్ట్ డే",
    "దానికి బదులు బ్యాక్ చేయనా?",
    "సరైన ఫామ్ ఎలా ఉంచాలి?",
    "ఒక జిమ్ జోక్ చెప్పు",
    "ఈరోజు ఎలా రికవర్ అవ్వాలి?",
  ],
};

const chestTopic = /\bchest\b|चेस्ट|চেস্ট|ચેસ્ટ|ಚೆಸ್ಟ್|ചെസ്റ്റ്|ଚେଷ୍ଟ|ਚੈਸਟ|செஸ்ட்|చెస్ట్/i;

export function isChestToBackSwitch(language: LanguageCode, previous: string, latest: string) {
  const [chest, back] = lines[language];
  const before = previous.normalize("NFKC").trim().toLowerCase();
  const after = latest.normalize("NFKC").trim().toLowerCase();
  // Positive matches for common spoken Hindi and English plans. Symptoms and
  // comparisons are left to the main prompt, which has the full conversation.
  const chestPlan =
    /\b(?:it's chest day|chest day today|(?:let's (?:do|train)|i'm training) chest)\b|(?:\bchest\b|चेस्ट|चैस्ट)\s+(?:मारेंगे|करेंगे|करते हैं|डे है|maarenge|marenge|karenge)/i;
  const backSwitch =
    /^(?:(?:actually|अच्छा|वैसे|नहीं)[,\s]+)?(?:आज|aaj)?\s*(?:back|बैक)\s+(?:करते हैं|करेंगे|मारेंगे|करूँ|करूं|karte hain|karenge|instead\b)|^(?:(?:actually|okay)[,\s]+)?(?:let's (?:do|train) back|switch to back)\b/i;
  return (
    (before === chest.toLowerCase() || chestPlan.test(before)) &&
    (after === back.toLowerCase() || backSwitch.test(after))
  );
}

export function conversationStarters(language: LanguageCode, heard?: string, plan?: Plan | null) {
  const [chest, back, form, joke, recovery] = lines[language];
  const topic = heard ?? (plan?.kind === "workout" ? plan.focus : "");
  if (topic && chestTopic.test(topic)) return [back, form, joke];
  return [plan?.kind === "rest" ? recovery : chest, form, joke];
}

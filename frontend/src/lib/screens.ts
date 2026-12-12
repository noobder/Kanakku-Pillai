// "Show me the notes", "I want to see sales data", "உதாரக் கணக்கைக் காட்டு": the screen that answers it.
// Used besides the AI, so asking to see something always moves to that screen.

const SEE = /\b(show|see|display|view|open|look at|take me to|go to)\b|दिखा|देख|खोल|காட்டு|காண்பி|பார்க்க|திற/i;

const TOPICS: [RegExp, string][] = [
  [/\bnotes?\b|\bmessages? from\b|नोट|குறிப்பு/i, "notes"],
  [/analys|\bboard\b|planning|\bcharts?\b|\bgraphs?\b|trend|बोर्ड|विश्लेषण|चार्ट|பகுப்பாய்வு|பலகை|வரைபட/i, "board"],
  [/dashboard|overview|डैशबोर्ड|டாஷ்போர்டு/i, "dashboard"],
  [/\bsales?\b|\bsold\b|\baccounts\b|hisa+b|बिक्री|हिसाब|விற்பனை/i, "hisaab"],
  [/\bcredit\b|udh?aa?r|\bdues\b|khata|customers? list|उधार|ग्राहक|கடன்|பாக்கி|வாடிக்கையாளர்/i, "udhaar"],
  [/\bstock\b|\bproducts?\b|\binventory\b|सामान|स्टॉक|பொருள்|இருப்பு/i, "stock"],
  [/\b(?:restock|supplier|purchase) orders?\b|\borders? page\b|\bsuppliers?\b|ऑर्डर|ஆர்டர்/i, "order"],
  [/\bsettings\b|सेटिंग|அமைப்பு/i, "shabd"],
];

export function screenFor(text: string): string | null {
  if (!SEE.test(text)) return null;
  for (const [pattern, page] of TOPICS) if (pattern.test(text)) return page;
  return null;
}

// What the board's screen shows right now, so "pin this" knows what "this" is.
let onScreen: import("./api").View | undefined;
export const currentScreen = () => onScreen;
export const setCurrentScreen = (view?: import("./api").View) => void (onScreen = view);

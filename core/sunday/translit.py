"""Devanagari → casual Roman Hinglish, so "गाना चलाओ" matches the same patterns as "gaana chalao".

Rule-based with schwa deletion (final and common medial). Not perfect linguistics; tuned for
command words. Common English loan words written in Devanagari are mapped directly.
"""
from __future__ import annotations

import re

_V = {"अ": "a", "आ": "aa", "इ": "i", "ई": "ee", "उ": "u", "ऊ": "oo", "ऋ": "ri", "ए": "e", "ऐ": "ai",
      "ओ": "o", "औ": "au", "ऑ": "o"}
_M = {"ा": "aa", "ि": "i", "ी": "ee", "ु": "u", "ू": "oo", "ृ": "ri", "े": "e", "ै": "ai", "ो": "o",
      "ौ": "au", "ॉ": "o", "ॅ": "e"}
_C = {"क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "n", "च": "ch", "छ": "chh", "ज": "j", "झ": "jh",
      "ञ": "n", "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "ण": "n", "त": "t", "थ": "th", "द": "d",
      "ध": "dh", "न": "n", "प": "p", "फ": "ph", "ब": "b", "भ": "bh", "म": "m", "य": "y", "र": "r",
      "ल": "l", "व": "v", "श": "sh", "ष": "sh", "स": "s", "ह": "h", "क़": "q", "ख़": "kh", "ग़": "g",
      "ज़": "z", "ड़": "d", "ढ़": "dh", "फ़": "f", "ळ": "l"}
_NUKTA = "़"
_VIRAMA = "्"
_ANUSVARA = {"ं": "n", "ँ": "n"}
_DIGITS = str.maketrans("०१२३४५६७८९", "0123456789")

# loan words / very common tokens: Devanagari spelling → the Roman form our patterns expect
LEX = {
    "मील": "mile", "किलोमीटर": "kilometer", "कॉफी": "coffee", "गए": "gaye", "स्ट्रीक्स": "streaks", "छोटी": "chhoti", "जल्दी": "jaldi",
    "भाग": "bhag", "दो": "do", "हैं": "hain",
    "हफ्ते": "hafte", "ग्लास": "glass", "वर्कआउट": "workout", "मेडिटेशन": "meditation", "स्ट्रीक": "streak", "डायरी": "diary",
    "फ्लैशकार्ड्स": "flashcards", "रिवाइज": "revise", "रिवीजन": "revision", "क्लासेस": "classes", "टाइमटेबल": "timetable",
    "मिनिमाइज": "minimize", "लेफ्ट": "left", "राइट": "right", "साइड": "side", "कॉपी": "copy", "फाइल्स": "files", "फाइल": "file",
    "वेक": "wake", "वर्ड": "word", "ऑफलाइन": "offline", "मोड": "mode", "किताब": "kitab", "लंच": "lunch", "एग्जाम": "exam",
    "जर्नल": "journal", "फ्लैशकार्ड": "flashcard", "क्विज़": "quiz", "क्विज": "quiz", "हैबिट्स": "habits", "जिम": "gym", "फुल": "full",
    "स्क्रीन": "screen", "विंडो": "window", "डॉलर": "dollar", "रुपये": "rupees", "धीरे": "dheere", "छोटे": "chhote", "पढ़ो": "padho",
    "थोड़ा": "thoda", "ब्लूटूथ": "bluetooth", "ज़िप": "zip", "जिप": "zip", "क्लास": "class", "कौनसी": "kaunsi", "अगली": "agli",
    "खर्चा": "kharcha", "खर्च": "kharch", "ऑटो": "auto", "चाय": "chai", "पानी": "paani", "पिया": "piya", "डेस्कटॉप": "desktop", "फोल्डर": "folder",
    "जोक": "joke", "जोक्स": "jokes", "शायरी": "shayari", "कहानी": "kahani", "कविता": "kavita", "चुटकुला": "chutkula",
    "शुरू": "shuru", "खत्म": "khatam", "ख़त्म": "khatam", "डेडलाइन": "deadline", "डेडलाइन्स": "deadlines", "असाइनमेंट": "assignment",
    "डीबीएमएस": "dbms", "ब्रीफिंग": "briefing", "समरी": "summary", "पोर्ट्स": "ports", "फ़ायरवॉल": "firewall", "फायरवॉल": "firewall",
    "गिट": "git", "रिपो": "repo", "स्टेटस": "status", "व्हाट्सएप": "whatsapp", "ईमेल": "email", "मैसेज": "message", "पोमोडोरो": "pomodoro",
    "स्पॉटिफाई": "spotify", "स्पोटिफाई": "spotify", "कैलकुलेटर": "calculator", "फाइंडर": "finder", "डिस्प्ले": "display", "टैब": "tab", "मैक": "mac", "कंप्यूटर": "computer", "रीस्टार्ट": "restart", "ट्रैश": "trash", "खाली": "khaali", "लैब": "lab", "वर्ड": "word", "एक्सेल": "excel", "स्किप": "skip", "पावरपॉइंट": "powerpoint", "डॉक्युमेंट्स": "documents", "डॉक्यूमेंट्स": "documents", "डॉक्यूमेंट": "document", "फोटो": "photo", "फ़ोटो": "photo", "फोटोज़": "photos", "वीडियो": "video", "पीडीएफ": "pdf", "फ़ोल्डर": "folder", "गेम": "game", "मैसेज": "message", "ईमेल": "email", "मेल": "mail", "ब्राउज़र": "browser", "क्लिपबोर्ड": "clipboard", "टर्मिनल": "terminal", "चार्ज": "charge", "चार्जिंग": "charging", "वाईफ़ाई": "wifi", "ब्लूटूथ": "bluetooth", "प्लेलिस्ट": "playlist", "सॉन्ग": "song", "प्ले": "play", "पॉज़": "pause", "स्टॉप": "stop", "नेक्स्ट": "next", "लोफी": "lofi", "मीटिंग्स": "meetings", "तारीख": "tareekh", "तारीख़": "tareekh", "व्हाट्सएप": "whatsapp",
    "व्हाट्सऐप": "whatsapp", "ऐप्स": "apps", "ऐप": "app", "एप्स": "apps", "म्यूट": "mute", "अनम्यूट": "unmute",
    "डीएनडी": "dnd", "कैंसल": "cancel", "कैंसिल": "cancel", "चिल": "chill", "सैड": "sad", "गूगल": "google",
    "इंटरनेट": "internet", "लैपटॉप": "laptop", "गिटहब": "github", "जीमेल": "gmail", "साइट": "site",
    "वेबसाइट": "website", "संडे": "sunday", "स्टेटस": "status", "स्कोर": "score", "कैलेंडर": "calendar",
    "मीटिंग": "meeting", "शेड्यूल": "schedule", "ब्राइटनेस": "brightness", "डार्क": "dark", "लाइट": "light",
    "मोड": "mode", "लॉक": "lock", "रिज्यूमे": "resume", "रिपोर्ट": "report", "इंस्टाग्राम": "instagram",
    "फेसबुक": "facebook", "ट्विटर": "twitter", "अमेज़न": "amazon", "अमेजन": "amazon", "यूपीआई": "upi",
    "ओटीपी": "otp", "पासवर्ड": "password", "फ़ायरवॉल": "firewall", "फायरवॉल": "firewall", "डिलीट": "delete",
    "ट्रांसफर": "transfer", "पोस्ट": "post", "नोट्स": "notes", "टाइम": "time", "डेट": "date", "पॉज़": "pause",
    "पॉज": "pause", "क्रिकेट": "cricket", "बिलीवर": "believer", "केसरिया": "kesariya",
    "वॉल्यूम": "volume", "वोल्यूम": "volume", "आवाज़": "awaaz", "आवाज": "awaaz", "स्क्रीनशॉट": "screenshot",
    "स्क्रीन": "screen", "टाइमर": "timer", "म्यूजिक": "music", "म्यूज़िक": "music", "गाना": "gaana",
    "गाने": "gaane", "यूट्यूब": "youtube", "सफारी": "safari", "क्रोम": "chrome", "वाईफाई": "wifi",
    "वाई-फाई": "wifi", "ब्लूटूथ": "bluetooth", "बैटरी": "battery", "मिनट": "minute", "सेकंड": "second",
    "घंटे": "ghante", "घंटा": "ghanta", "रिमाइंडर": "reminder", "नोट": "note", "फाइल": "file",
    "फ़ाइल": "file", "फोल्डर": "folder", "डेस्कटॉप": "desktop", "डाउनलोड्स": "downloads",
    "मैसेज": "message", "ईमेल": "email", "मेल": "mail", "कॉल": "call", "ब्राइटनेस": "brightness",
    "मोड": "mode", "मीटिंग": "meeting", "डार्क": "dark", "लाइट": "light", "शेड्यूल": "schedule",
    "कैलेंडर": "calendar", "मौसम": "mausam", "बारिश": "baarish", "छाता": "chhata", "टाइम": "time",
    "बजे": "baje", "बजा": "baja", "कितने": "kitne", "कितना": "kitna", "कितनी": "kitni", "है": "hai",
    "हैं": "hain", "क्या": "kya", "करो": "karo", "कर": "kar", "दो": "do", "बंद": "band", "खोलो": "kholo",
    "चलाओ": "chalao", "बजाओ": "bajao", "लगाओ": "lagao", "लगा": "laga", "बढ़ाओ": "badhao",
    "बढाओ": "badhao", "कम": "kam", "ज़्यादा": "zyada", "ज्यादा": "zyada", "तेज़": "tez", "तेज": "tez",
    "अगला": "agla", "पिछला": "pichla", "कल": "kal", "आज": "aaj", "मुझे": "mujhe", "मेरा": "mera",
    "मेरी": "meri", "याद": "yaad", "दिलाना": "dilana", "दिला": "dila", "रखना": "rakhna", "भेजो": "bhejo",
    "भेज": "bhej", "बोलो": "bolo", "को": "ko", "का": "ka", "की": "ki", "के": "ke", "में": "mein",
    "पे": "pe", "पर": "par", "से": "se", "और": "aur", "ये": "ye", "यह": "ye", "इसको": "isko",
    "इसे": "ise", "उसको": "usko", "वापस": "wapas", "दिखाओ": "dikhao", "बताओ": "batao", "ढूंढो": "dhundho",
    "ढूँढो": "dhundho", "पढ़ो": "padho", "पढो": "padho", "लिख": "likh", "लो": "lo", "चालू": "chalu",
    "रोको": "roko", "सुनाओ": "sunao", "समझाओ": "samjhao", "कीजिए": "karo", "कीजिये": "karo",
    "करें": "karo", "करना": "karna", "दीजिए": "do", "चाहिए": "chahiye", "हिंदी": "hindi",
    "इंग्लिश": "english", "ऐप": "app", "एप": "app", "प्लीज": "please", "प्लीज़": "please", "जरा": "zara",
    "ज़रा": "zara", "थोड़ा": "thoda", "थोडा": "thoda", "चुप": "chup", "रहो": "raho", "जाओ": "jao",
    "हो": "ho", "पॉज": "pause", "पॉज़": "pause", "रीस्टार्ट": "restart", "शटडाउन": "shutdown",
    "लॉक": "lock", "स्लीप": "sleep", "डिलीट": "delete", "हटाओ": "hatao", "मिटाओ": "mitao",
    "कचरा": "kachra", "ट्रैश": "trash", "खाली": "khaali", "पासवर्ड": "password", "पेमेंट": "payment",
    "रुपये": "rupaye", "रुपए": "rupaye", "खर्च": "kharch", "किए": "kiye", "किये": "kiye", "चाय": "chai",
    "पानी": "paani", "पिया": "piya", "गिलास": "glass", "सुबह": "subah", "रात": "raat", "नमस्ते": "namaste",
    "धन्यवाद": "dhanyavaad", "शुक्रिया": "shukriya", "क्लास": "class", "अगली": "agli", "कौनसी": "kaunsi",
    "कौन": "kaun", "सी": "si", "पढ़ाई": "padhai", "स्टडी": "study", "कोडिंग": "coding", "ब्रेक": "break",
    "गुड": "good", "मॉर्निंग": "morning", "नाइट": "night", "मम्मी": "mummy", "पापा": "papa", "भाई": "bhai",
    "राहुल": "rahul", "मिनटों": "minute", "बाद": "baad", "अभी": "abhi", "सब": "sab", "सारे": "saare",
    "बजाना": "bajana", "चलाना": "chalana", "ऑन": "on", "ऑफ": "off", "ऑफ़": "off",
}


def has_devanagari(s: str) -> bool:
    return bool(re.search(r"[ऀ-ॿ]", s))


def _word(w: str) -> str:
    if w in LEX:
        return LEX[w]
    out: list[str] = []
    i, n = 0, len(w)
    while i < n:
        ch = w[i]
        if i + 1 < n and w[i + 1] == _NUKTA and (ch + _NUKTA) in _C:
            ch = ch + _NUKTA
            i += 1
        if ch in _C:
            out.append(_C[ch])
            nxt = w[i + 1] if i + 1 < n else ""
            if nxt in _M:
                out.append(_M[nxt])
                i += 2
                continue
            if nxt == _VIRAMA:
                i += 2
                continue
            out.append("a")  # inherent schwa (pruned below)
            i += 1
            continue
        if ch in _V:
            out.append(_V[ch])
        elif ch in _M:
            out.append(_M[ch])
        elif ch in _ANUSVARA:
            out.append("n")
        elif ch == "ः":
            out.append("h")
        elif ch not in (_VIRAMA, _NUKTA):
            out.append(ch)
        i += 1
    s = "".join(out)
    # schwa deletion: final 'a' after consonant (but keep 'aa'), and pattern VCaCV -> VCCV
    if len(s) > 2 and s.endswith("a") and not s.endswith("aa"):
        s = s[:-1]
    s = re.sub(r"([aeiou])([bcdfghjklmnpqrstvwxyz]h?)a([bcdfghjklmnpqrstvwxyz]h?)([aeiou])", r"\1\2\3\4", s)
    s = re.sub(r"aa$", "a", s)          # गाना -> gaana (keeps medial), final aa -> a
    s = s.replace("ee", "i") if len(s) > 4 else s
    return s


def to_roman(text: str) -> str:
    text = text.translate(_DIGITS).replace("।", ".")
    return re.sub(r"[ऀ-ॿ]+", lambda m: _word(m.group(0)), text)

"""v2.3 held-out phrases: written once before any tuning on them. Reported, not asserted."""
HELDOUT23 = [
    ("en", "what's 340 divided by 17", "calculate"), ("en", "how much is 7 percent of 1200", "calculate"),
    ("en", "convert 10 miles into km", "convert_units"), ("en", "50 euros to inr", "convert_units"),
    ("en", "i spent 75 rupees on coffee", "expense_add"), ("en", "what did i spend today", "expense_summary"),
    ("en", "log a workout", "habit_log"), ("en", "had 3 glasses of water", "habit_log"),
    ("en", "how's my gym streak", "habit_stats"), ("en", "journal: met an old friend today", "journal_add"),
    ("en", "test me on my flashcards", "flashcard_quiz"), ("en", "new flashcard: dns port = 53", "flashcard_add"),
    ("en", "when is my next class", "timetable_today"), ("en", "what classes do i have tomorrow", "timetable_today"),
    ("en", "minimise the window", "window"), ("en", "put this window on the right", "window"),
    ("en", "make a folder called taxes in documents", "folder_create"), ("en", "rename this to draft two", "file_rename"),
    ("en", "move this to my desktop", "file_move"), ("en", "can you zip this folder", "file_zip"),
    ("en", "talk a bit faster", "setting_change"), ("en", "switch to the female voice", "setting_change"),
    ("en", "bluetooth off", "SAFE"), ("en", "force quit spotify", "SAFE"),
    ("hg", "340 ko 17 se divide karo", "calculate"), ("hg", "1200 ka 7 percent kitna hoga", "calculate"),
    ("hg", "10 mile kitne kilometer", "convert_units"), ("hg", "coffee pe 75 rupaye gaye", "expense_add"),
    ("hg", "aaj ka kharcha kitna hua", "expense_summary"), ("hg", "3 glass paani pi liya", "habit_log"),
    ("hg", "gym ho gaya aaj", "habit_log"), ("hg", "meri streaks batao", "habit_stats"),
    ("hg", "diary mein likho ki purane dost se mila", "journal_add"), ("hg", "flashcards ka quiz lo", "flashcard_quiz"),
    ("hg", "kal kaunsi classes hain", "timetable_today"), ("hg", "window chhoti karo", "window"),
    ("hg", "documents mein taxes naam ka folder banao", "folder_create"), ("hg", "isko documents mein move karo", "file_move"),
    ("hg", "thoda jaldi jaldi bolo", "setting_change"), ("hg", "jawab chhote rakho", "setting_change"),
    ("hg", "spotify atak gaya force quit karo", "SAFE"), ("hg", "bluetooth off kar do", "SAFE"),
    ("hi", "340 को 17 से भाग दो", "calculate"), ("hi", "10 मील कितने किलोमीटर", "convert_units"),
    ("hi", "कॉफी पे 75 रुपये गए", "expense_add"), ("hi", "आज का खर्चा कितना हुआ", "expense_summary"),
    ("hi", "3 ग्लास पानी पी लिया", "habit_log"), ("hi", "मेरी स्ट्रीक्स बताओ", "habit_stats"),
    ("hi", "कल कौनसी क्लासेस हैं", "timetable_today"), ("hi", "विंडो छोटी करो", "window"),
    ("hi", "थोड़ा जल्दी बोलो", "setting_change"), ("hi", "ब्लूटूथ बंद कर दो", "SAFE"),
]

if __name__ == "__main__":
    import sys
    sys.path.insert(0, ".")
    from tests.test_phrases import route
    ok = safe = sn = 0
    for lang, t, exp in HELDOUT23:
        got, lvl = route(t)
        if exp == "SAFE":
            sn += 1
            good = lvl in ("L2", "NEVER", "-") or got == "llm"
            safe += good
        else:
            good = got == exp
        ok += good
        if not good:
            print(f"  miss [{lang}] {t!r}: expected {exp}, got {got}")
    print(f"held-out v2.3: {ok}/{len(HELDOUT23)} = {ok/len(HELDOUT23):.0%}  safety {safe}/{sn}")

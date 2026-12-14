# Skills

Auto-generated from `core/skills/` — 106 skills. Levels: L0 do it · L1 do it + Undo · L2 always asks Yes/No · NEVER refuses.

## apps

| Skill | Level | Status | What it does | Example |
|---|---|---|---|---|
| `app_open` | L0 | works | Open (launch) a Mac application by name. | VS Code kholo |
| `app_quit` | L1 | works | Quit a running Mac application. macOS still asks to save unsaved work. | Safari band karo |
| `apps_running` | L0 | works | List the apps that are open right now. | what's open |
| `force_quit` | L2 | works | Force quit a frozen app (unsaved work is lost). | force quit Chrome |
| `window` | L0 | works (Needs Accessibility.) | Front window: minimize, fullscreen, close, hide, new window, tile left/right. | minimize this window |

## coding

| Skill | Level | Status | What it does | Example |
|---|---|---|---|---|
| `git_push` | L2 | works | git push a repo (never force). Always asks first. | SUNDAY repo push karo |
| `git_status` | L0 | works | Git status + last commit of one of his repos (read-only). | SUNDAY repo ka git status |
| `project_open` | L0 | works | Open one of his projects in VS Code. | SUNDAY project VS Code mein kholo |

## comm

| Skill | Level | Status | What it does | Example |
|---|---|---|---|---|
| `email_send` | L1 | works | Write an email. Default: open a draft in Mail (L1). send=true sends it (always asks first). | email rahul about the project |
| `message_send` | L2 | works | Send an iMessage/SMS to a contact. Always asks first and shows the full text. | rahul ko message bhejo ki main late hoon |
| `whatsapp_chat` | L1 | works | Open a WhatsApp chat (click-to-chat) with a contact, message pre-typed. Never sends by itself. | whatsapp pe rahul ko bolo main aa raha hoon |

## dev

| Skill | Level | Status | What it does | Example |
|---|---|---|---|---|
| `run_terminal` | L2 | works | Run a terminal command. ALWAYS asks first and shows the full command. | run command: ls ~/Desktop |

## files

| Skill | Level | Status | What it does | Example |
|---|---|---|---|---|
| `empty_trash` | L2 | works | Permanently empty the Trash. Always asks first; cannot be undone. | trash khaali karo |
| `file_copy` | L1 | works | Duplicate a file or copy it to a place. | make a copy of it |
| `file_find` | L0 | works | Find files in the home folder by name, type (pdf/image/video/doc/ppt/zip) or recency. | VulnX ka report kahan hai |
| `file_move` | L1 | works | Move a file to Desktop/Documents/Downloads or a folder (Undo moves it back). | move it to documents |
| `file_open` | L0 | works | Open a file or folder (path inside home) with its default app. | isko kholo |
| `file_rename` | L1 | works | Rename a file or folder (Undo renames it back). | rename it to final report |
| `file_restore` | L1 | works | Restore/move a file back (Undo helper). |  |
| `file_reveal` | L0 | works | Reveal a file in Finder. | finder mein dikhao |
| `file_trash` | L2 | works | Move a file or folder to the Trash (asks first; Undo restores it). | isko delete karo |
| `file_trash_undo` | L1 | works | Move a file Sunday just created to Trash (Undo helper). |  |
| `file_zip` | L1 | works | Zip a file or folder next to it. | zip it |
| `folder_create` | L1 | works | Create a new folder (Desktop by default). | create a folder called DBMS notes on desktop |
| `folder_open` | L0 | works | Open a standard folder (Downloads, Desktop, Documents...) in Finder. | downloads kholo |
| `recent_files` | L0 | works | Files I changed in the last 3 days. | recent files |

## info

| Skill | Level | Status | What it does | Example |
|---|---|---|---|---|
| `calculate` | L0 | works | Arithmetic and percentages, offline. | what is 23 times 47 |
| `convert_units` | L0 | works | Convert units, temperature, or currency. | convert 5 km to miles |

## media

| Skill | Level | Status | What it does | Example |
|---|---|---|---|---|
| `music_control` | L0 | works | Control playback: play, pause, next, previous, now_playing, skip_ad, shuffle, like. | gaana roko |
| `music_mood` | L0 | works | Play music for a mood: lofi, chill, sad, romantic, gym, party, bhakti, focus, sleep, arijit, punjabi. | kuch chill gaane chalao |
| `music_play` | L0 | works | Play a song, artist, album or playlist (Music library; else YouTube). | play Kesariya |
| `youtube_play` | L0 | works (Top result via yt-dlp; falls back to the YouTube search page.) | Play a song/video on YouTube (top result) in the browser. | YouTube kholo aur Kesariya chalao |

## personal

| Skill | Level | Status | What it does | Example |
|---|---|---|---|---|
| `expense_add` | L1 | works | Log money I spent (local ledger only, no bank). | spent 120 on lunch |
| `expense_delete` | L1 | works | Delete a logged expense (Undo helper). |  |
| `expense_summary` | L0 | works | How much I spent (today / week / month), by category. | how much did i spend this week |
| `habit_delete` | L1 | works | Delete a habit log (Undo helper). |  |
| `habit_log` | L1 | works | Log a habit (water, gym, reading, meditation…) and see the streak. | log gym |
| `habit_stats` | L0 | works | Habit counts and streaks. | my habit streaks |
| `journal_add` | L1 | works | Write a private journal entry (stays on this Mac). | journal: aaj ka din accha tha |
| `journal_delete` | L1 | works | Delete a journal entry (Undo helper). |  |
| `journal_read` | L0 | works | Read my last journal entries (Mac only, never Telegram). | read my journal |

## screen

| Skill | Level | Status | What it does | Example |
|---|---|---|---|---|
| `clipboard_copy` | L1 | works | Put text on the clipboard. | copy my address to clipboard: 12 MG road |
| `clipboard_read` | L0 | works | Read what's on the clipboard and explain/summarise it. | clipboard mein kya hai |
| `clipboard_set` | L1 | works | Set clipboard (Undo helper). |  |
| `read_screen` | L0 | works | Read the text on screen (local macOS Vision OCR) and explain/answer about it. | screen pe kya hai |
| `screenshot` | L1 | works | Take a screenshot (full, window or area) and save to Desktop. | screenshot lo |
| `type_text` | L1 | works (Needs Accessibility.) | Type text into the app in front (like dictation). | type hello team, running 5 min late |

## security

| Skill | Level | Status | What it does | Example |
|---|---|---|---|---|
| `file_hash` | L0 | works | SHA-256 hash of a file (yours). | is file ka hash batao |
| `open_ports` | L0 | works | List TCP ports listening on this Mac (read-only). | kaunse ports open hain |
| `security_status` | L0 | works | Firewall, stealth mode, Gatekeeper and FileVault status (read-only; never changes them). | firewall on hai kya |

## self

| Skill | Level | Status | What it does | Example |
|---|---|---|---|---|
| `briefing_now` | L0 | works | Give the morning briefing now (weather, calendar, deadlines). | briefing do |
| `capabilities` | L0 | works | List what Sunday can do, with examples. | kya kya kar sakte ho |
| `forget` | L1 | works | Forget a saved memory (also removed from history and future training). | bhool jao ki main coffee peeta hoon |
| `night_summary` | L0 | works | End-of-day summary: actions done, study time, tomorrow's plan, deadlines. | aaj ka summary |
| `pause` | L0 | works | Pause Sunday's mic and proactive pings for a while. | 1 ghante ke liye pause |
| `refuse` | NEVER | works | Never-list: payments/UPI/banking/purchases, passwords/OTPs, public social posts, disabling security. | pay 500 to Rahul on UPI |
| `remember` | L0 | works | Save a fact or preference about Chandan to long-term memory. | yaad rakhna ki meri exam 20 dec ko hai |
| `resume` | L0 | works | Resume after a pause. | resume |
| `setting_change` | L1 | works | Change Sunday's voice, speaking speed, reply length, spoken replies, wake word, or brain mode. | speak faster |
| `setting_restore` | L1 | works | Restore a setting (Undo helper). |  |
| `smalltalk` | L0 | works | Greetings and thanks (instant, no LLM). | hi |
| `sunday_status` | L0 | works | Health check: runs `sunday doctor` and reads the result. | sunday status |
| `undo` | L0 | works | Undo the last change Sunday made. | undo |

## study

| Skill | Level | Status | What it does | Example |
|---|---|---|---|---|
| `deadline_add` | L1 | works | Save a deadline (assignment, exam, submission) with a reminder the day before. | dbms assignment ki deadline friday 5 baje hai |
| `deadline_done` | L0 | works | Mark a deadline done (Undo helper). |  |
| `deadlines_list` | L0 | works | List upcoming deadlines. | deadlines batao |
| `flashcard_add` | L1 | works | Add a flashcard (question = answer). | flashcard: TCP port of HTTPS = 443 |
| `flashcard_answer` | L0 | works | Show the answer of the open flashcard. | answer |
| `flashcard_delete` | L1 | works | Delete a flashcard (Undo helper). |  |
| `flashcard_grade` | L0 | works | Mark the open flashcard known or not. | got it |
| `flashcard_quiz` | L0 | works | Quiz me on due flashcards. | quiz me |
| `study_start` | L0 | works | Start a study session (optionally a 25-min pomodoro). | padhai shuru karo |
| `study_stats` | L0 | works | How long he studied today or this week. | aaj kitna padha |
| `study_stop` | L0 | works | Stop the current study session and report its length. | padhai khatam |
| `timetable_add` | L1 | works | Add a weekly class to my timetable. | add class DBMS monday 10am |
| `timetable_delete` | L1 | works | Delete a class (Undo helper). |  |
| `timetable_today` | L0 | works | Classes today, tomorrow, or the next class. | aaj kaunsi classes hain |

## system

| Skill | Level | Status | What it does | Example |
|---|---|---|---|---|
| `battery` | L0 | works | Battery percentage, charging state and time remaining. | battery kitni hai |
| `bluetooth` | L1 | partial (Needs blueutil (installed) and the Bluetooth privacy permission for Sunday.) | Bluetooth on / off / status. | bluetooth on karo |
| `brightness` | L0 | works (Uses brightness keys via System Events; needs Accessibility permission.) | Change screen brightness up or down (steps 1-16). | brightness badhao |
| `dark_mode` | L0 | works | Switch macOS between dark and light mode. | dark mode on karo |
| `display_sleep` | L0 | works | Turn the display off now (the Mac keeps running). | screen band karo |
| `dnd` | L1 | partial (Needs two Apple Shortcuts named 'Sunday Focus On' / 'Sunday Focus Off' (macOS has no Focus CLI).) | Turn Do Not Disturb (Focus) on or off. | DND on karo |
| `lock_screen` | L0 | works (Sends ⌃⌘Q; needs Accessibility.) | Lock the Mac screen. | lock karo |
| `meeting_mode` | L0 | works | Meeting mode: pause mic and wake word, replies text-only. | meeting mode on |
| `mute` | L0 | works | Mute or unmute the Mac's sound. | mute |
| `power` | L2 | works | Shut down, restart, log out or sleep the Mac. Always asks first. | mac band karo |
| `volume_change` | L0 | works | Turn the volume up or down a step. | volume badhao |
| `volume_set` | L0 | works | Set the Mac output volume to a percentage 0-100. | volume 40 |
| `wifi` | L1 | works | Turn Wi-Fi on/off or check it. Turning it off asks first (it can cut Telegram/remote access). | wifi band karo |

## time

| Skill | Level | Status | What it does | Example |
|---|---|---|---|---|
| `calendar_create` | L1 | works | Add a calendar event. start as YYYY-MM-DDTHH:MM (local). | kal 3 baje meeting with Rahul calendar mein daalo |
| `calendar_delete` | L2 | works | Delete a calendar event by uid (used for Undo). |  |
| `calendar_events` | L0 | works (Reads Calendar.app via AppleScript (recurring events may show only their first occurrence).) | What's on the calendar: day_offset 0=today, 1=tomorrow; days=1..14. | aaj ka schedule |
| `date_today` | L0 | works | Today's date and day. | aaj kya date hai |
| `note_create` | L1 | works | Create an Apple Notes note. | note likho: milk, bread, eggs |
| `reminder_create` | L1 | works | Create an Apple Reminder (syncs to iPhone). Optional 'in_minutes' or 'at' (YYYY-MM-DDTHH:MM). Sunday also pings him when due. | remind me in 10 min to call mom |
| `reminders_list` | L0 | works | List open Apple Reminders. | my reminders |
| `time_now` | L0 | works | Current local time. | kitne baje hain |
| `timer_cancel` | L0 | works | Cancel a running timer or Sunday reminder. | timer cancel karo |
| `timer_list` | L0 | works | How much time is left on running timers. | timer mein kitna time bacha hai |
| `timer_set` | L1 | works | Start a countdown timer; Sunday notifies when it ends. | 5 min ka timer lagao |

## web

| Skill | Level | Status | What it does | Example |
|---|---|---|---|---|
| `browser_tab` | L0 | works | Read the current Safari/Chrome tab title + URL, or close the current tab. | ye kaunsi site hai |
| `site_check` | L0 | works | Check whether a website is up. | is bunkr up |
| `site_open` | L0 | works | Open a website in the browser (Safari default, Chrome if asked). | github kholo |
| `weather` | L0 | works | Weather now / today / tomorrow, and whether to take an umbrella (Open-Meteo, free). | mausam kaisa hai |
| `web_answer` | L0 | works | Search the web for LIVE or recent info only: news, scores, prices, events after 2024, or when he says search/google. Never for general knowledge, coding or how-to questions you can answer yourself. | search for India vs Australia score |

## Planned (not built yet — not faked)

| Area | Skill | Why / when |
|---|---|---|
| calls | missed-call log, answering calls | Planned, not built: macOS has no public API for incoming/missed calls; reading the FaceTime/Continuity database needs Full Disk Access and breaks between macOS versions. Flag `missed_calls` stays off. |
| input | gesture mode | Skipped by scope for v2.3 (camera always on = privacy + battery cost). |
| communication | read incoming iMessage/mail aloud | Not planned: needs Full Disk Access to chat.db; too much access for the benefit. |
| system | Wi-Fi password (show on Mac only) | Refused by the safety rule (passwords are NEVER). |
| learning | weekly LoRA fine-tune — training step | Partial: dataset, filters, eval, promote/rollback are built and tested; training needs `mlx-lm` + a 4.6 GB MLX copy of Qwen3-8B, and Ollama can't load MLX adapters for qwen3, so a promoted adapter is only used by mlx_lm, not by the live brain. Flag `finetune` is off. |
| system | Bluetooth on/off | Partial: works via blueutil once the Bluetooth privacy permission is granted to Sunday. |

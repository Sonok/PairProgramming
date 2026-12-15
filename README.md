# Voice Pair Programmer

Talk to Gemini out loud while you code. It hears your microphone, can see your
screen if you share it, and answers by voice. When you ask for something to be
written, it hands the task to Claude Code, which can edit your files or drive a
Chrome window. In typing mode it types what you say into whatever app you're in. You
don't have to type or click. Everything runs on your own machine: a small local
server relays between your browser, Gemini Live, and Claude Code.

## Quick guide: what to say

Start it with `bin/pair`, click **Start**, and talk.

### "Computer" commands

The surest way to start or stop anything is to say **"computer"** and then one word.
The app itself listens for these, so they work the same in every mode, including
typing mode, and do not depend on Gemini noticing them. The page plays a short note
when one is heard.

| Say | What happens |
| --- | --- |
| "computer, talk" | Talk mode: just conversation. |
| "computer, agent" | Agent mode: what you ask for goes to Claude as a file task. |
| "computer, chrome" (or "browser") | Chrome mode: what you ask for goes to Claude as a browser task. |
| "computer, typing" (or "type", "dictation") | Typing mode: your words are typed at the cursor. |
| "computer, apply" | Fill out the job application. Leaves whatever mode you were in and asks which resume. |
| "computer, stop" (or "cancel") | Stops whatever Claude is doing, cuts off what Gemini is saying, and goes back to talk mode. |
| "computer, quiet" (or "hush") | Cuts off what Gemini is saying right now. Nothing else changes. |
| "computer, noise mode" (or "push to talk") | Noise mode on: you are heard only while the button at the bottom of the screen is switched on. For noisy places. |
| "computer, hands free" | Noise mode off: the mic is open again. |
| "computer, train mode" | A low voice in a loud place: noise mode and quiet voice together, with the noise taken out. Say it again to stop. |
| "computer, read" | Reads out the text you have highlighted. See "Reading aloud". |
| "computer, explain" | Explains the text you have highlighted. |
| "computer, reading mode" | Reads whatever you highlight from now on. Say it again to stop. |
| "computer, whisper" (or "soft", "low") | Quiet voice on: you can talk low and Gemini answers quietly. |
| "computer, normal voice" | Quiet voice off. |
| "computer, learn my voice" | Learns your voice from the next twelve seconds of talking. See "Only my voice". |
| "computer, voice only" | Only speech that sounds like you is heard. |
| "computer, everyone" (or "anyone") | Anyone is heard again. |
| "computer, mute" | Mutes. Say "unmute" to come back. |
| "computer, English" (or Spanish, Hindi, …) | Changes the language. See "Language". |

A task handed to Claude is confirmed the same way: "Claude is writing: …" with the
task as it was understood is shown and said aloud when it starts, and "Claude finished"
is shown when it ends, before Gemini tells you what happened.

Every command is acknowledged. What it did ("Typing mode", "Muted", "Odia") shows in
large type at the bottom of the screen for a moment, over whatever app you are in.
Muting, noise mode, and a change of language are also said aloud by the browser, since
Gemini cannot confirm those itself; the mic is sent as silence while it speaks.

If a command is not picked up, look in `pair logs` for a line starting
`[heard, not a command]`: it shows what the recognizer wrote down after "computer".

So to go from dictating to an application and back: "computer, apply", answer the
resume question, and later "computer, typing". In typing mode the words of the
command are removed from what was typed.

### Everything else you can say

These are understood by Gemini, so the wording is loose. The sections further down
explain each one.

| You want to | Say |
| --- | --- |
| Just talk, ask questions | "talk mode" (the starting mode) |
| Have Claude write or change files | "agent mode", then the task: "add a retry to the fetch call in app.js" |
| Dictate into any app (terminal, chat box, editor) | Click where the text should go, then "typing mode" (also "dictation mode" or "terminal mode") and talk |
| Send what you dictated | "send it" (or "enter", "submit") |
| Tidy what you dictated | "clean it up" (or "polish it", "finish it") |
| Erase what you dictated | "scratch that" (or "clear it", "start over") |
| Have Claude use a browser | "chrome mode", then the task: "open Hacker News and read me the top three headlines" |
| Fill out a job application | "fill out this application" (it never submits) |
| Pause everything | "mute", and later "unmute" |
| Cancel what Claude is doing | "stop" or "stop Claude" |
| Change the folder Claude writes in | "work on my desktop", "make a new folder on the desktop called demo" |
| Have it remember something about you | "remember that Stripe is tier one", "remember I like short answers" |
| Have it forget something | "forget what I said about Oracle" |

Good to know:

- Gemini speaks English only. It never changes language by itself, whatever it thinks
  it heard; it changes only when you say "computer" and a language's name, and
  "computer, English" brings it back. See "Language".
- In typing mode Gemini stays silent and nothing is sent until you say "send it".
  Leave it by saying another mode's name.
- The mode pill at the top of the page shows the current mode, and "Muted" when muted.
- Share your screen if you want Gemini to see what you're looking at. It's optional.

## What you need

- **Node 22 or newer.** The repo has an `.nvmrc`, so `nvm use` picks the right one.
- **Google Chrome.** Screen sharing works best there, and chrome mode drives it.
- **A Gemini API key** from <https://aistudio.google.com/apikey>.
- **Claude Code, logged in.** The writing feature uses that login. Run `claude` once
  in a terminal if you have never signed in.
- Headphones are a good idea, so Gemini doesn't hear its own voice.

## Setup

```sh
nvm use
npm install
cp .env.example .env
```

Open `.env` and paste your key after `GEMINI_API_KEY=`. The `.env` file is
ignored by git, so the key never gets committed.

Do not add `ANTHROPIC_API_KEY`. Claude Code uses your existing login.

Claude starts out writing into a `workspace/` folder inside this project, so a
first try can't touch real work. You can move it by voice at any time (see
"Choosing where Claude writes"). To change the starting folder, add this to `.env`:

```
WORKSPACE_DIR=/path/to/your/project
```

## Run

```sh
bin/pair
```

This starts the server in the background if it isn't already running (picking
Node 22 through nvm) and opens <http://localhost:3210>. Run it again any time
to get the page back.

| Command | What it does |
| --- | --- |
| `bin/pair` | Start if needed, then open the page. |
| `bin/pair stop` | Stop the server. |
| `bin/pair restart` | Stop, then start. Use this after changing code or `.env`. |
| `bin/pair status` | Say whether it is running. |
| `bin/pair logs` | Follow the server log (`.server.log`). |

To launch it from any folder, add an alias to `~/.zshrc`, with the path to
your copy:

```sh
alias pair="/path/to/PairProgramming/bin/pair"
```

`npm run dev` still works if you want the server in the foreground.

Typing mode sends keystrokes as the app you launched from. If you start the
server from a different terminal app than before, macOS may ask for the
Accessibility permission again for that app.

1. Click **Start** and allow the microphone.
2. Wait for the pill at the top right to say **Connected**, then talk.
3. Click **Share screen** to let Gemini see a window or your whole screen. It
   gets a new picture whenever the screen changes and has held still for a moment,
   and the page shows a preview of what it sees.
4. Ask for what you want, or say a mode name first (see below).
5. Click **Stop** when you're done.

You can interrupt Gemini by talking over it: it stops and listens to you. Saying
"computer, quiet" also cuts it off, without it taking that as a new question.

## Modes

Say a mode's name to switch. The pill at the top of the page shows the current one.

| Say | What happens to your requests |
| --- | --- |
| "talk mode" | Gemini just talks with you. It still calls Claude when you clearly ask for writing or browsing. This is the starting mode. |
| "agent mode" | Everything goes to Claude as a writing or coding task, in the workspace folder. Example: "add a retry to the fetch call in app.js". |
| "typing mode" | Dictation. Your words are typed at your cursor as you say them, in whatever app is in front: a terminal running Claude Code, a chat box in your browser, an editor. Gemini stays silent. Nothing is sent until you say so. |
| "chrome mode" | Everything goes to Claude as a browser task, in a Chrome window that opens on first use. Example: "open Hacker News and read me the top three headlines", or "go to the search box and type …". |

Typing mode types for you anywhere. Click where the text should go, for example
the prompt line of Claude Code in your terminal or a chat box in Chrome, say
"typing mode", and talk. While you dictate, these spoken commands work when you
say them at the end of what you are saying:

| Say | What happens |
| --- | --- |
| "send it", "enter", "submit" | Presses Return, which sends it in most apps. |
| "clean it up", "polish it", "finish it" | Claude rewrites what you dictated into a clean version, in place: filler and misheard words fixed, and names taken from your shared screen. Takes a few seconds. |
| "scratch that", "clear it", "start over" | Deletes everything dictated so far. |
| "talk mode" (or another mode) | Stops dictating. |

The command words themselves are removed from the line. What gets typed never
contains a line break, so nothing runs until you say "send it".

Typing mode needs two things:

- **Keep the app you're typing into in front.** The words go to whichever app is frontmost.
- **Allow typing:** if macOS blocks it, open System Settings, then Privacy &
  Security, then Accessibility, and switch on the app the server was started
  from (your terminal or editor). macOS may also ask once whether it may control
  "System Events"; allow it. This is macOS only.

Sharing your screen is optional here; it only helps "clean it up".

### Reading along with a book or docs

Share the window with the page you are reading and ask about it in talk mode. The
page is sent once, and again when you turn or scroll it, so answers start in
under a second. (Gemini needs a second or more to take in each picture, and a
question waits behind any pictures still queued. Sending the same page every
second made answers many seconds late.) After a page turn, give it a moment
before asking: the new page goes out once the screen has been still for about
half a second, and at most every three seconds.

### Highlighting what you mean

Select text on the shared screen and ask "what does this mean?" or "explain
this". Gemini takes the highlighted text as what you are asking about. Selecting
changes the screen, so a new picture is sent; give it a moment after you let go
of the mouse before you ask (up to three seconds if the page has just changed).
A highlight of only a few letters may be too small to count as a change, so
select at least a word or two.

Gemini can read a highlight on the full screen but is poor at seeing where it
ends, so the page also sends it a close-up with only the highlighted words. That
close-up is shown under the screen preview, so you can check what it was given.
This looks for a pale blue like the standard macOS selection colour. With a
different accent colour or in dark mode no close-up is sent, and Gemini goes by
the full screen alone. If you highlight something and no close-up appears under
the preview within a few seconds, the highlight was not recognised.

### Background noise

The page filters the mic before the sound leaves your browser, and Gemini is set to
be slow to treat a sound as speech, so noise does not interrupt it or get taken for
words. The filter keeps out:

- steady noise, such as a fan or the hum of a room;
- beeps and other pure tones;
- clicks, key presses, and bumps, because a sound has to last a moment to count;
- voices and music clearly quieter than you (under about a third as loud), once it
  has heard your voice.

It cannot keep out someone as loud as you are. For that, use noise mode.

### Noise mode, for noisy places

In a coffee shop the people around you are as loud as you, and no filter can tell
you apart. With noise mode on, Gemini hears the mic only when you say so. The rest
of the time it hears silence, so nothing around you can start a turn or interrupt it.

- Say "computer, noise mode", or click **Noise mode** on the page. Say "computer,
  hands free", or click it again, to go back to an open mic.
- A small bar appears at the bottom of the screen, above your other windows. Click
  its button to be heard, say the whole thing, and click it again. Gemini answers
  when you switch it off. The button is red while you are being listened to.
- Holding the **right Option key** does the same for as long as you hold it, in
  whatever app you are in.
- Drag the bar wherever you like. **Hide** puts it away and leaves noise mode on,
  with the key still working; turn noise mode off and on to bring it back.
- The mic filter is stricter while noise mode is on. A sound has to be over half as
  loud as you to get through, not a third, and less of the room is let in after your
  last word. Your own level is learned only while the button is on, so the people
  around you do not set it. It still goes by loudness: someone as loud as you, right
  beside you, is heard while the button is on.
- This uses the same typing helper and Accessibility permission as typing mode.

### Reading aloud

Highlight some text, in any app, and have it read to you, word for word, in Gemini's
voice. Talk over it, or say "computer, quiet", to stop it, and ask about what you
heard as usual.

- **Just say it:** highlight, then say "read this" to hear it word for word, or
  "explain this" to be told what it means. No "computer" needed.
- **Once, as a command:** "computer, read" or "computer, explain".
- **From the right-click menu:** highlight, right-click, and choose **Read Aloud with
  Pair** (it may be under **Services**). This works in browsers too, with no screen
  sharing. `bin/pair` adds the menu item the first time it starts; it is a Quick Action
  in `~/Library/Services`, and you can switch it off in System Settings, under
  Keyboard, Keyboard Shortcuts, Services.
- **Every time:** say "computer, reading mode", or click **Read highlights**. From then
  on whatever you highlight is read about a second after you let go. Say it again, or
  click again, to stop.
- Most apps (Preview, Notes, editors, terminals) tell the app what is highlighted.
  Browsers usually do not. For those, "computer, read" presses Command-C for you to
  get the words, and puts your clipboard back. In reading mode that only happens
  when the screen is shared, since that is how the app sees that you highlighted
  something.
- Up to about 6,000 characters are read at a time. Nothing is read while muted or in
  typing mode.

### Quiet voice, for talking low

The mic filter learns how loud you usually are and ignores anything much quieter, so
when you drop your voice it stops hearing you. Quiet voice is for that.

- Say "computer, whisper" (or "soft", "low"), or click **Quiet voice**. Say "computer,
  normal voice", or click it again, to go back.
- The mic is taken as it is, with the browser's noise removal off, because that takes
  a faint voice for noise and removes it.
- A small model on this computer (`models/denoise.onnx`) takes the noise out instead
  and leaves the speech. With the room, the keyboard, and any hum gone, whatever is
  still there is a voice, however faint, and that is how it knows you are talking.
  It does not go by how loud you are.
- What it finds is turned up to a normal speaking level, and the rest is sent as
  silence. Gemini is set to take a faint sound as you starting to talk, and its own
  voice is turned down to about a third.
- Switching it reconnects to Gemini, which takes a second or two. The conversation
  carries on from where it was.
- Somewhere loud, use train mode, below: the same thing with a talk button.
- "Computer, quiet" is a different thing: it cuts off what Gemini is saying.

### Train mode: a low voice in a loud place

On a train you have to keep your voice down while the room is loud. Your voice is then
quieter than the noise, and nothing that goes by loudness can find it. Train mode does
not try to.

- Say "computer, train mode", or click **Train mode**. It is noise mode and quiet voice
  switched on together; say or click it again to switch both off.
- Click the talk button at the bottom of the screen (or hold the right Option key),
  say it low, and click again. While the button is on, everything the mic hears goes
  through, however faint. While it is off, Gemini hears silence.
- While the button is off, everything the mic hears is known to be noise, so that is
  when the noise is measured. A voice is then whatever stands clear of it. And for a
  second and a half after you click, everything is sent on whether a voice has been
  found yet or not, since you clicked because you are about to talk.
- What the mic heard is cleaned before Gemini gets it: a small model on this computer
  (`models/denoise.onnx`, half a megabyte, downloaded once by `bin/pair`) takes the
  noise out and leaves the speech, and what is left is turned up to a normal speaking
  level. The browser's own noise removal is off, because it removes faint speech too.
- It cannot take out other people talking nearby; to the model that is speech. It
  does best against engines, wheels, wind, and hum.
- A mic close to your mouth (earbuds, a headset) still helps more than anything here.

### Only my voice

Noise mode keeps other people out by having you switch the mic on and off. Voice
recognition does it without the button: it learns what you sound like and passes on
only speech that sounds like you.

- Say "computer, learn my voice", or click **Learn my voice**, and keep talking
  normally for about twelve seconds. Say "computer, voice only" (or click **Only my
  voice**) to turn it on, and "computer, everyone" to turn it off.
- Each time someone starts talking, the first second is held back and compared with
  your voice. If it is you, it is sent on and the rest follows live. If it is not,
  Gemini gets silence. It keeps checking, twice a second, in case someone else takes
  over. The cost is that Gemini hears the start of each thing you say a second late.
- The button shows the score of the last speech, from 0 to 1, and whether it counted
  as you. It counts at 0.5 or more. If you are being cut off, lower it by starting
  with `VOICE_MATCH=0.4 bin/pair restart`; if other people get through, raise it.
- A word shorter than half a second ("yes", "stop") is too short to tell, and is let
  through only within a few seconds of something that was you.
- If it stops hearing you, the spoken command will not get through either: click
  **Only my voice** on the page to turn it off.
- It runs on this computer with a 26 MB model that `bin/pair` downloads once to
  `models/`. Your voice is kept in `voiceprint.json`, as numbers and not as sound,
  and neither is in git. It works with noise mode: both can be on.

### Language

Gemini speaks English and takes what you say as English, and does not change on its
own: its voice and the speech recognizer are both set to English when it connects,
and it is told to ignore requests to change that are made in passing. To change it, say "computer" and the language: "computer, Spanish", "computer,
Hindi". Say "computer, English" to come back. The connection restarts for a second
when you do, and Gemini forgets the conversation so far (not its notes about you). Every session starts in English.

Getting back to English works from any language. While another language is set, your
words are written down in that language's script, so "computer, English" is matched
in those spellings too, and if the app still misses it Gemini is allowed to make the
change itself, but only when it hears "computer" and then a language's name.

The languages are English, Spanish, French, German, Italian, Portuguese, Hindi,
Bengali, Tamil, Telugu, Marathi, Gujarati, Odia, Japanese, Korean, Mandarin, Arabic,
Russian, Dutch, Polish, Turkish, Vietnamese, Indonesian, and Thai. To add one, put
its name and code in `LANGUAGES` in `server/commands.ts`.

### Mute

Mute pauses everything without ending the session: Gemini stops talking, nothing
is typed, no tasks are started, and screen frames stop being sent. The mode you
were in is kept for when you unmute.

- **By voice:** say "mute", and later "unmute". The microphone stays on while
  muted this way, because that is the only way "unmute" can be heard. Audio still
  goes to Gemini; it is told to ignore it, and the server refuses to act on it.
- **By button:** click **Mute** on the page. This also stops the microphone from
  leaving your browser, so nothing is heard at all. Click **Unmute** to come
  back; saying "unmute" can't work here.

Clicking **Unmute** also ends a mute that was started by voice.

In every mode:

- Gemini keeps talking with you while Claude works, then tells you the outcome.
  The **Claude** panel lists each file touched or browser step taken.
- Say "stop" or "stop Claude" to cancel a running task.
- Follow-ups like "make it shorter" or "now click the first result" work: Claude
  remembers earlier tasks in the session, and the Chrome window stays open
  between tasks.
- The Chrome window uses its own profile (the `.browser-profile/` folder), not
  your everyday Chrome. Its page cache is cleared each time the window starts, so
  the folder stays small; logins are kept. If a site needs a login, log in by hand in that window
  once and it is remembered. Claude is told never to type passwords.

## Memory

The agent keeps private notes about you between sessions, in `memory.md` in this
folder. Git ignores that file, so it is never committed or pushed.

- **Teach it by talking.** "Remember that I like short, fast answers." "Remember
  Stripe is tier one." It also saves lasting things you mention about yourself
  without the word "remember". The Claude panel shows each note as it is saved.
- **Correct it by talking.** "Move Oracle to tier two." "Forget what I said about
  chess."
- **Or edit the file.** It is plain Markdown: `## Topic` headings with one note
  per bullet. `memory.example.md` shows the layout. Changes take effect the next
  time you click Start.

Good things to put there: how you like to be spoken to (pace, length, tone),
rankings you use such as tier lists of companies, and your interests.

The file stays on your machine, but its contents are sent to Gemini as part of
the instructions at the start of every session, since that is how it knows them.
Don't put passwords or anything you wouldn't say to it out loud. Notes are not
saved while you are muted or in typing mode.

## Filling out job applications

Say **"fill out this application"** and Claude fills in the form for you and stops
before the submit button. First you are asked which version of your resume to
attach (or none); then it fills the form, and you look it over and submit it yourself. You are told out loud when it has finished, and
the page plays a short tone.

1. One-time setup: copy `applicant.example.md` to `applicant.md` and fill it in
   (contact details, answers to the usual questions, your resume as text). It is kept
   out of git. Your resumes can stay where they are: when asked which one to attach,
   say enough of its name to tell it apart ("the Akuna QSD one") and it is found in
   your Downloads, Desktop, or Documents and copied into `uploads/` for attaching.
2. Get the application into Claude's Chrome window. Either say "open" and the
   address, or say "chrome mode, open google" once to bring the window up and then
   browse to the application yourself in that window. Log in by hand if the site
   needs an account. Claude cannot see or control your everyday Chrome.
3. Say "fill out this application". With your screen shared you can also just say
   it while the posting's address is visible, and Gemini passes the address along.

Claude only uses facts from `applicant.md` and the agent's notes. Anything it does
not know (sponsorship, salary, the voluntary questions, a missing address) it leaves
empty and tells you about. Say "remember I don't need sponsorship" and it is used
next time. Open questions like "why do you want to work here" get a short answer
written from your real experience; read those before you submit.

## Choosing where Claude writes

Say where you want the work to happen, and Gemini moves Claude there:

- "Work on my desktop."
- "Use the notes folder in Documents."
- "Make a new folder on the desktop called demo and build it there."

The folder is created if it doesn't exist, and the Claude panel shows the
current one. It can be any folder inside your home folder except hidden folders
(such as `.ssh`) and `Library`. Claude can create, change, and overwrite
anything inside the folder you pick, without asking, so pick a specific folder
rather than a broad one when the contents matter. Switching folders makes Claude
forget the earlier writing tasks.

The first time Claude touches Desktop or Documents, macOS may ask whether your
terminal may access that folder. Allow it.

## How it works

```
browser  ── mic audio (16 kHz PCM) + screen frames (JPEG) ──▶  local server  ──▶  Gemini Live
browser  ◀── Gemini's voice (24 kHz PCM) + transcript ───────  local server  ◀──  Gemini Live
                                                                    │  ▲
                    write_with_claude(task) or use_browser(task) ───┘  └── spoken summary
                                                                    ▼
                                    Claude Code: a writer in the workspace folder,
                                    and a browser driver for the Chrome window
```

Gemini decides when to call Claude from what you say. The only fixed trigger words
are the "computer" commands, which the server picks out of the transcript itself. Claude cannot hear you or see the screen, so Gemini writes the full prompt
for it, including what it sees on your screen.

| File | What it does |
| --- | --- |
| `server/index.ts` | Serves the page and relays a WebSocket between the browser and Gemini. Only listens on `127.0.0.1`. |
| `server/gemini.ts` | One Gemini Live session: connects, sends audio and video, runs tool calls, and reconnects on its own. The model name, system prompt, and tool list live here. |
| `server/claude.ts` | Runs tasks in Claude Code through the Agent SDK. Defines the two workers and what each is allowed to do. |
| `server/commands.ts` | The "computer" commands: the words that can follow "computer" and what each means. |
| `server/typing.ts` | Sends keystrokes to the frontmost app: typing, backspace, and Return. |
| `server/denoise.ts` | Train mode: takes the noise out of the mic and turns a low voice up. |
| `server/voice.ts` | Voice recognition: learns your voice and passes on only speech that sounds like it. |
| `native/keys.swift` | The small native program that presses the keys and shows the noise mode bar and watches the right Option key. `bin/pair` compiles it the first time; without it typing mode falls back to `osascript`, which is slower. |
| `server/dictation.ts` | Typing mode: types your words as they arrive and handles "send it", "scratch that", and "clean it up". |
| `server/memory.ts` | Reads and updates `memory.md`, the agent's private notes about you. |
| `server/workspace.ts` | Tracks the folder Claude writes in, and checks a folder chosen by voice. |
| `server/forms.ts` | The browser worker's tool for setting every dropdown on a form in one step. |
| `server/apply.ts` | Builds the job-application task from `applicant.md`, your notes, and the resume you chose. |
| `server/browser.ts` | Starts the Chrome window for chrome mode (through Playwright) and keeps it open between tasks. |
| `public/app.js` | Captures the mic and screen, sends the screen when it changes, plays Gemini's audio, and draws the transcript. |
| `public/gate.js` | Silences background noise, beeps, clicks, and quieter voices in the mic before it is sent. |
| `public/worklets/` | Audio code that downsamples the mic and plays back Gemini's voice. |

The API key stays in the server process. The browser never sees it.

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `GEMINI_API_KEY` | none | Required. |
| `GEMINI_MODEL` | `gemini-4-live` | The Gemini Live model you talk to. `gemini-3.8-live` is the earlier one. |
| `WORKSPACE_DIR` | `./workspace` | The folder Claude writes in at startup, until you choose another by voice. |
| `MEMORY_FILE` | `./memory.md` | Where the agent's notes about you are kept. |
| `APPLICANT_FILE` | `./applicant.md` | Your details for job applications. |
| `PORT` | `3210` | Port for the local page. The Chrome window's control port is this plus one. |
| `DEBUG` | off | Set to anything to log every raw message from Gemini. |

## Troubleshooting

- **"Node 22 or newer is required"**: run `nvm use` in this folder, then start again.
- **"GEMINI_API_KEY is missing"**: create `.env` as described above and restart the server.
- **"You exceeded your current quota"**: the key hit its rate limit. Wait a minute and
  try again, or check the key's tier at <https://aistudio.google.com/apikey>.
- **"Microphone permission was denied"**: allow the mic for `localhost:3210` in the
  browser's site settings and reload.
- **"macOS blocked the typing"**: typing mode needs the Accessibility permission described
  under "Modes". After switching it on, restart the terminal and the server.
- **Typing mode typed into the wrong window**: the words go to whichever app is in front.
  The Claude panel shows "Typing into …" with the app's name. Click where you want them and carry on.
- **Answers are slow while the screen is shared**: something on the shared screen keeps moving (a video, an animation), so pictures keep being sent. Share just the window you are reading.
- **Gemini answers in another language**: say "computer, English". If it happened without you asking for another language, restart with `bin/pair restart` so the server is on the current code, and reload the page.
- **Gemini says it can't read the screen**: share a single window and zoom in. Frames
  are scaled down to 1280 pixels on the longest side.

## What Claude is allowed to do

Nobody is there to approve anything, so each worker has fixed limits.

- **Writer:** reads and edits files in the current folder (see "Choosing where
  Claude writes"). It cannot run
  commands, so it won't run tests or install packages.
- **Typing mode:** the server types your own spoken words into the frontmost
  app and presses Return only when you say to send. The Claude that does "clean
  it up" has no tools at all: it sees the dictated text and one picture of your
  shared screen, and replies with one line. Whatever you send is then up to the
  app you sent it to.
- **Browser driver:** controls the Chrome window only. It cannot read or change
  your files. It is told to treat page text as content rather than instructions,
  never to type passwords or payment details, and not to buy, send, post, or
  delete unless you said so. Those last rules are instructions to the model, not
  hard blocks, so watch the window when a task touches an account that matters.

## Current limits

- Each worker runs one task at a time.
- The browser driver works in its own Chrome window. It does not take over your
  everyday Chrome or other desktop apps.
- Typing mode can only remove what it typed itself. It cannot edit text that
  was already there, and if you type by hand in the middle of
  dictating, "scratch that" and "clean it up" will delete the wrong characters.
- Typing mode types what the speech recognizer heard, so technical words can
  come out wrong. "Clean it up" fixes most of that.

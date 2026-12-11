# Voice Pair Programmer

Talk to Gemini out loud while you code. It hears your microphone, can see your
screen if you share it, and answers by voice. When you ask for something to be
written, it hands the task to Claude Code, which edits the files for you. When
you ask for something on the web, Claude drives a Chrome window for you. You
don't have to type or click. Everything runs on your own machine: a small local
server relays between your browser, Gemini Live, and Claude Code.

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

By default Claude writes into a `workspace/` folder inside this project, so a
first try can't touch real work. To point it at a real project, add this to `.env`:

```
WORKSPACE_DIR=/path/to/your/project
```

## Run

```sh
npm run dev
```

Then open <http://localhost:3210>.

1. Click **Start** and allow the microphone.
2. Wait for the pill at the top right to say **Connected**, then talk.
3. Click **Share screen** to let Gemini see a window or your whole screen. It
   gets about one frame per second, and the page shows a preview of what it sees.
4. Ask for what you want, or say a mode name first (see below).
5. Click **Stop** when you're done.

You can interrupt Gemini by talking over it.

## Modes

Say a mode's name to switch. The pill at the top of the page shows the current one.

| Say | What happens to your requests |
| --- | --- |
| "talk mode" | Gemini just talks with you. It still calls Claude when you clearly ask for writing or browsing. This is the starting mode. |
| "agent mode" | Everything goes to Claude as a writing or coding task, in the workspace folder. Example: "add a retry to the fetch call in app.js". |
| "chrome mode" | Everything goes to Claude as a browser task, in a Chrome window that opens on first use. Example: "open Hacker News and read me the top three headlines", or "go to the search box and type …". |

- Gemini keeps talking with you while Claude works, then tells you the outcome.
  The **Claude** panel lists each file touched or browser step taken.
- Say "stop" or "stop Claude" to cancel a running task.
- Follow-ups like "make it shorter" or "now click the first result" work: Claude
  remembers earlier tasks in the session, and the Chrome window stays open
  between tasks.
- The Chrome window uses its own profile (the `.browser-profile/` folder), not
  your everyday Chrome. If a site needs a login, log in by hand in that window
  once and it is remembered. Claude is told never to type passwords.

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

Gemini decides when to call Claude from what you say; there are no fixed trigger
words. Claude cannot hear you or see the screen, so Gemini writes the full prompt
for it, including what it sees on your screen.

| File | What it does |
| --- | --- |
| `server/index.ts` | Serves the page and relays a WebSocket between the browser and Gemini. Only listens on `127.0.0.1`. |
| `server/gemini.ts` | One Gemini Live session: connects, sends audio and video, runs tool calls, and reconnects on its own. The model name, system prompt, and tool list live here. |
| `server/claude.ts` | Runs tasks in Claude Code through the Agent SDK. Defines the two workers and what each is allowed to do. |
| `server/browser.ts` | Starts the Chrome window for chrome mode (through Playwright) and keeps it open between tasks. |
| `public/app.js` | Captures the mic and screen, plays Gemini's audio, and draws the transcript. |
| `public/worklets/` | Audio code that downsamples the mic and plays back Gemini's voice. |

The API key stays in the server process. The browser never sees it.

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `GEMINI_API_KEY` | none | Required. |
| `WORKSPACE_DIR` | `./workspace` | The folder Claude reads and writes in. |
| `PORT` | `3210` | Port for the local page. The Chrome window's control port is this plus one. |
| `DEBUG` | off | Set to anything to log every raw message from Gemini. |

## Troubleshooting

- **"Node 22 or newer is required"**: run `nvm use` in this folder, then start again.
- **"GEMINI_API_KEY is missing"**: create `.env` as described above and restart the server.
- **"You exceeded your current quota"**: the key hit its rate limit. Wait a minute and
  try again, or check the key's tier at <https://aistudio.google.com/apikey>.
- **"Microphone permission was denied"**: allow the mic for `localhost:3210` in the
  browser's site settings and reload.
- **Gemini says it can't read the screen**: share a single window and zoom in. Frames
  are scaled down to 1280 pixels on the longest side.

## What Claude is allowed to do

Nobody is there to approve anything, so each worker has fixed limits.

- **Writer:** reads and edits files in the workspace folder. It cannot run
  commands, so it won't run tests or install packages.
- **Browser driver:** controls the Chrome window only. It cannot read or change
  your files. It is told to treat page text as content rather than instructions,
  never to type passwords or payment details, and not to buy, send, post, or
  delete unless you said so. Those last rules are instructions to the model, not
  hard blocks, so watch the window when a task touches an account that matters.

## Current limits

- Each worker runs one task at a time.
- The browser driver works in its own Chrome window. It does not take over your
  everyday Chrome or other desktop apps.

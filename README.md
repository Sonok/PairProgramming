# Voice Pair Programmer

Talk to Gemini out loud while you code. It hears your microphone, can see your
screen if you share it, and answers by voice. When you ask for something to be
written, it hands the task to Claude Code, which edits the files for you, so you
don't have to type. Everything runs on your own machine: a small local server
relays between your browser, Gemini Live, and Claude Code.

## What you need

- **Node 22 or newer.** The repo has an `.nvmrc`, so `nvm use` picks the right one.
- **Chrome or Edge.** Screen sharing works best there.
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
4. Ask for something to be written, for example "write a Python script that
   renames these files" or "add a retry to the fetch call in app.js". Gemini
   passes the task to Claude, keeps talking with you while Claude works, and
   tells you what was done. The **Claude** panel lists each file it touches.
5. Say "stop Claude" to cancel a task. Follow-ups like "make it shorter" work,
   because Claude remembers the earlier tasks in the same session.
6. Click **Stop** when you're done.

You can interrupt Gemini by talking over it.

## How it works

```
browser  ── mic audio (16 kHz PCM) + screen frames (JPEG) ──▶  local server  ──▶  Gemini Live
browser  ◀── Gemini's voice (24 kHz PCM) + transcript ───────  local server  ◀──  Gemini Live
                                                                    │  ▲
                                       write_with_claude(task) ─────┘  └── spoken summary
                                                                    ▼
                                                    Claude Code, in the workspace folder
```

Gemini decides when to call Claude from what you say; there are no fixed trigger
words. Claude cannot hear you or see the screen, so Gemini writes the full prompt
for it, including what it sees on your screen.

| File | What it does |
| --- | --- |
| `server/index.ts` | Serves the page and relays a WebSocket between the browser and Gemini. Only listens on `127.0.0.1`. |
| `server/gemini.ts` | One Gemini Live session: connects, sends audio and video, runs tool calls, and reconnects on its own. The model name, system prompt, and tool list live here. |
| `server/claude.ts` | Runs one writing task at a time in Claude Code through the Agent SDK. |
| `public/app.js` | Captures the mic and screen, plays Gemini's audio, and draws the transcript. |
| `public/worklets/` | Audio code that downsamples the mic and plays back Gemini's voice. |

The API key stays in the server process. The browser never sees it.

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `GEMINI_API_KEY` | none | Required. |
| `WORKSPACE_DIR` | `./workspace` | The folder Claude reads and writes in. |
| `PORT` | `3210` | Port for the local page. |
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

## Current limits

- Claude can read and edit files in the workspace folder. It cannot run commands,
  so it won't run tests or install packages.
- Claude runs one task at a time.
- Nothing can click or type in other apps yet. Driving a browser is a possible next tool.

// Local server: serves the page and relays between the browser and Gemini Live.
// All API keys stay in this process. The browser never sees them.
import { createServer } from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocketServer, type WebSocket } from 'ws';
import { browserUrl, stopBrowser } from './browser.ts';
import { browserConfig, ClaudeWorker, typistConfig, writerConfig } from './claude.ts';
import { GeminiLive, MODEL } from './gemini.ts';
import { pressReturn, typeAtCursor } from './typing.ts';
import { chooseFolder, currentFolder } from './workspace.ts';

if (Number(process.versions.node.split('.')[0]) < 22) {
  console.error(`Node 22 or newer is required (you have ${process.versions.node}). Run "nvm use" in this folder.`);
  process.exit(1);
}
try {
  process.loadEnvFile(path.join(import.meta.dirname, '..', '.env'));
} catch {
  // no .env file; the page will explain what is missing
}

const PORT = Number(process.env.PORT) || 3210;
const BROWSER_PORT = PORT + 1; // local control port for the Chrome window
const ORIGINS = [`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`];

// Tags on binary messages from the browser
const TAG_AUDIO = 1; // 16 kHz PCM from the mic
const TAG_VIDEO = 2; // one JPEG frame of the shared screen
const FRAME_FRESH_MS = 5000; // a shared-screen frame older than this is not shown to the typist

const app = express();
app.use(express.static(path.join(import.meta.dirname, '..', 'public')));
const server = createServer(app);

// Only pages served by this app may open the socket, not other sites in the browser.
const wss = new WebSocketServer({
  server,
  path: '/ws',
  verifyClient: ({ origin }: { origin: string }) => ORIGINS.includes(origin),
});

wss.on('connection', (ws: WebSocket) => {
  const send = (msg: object) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(msg));
  let gemini: GeminiLive | undefined;
  let lastFrame: { jpeg: Buffer; at: number } | undefined; // latest look at the shared screen
  // 'files' and 'browser' say which panel line the page should draw.
  const writer = new ClaudeWorker(writerConfig(currentFolder()), (kind, text) => send({ type: 'claude', agent: 'files', kind, text }));
  const browser = new ClaudeWorker(
    browserConfig(currentFolder(), () => browserUrl(BROWSER_PORT)),
    (kind, text) => send({ type: 'claude', agent: 'browser', kind, text }),
  );

  const typist = new ClaudeWorker(typistConfig(currentFolder()), (kind, text) => send({ type: 'claude', agent: 'typing', kind, text }));

  // Terminal mode: Claude writes the prompt, looking at the screen if it is shared, and it is pasted at the cursor.
  const typeForMe = async (request: string) => {
    const frame = lastFrame && Date.now() - lastFrame.at < FRAME_FRESH_MS ? lastFrame.jpeg : undefined;
    const reply = await typist.run(request, frame);
    // One line, always: a line break pasted into a shell would run what came before it.
    const text = reply.replace(/\s*\n\s*/g, ' ').trim();
    const app = await typeAtCursor(text);
    return `Typed it into ${app}. It has not been sent.${frame ? '' : ' The screen was not shared, so it was written without seeing the terminal.'}`;
  };

  const toolCall = async (name: string, args: Record<string, unknown>) => {
    if (name === 'set_mode') {
      if (!['talk', 'agent', 'chrome', 'terminal'].includes(args.mode as string)) return { error: 'Unknown mode.' };
      send({ type: 'mode', mode: args.mode });
      return { output: `Now in ${args.mode} mode.` };
    }
    if (name === 'set_folder') {
      if (typeof args.folder !== 'string' || !args.folder.trim()) return { error: 'No folder was given.' };
      if (writer.busy) return { error: 'Claude is in the middle of a writing task. Wait for it, or stop it first.' };
      const folder = chooseFolder(args.folder); // throws with a reason Gemini can read out
      writer.setFolder(folder);
      send({ type: 'workspace', path: folder });
      return { output: `Claude now writes in ${folder}.` };
    }
    if (name === 'stop_claude') {
      const stopped = [writer.cancel(), browser.cancel(), typist.cancel()].some(Boolean);
      return { output: stopped ? 'Stopped.' : 'Claude was not working on anything.' };
    }
    if (name === 'type_in_terminal') {
      if (typeof args.request !== 'string' || !args.request.trim()) return { error: 'No request was given.' };
      if (typist.busy) return { error: 'Claude is still typing the previous request.' };
      return { output: await typeForMe(args.request) };
    }
    if (name === 'press_enter') return { output: `Pressed Return in ${await pressReturn()}.` };
    const worker = name === 'write_with_claude' ? writer : name === 'use_browser' ? browser : undefined;
    if (!worker) return { error: `Unknown tool: ${name}` };
    if (typeof args.task !== 'string' || !args.task.trim()) return { error: 'No task was given.' };
    if (worker.busy) return { error: 'Claude is still working on the previous task. Wait for it, or stop it first.' };
    return { output: await worker.run(args.task) };
  };

  ws.on('message', (data: Buffer, isBinary: boolean) => {
    if (isBinary) {
      if (data[0] === TAG_AUDIO) gemini?.sendAudio(data.subarray(1));
      else if (data[0] === TAG_VIDEO) {
        gemini?.sendVideo(data.subarray(1));
        lastFrame = { jpeg: Buffer.from(data.subarray(1)), at: Date.now() };
      }
      return;
    }
    const msg = JSON.parse(data.toString());
    if (msg.type === 'start' && !gemini) {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) return send({ type: 'status', state: 'closed', detail: 'GEMINI_API_KEY is missing. Add it to .env and restart.' });
      gemini = new GeminiLive(apiKey, {
        status: (state, detail) => send({ type: 'status', state, detail }),
        audio: (pcm) => ws.readyState === ws.OPEN && ws.send(pcm),
        interrupted: () => send({ type: 'interrupted' }),
        transcript: (role, text) => send({ type: 'transcript', role, text }),
        turnComplete: () => send({ type: 'turnComplete' }),
        toolCall,
      });
      send({ type: 'workspace', path: currentFolder() });
      gemini.start();
    }
  });

  ws.on('close', () => {
    gemini?.stop();
    writer.cancel();
    browser.cancel();
    typist.cancel();
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Voice pair programmer: http://localhost:${PORT}  (model: ${MODEL})`);
  console.log(`Claude writes in: ${currentFolder()}`);
  if (!process.env.GEMINI_API_KEY) console.warn('WARNING: GEMINI_API_KEY is not set. Copy .env.example to .env and add your key.');
  if (process.env.ANTHROPIC_API_KEY) {
    console.warn('WARNING: ANTHROPIC_API_KEY is set in your environment. Claude Code would bill the API instead of your subscription. Unset it and restart.');
  }
});

// Close the Chrome window's control server along with this one.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    stopBrowser();
    process.exit(0);
  });
}

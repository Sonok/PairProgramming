// Local server: serves the page and relays between the browser and Gemini Live.
// All API keys stay in this process. The browser never sees them.
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocketServer, type WebSocket } from 'ws';
import { browserUrl, stopBrowser } from './browser.ts';
import { browserConfig, ClaudeWorker, writerConfig } from './claude.ts';
import { GeminiLive, MODEL } from './gemini.ts';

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
// The folder Claude reads and writes in. Defaults to ./workspace so a first try can't touch real work.
const WORKSPACE = path.resolve(process.env.WORKSPACE_DIR || path.join(import.meta.dirname, '..', 'workspace'));
mkdirSync(WORKSPACE, { recursive: true });
const BROWSER_PORT = PORT + 1; // local control port for the Chrome window
const ORIGINS = [`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`];

// Tags on binary messages from the browser
const TAG_AUDIO = 1; // 16 kHz PCM from the mic
const TAG_VIDEO = 2; // one JPEG frame of the shared screen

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
  // 'files' and 'browser' say which panel line the page should draw.
  const writer = new ClaudeWorker(writerConfig(WORKSPACE), (kind, text) => send({ type: 'claude', agent: 'files', kind, text }));
  const browser = new ClaudeWorker(
    browserConfig(WORKSPACE, () => browserUrl(BROWSER_PORT)),
    (kind, text) => send({ type: 'claude', agent: 'browser', kind, text }),
  );

  const toolCall = async (name: string, args: Record<string, unknown>) => {
    if (name === 'set_mode') {
      if (!['talk', 'agent', 'chrome'].includes(args.mode as string)) return { error: 'Unknown mode.' };
      send({ type: 'mode', mode: args.mode });
      return { output: `Now in ${args.mode} mode.` };
    }
    if (name === 'stop_claude') {
      const stopped = [writer.cancel(), browser.cancel()].some(Boolean);
      return { output: stopped ? 'Stopped.' : 'Claude was not working on anything.' };
    }
    const worker = name === 'write_with_claude' ? writer : name === 'use_browser' ? browser : undefined;
    if (!worker) return { error: `Unknown tool: ${name}` };
    if (typeof args.task !== 'string' || !args.task.trim()) return { error: 'No task was given.' };
    if (worker.busy) return { error: 'Claude is still working on the previous task. Wait for it, or stop it first.' };
    return { output: await worker.run(args.task) };
  };

  ws.on('message', (data: Buffer, isBinary: boolean) => {
    if (isBinary) {
      if (data[0] === TAG_AUDIO) gemini?.sendAudio(data.subarray(1));
      else if (data[0] === TAG_VIDEO) gemini?.sendVideo(data.subarray(1));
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
      send({ type: 'workspace', path: WORKSPACE });
      gemini.start();
    }
  });

  ws.on('close', () => {
    gemini?.stop();
    writer.cancel();
    browser.cancel();
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Voice pair programmer: http://localhost:${PORT}  (model: ${MODEL})`);
  console.log(`Claude writes in: ${WORKSPACE}`);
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

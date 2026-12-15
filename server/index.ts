// Local server: serves the page and relays between the browser and Gemini Live.
// All API keys stay in this process. The browser never sees them.
import { createServer } from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocketServer, type WebSocket } from 'ws';
import { applicantFile, applicationTask, findResume, resumeSuggestions, useResume } from './apply.ts';
import { browserUrl, stopBrowser } from './browser.ts';
import { browserConfig, ClaudeWorker, typistConfig, writerConfig, type ClaudeEventKind } from './claude.ts';
import { COMMAND, findCommand, languageNamed, type Command, type Language, type Mode } from './commands.ts';
import { Dictation } from './dictation.ts';
import { flash, onHold, selection, showBar } from './typing.ts';
import { Cleaner, cleanerAvailable } from './denoise.ts';
import { Enrolment, VoiceMatcher, voiceAvailable, voiceprint } from './voice.ts';
import { forget, memoryFile, readMemory, remember } from './memory.ts';
import { GeminiLive, model } from './gemini.ts';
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
const TAG_HIGHLIGHT = 3; // a JPEG close-up of the text highlighted on that screen

const app = express();
app.use(express.static(path.join(import.meta.dirname, '..', 'public')));
const server = createServer(app);

// Only pages served by this app may open the socket, not other sites in the browser.
// "Read Aloud with Pair" in the right-click menu (bin/install-service) sends the text you
// highlighted here. Only something on this computer can reach the server at all, and the
// header keeps out web pages, which cannot send it to another site without asking first.
let readHere: ((text: string) => boolean) | undefined; // set by the session that is running
app.post('/read', express.text({ type: '*/*', limit: '1mb' }), (req, res) => {
  if (req.get('X-Pair-Read') !== '1' || req.get('Origin')) return void res.status(403).end();
  if (!readHere) return void res.status(409).send('Not running. Press Start on the page first.');
  res.send(readHere(typeof req.body === 'string' ? req.body : '') ? 'Reading.' : 'Nothing to read, or muted.');
});

const wss = new WebSocketServer({
  server,
  path: '/ws',
  verifyClient: ({ origin }: { origin: string }) => ORIGINS.includes(origin),
});

wss.on('connection', (ws: WebSocket) => {
  const send = (msg: object) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(msg));
  let gemini: GeminiLive | undefined;
  // The latest look at the shared screen. The page sends one only when the screen changes,
  // and says when sharing stops.
  let lastFrame: Buffer | undefined;
  let mode: Mode = 'talk';
  let lastMissed = '';
  let heard = ''; // the developer's latest words, watched for "computer" commands
  // Typing mode was just started by a command: the tail of the command ("mode", a full stop) is not dictation.
  let lead = false;
  // "Computer, quiet": the rest of what Gemini is saying is dropped.
  let hush = false;
  // Says back what a command did: the words show at the bottom of the screen for a moment,
  // and with `aloud` the page speaks them, for when Gemini cannot confirm it itself.
  const announce = (text: string, aloud = false) => {
    flash(text);
    send({ type: 'ack', text, aloud });
  };
  // Noise mode (push-to-talk), for noisy places: the mic reaches Gemini only while the
  // button on the bar at the bottom of the screen is switched on, or the right Option key
  // is held. The rest of the time it gets silence, so nothing around you is heard at all.
  let holdToTalk = false;
  let holding = false; // true while the button is on or the key is held
  const stopHold = onHold((on) => {
    if (on && !holding) cleaner.start();
    holding = on;
    if (holdToTalk) send({ type: 'talk', holdToTalk, holding });
  });
  const setHoldToTalk = (on: boolean, say = true) => {
    holdToTalk = on && !!stopHold;
    if (stopHold) showBar(holdToTalk);
    send({ type: 'talk', holdToTalk, holding, unavailable: on && !stopHold });
    if (stopHold && say) announce(holdToTalk ? 'Noise mode on' : 'Hands free', true);
  };
  // Train mode is noise mode and quiet voice together: a low voice in a loud place.
  // Nothing tries to tell your voice from the noise by how loud it is, since it is not
  // louder. The talk button says when you are talking, everything the mic hears then
  // is cleaned of noise and turned up (denoise.ts), and that is what Gemini gets.
  const cleaner = new Cleaner();
  const setTrain = (on: boolean) => {
    setHoldToTalk(on, false);
    setSoft(on, false);
    if (on && !holdToTalk) return announce('Train mode needs the typing helper', true);
    announce(on ? 'Train mode on. Click to talk.' : 'Train mode off', true);
  };
  // Reading aloud: the text you highlight, in any app, is read out by Gemini, word for
  // word. "Computer, read" does it once. In reading mode it happens each time you
  // highlight something new.
  const MAX_READ = 6000; // characters; about six minutes of speech
  let reader = false;
  let readerTimer: NodeJS.Timeout | undefined;
  let highlightTimer: NodeJS.Timeout | undefined;
  let lastRead = '';
  let seen = ''; // the highlight at the last look, read once it has stopped changing
  const readAloud = (text: string) => {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (!clean || muted || mode === 'typing') return false;
    lastRead = clean;
    hush = false;
    send({ type: 'interrupted' }); // whatever was being said gives way
    flash('Reading');
    gemini?.tell(
      `(Note from the app: the developer highlighted the text below and wants to hear it. Read it aloud exactly as written, word for word, from start to finish. Say nothing before it and nothing after it. Do not summarise, explain, translate, or comment. Read code and symbols the way a programmer would say them.${clean.length > MAX_READ ? ' It was cut short for length: when you reach the end, say that it stops there.' : ''})\n\n${clean.slice(0, MAX_READ)}`,
    );
    return true;
  };
  const readForMenu = (text: string) => readAloud(text);
  readHere = readForMenu;
  const readSelection = async () => {
    if (readAloud(await selection(true))) return;
    if (!lastFrame) return announce('Nothing is highlighted', true);
    // The app could not get the words itself, but Gemini can see them on the shared screen.
    flash('Reading');
    gemini?.tell('(Note from the app: the developer wants to hear the text that is highlighted on their screen, the words in the latest close-up picture. Read it aloud exactly as written, word for word. Say nothing before it and nothing after it. If nothing is highlighted, say "nothing is highlighted".)');
  };
  // In reading mode: look twice a second, and read a highlight once it has held still.
  const lookForHighlight = async () => {
    const text = (await selection(false)).replace(/\s+/g, ' ').trim();
    if (text && text === seen && text !== lastRead) readAloud(text);
    seen = text;
  };
  const setReader = (on: boolean) => {
    reader = on;
    clearInterval(readerTimer);
    clearTimeout(highlightTimer);
    seen = '';
    if (on) {
      void selection(false).then((now) => (lastRead = now.replace(/\s+/g, ' ').trim())); // what is highlighted already is not read
      readerTimer = setInterval(() => void lookForHighlight(), 500);
    }
    send({ type: 'reader', on });
    announce(on ? 'Reading mode on' : 'Reading mode off', true);
  };
  // Quiet voice, for talking low. The page does the work (see gate.js): the mic asks for
  // less and is turned up, and Gemini's voice is turned down.
  let soft = false;
  const setSoft = (on: boolean, say = true) => {
    soft = on;
    gemini?.setSensitive(on);
    send({ type: 'soft', on, clean: cleanerAvailable() });
    if (say) announce(on ? 'Quiet voice on' : 'Normal voice', true);
    gemini?.tell(`(Note from the app: ${on ? 'the developer is now talking quietly, somewhere quiet. Keep your answers extra short.' : 'the developer is talking at a normal level again.'} Say nothing about this.)`);
  };
  // Voice recognition: with "only your voice" on, speech that does not sound like the
  // voice that was learned reaches Gemini as silence. See voice.ts.
  let matcher: VoiceMatcher | undefined; // set while only your voice is heard
  let enrolment: Enrolment | undefined; // set while your voice is being learned
  let enrolmentTimer: NodeJS.Timeout | undefined;
  let learnedShown = 0;
  const voiceState = (learning?: number) =>
    send({ type: 'voice', available: voiceAvailable(), learned: !!voiceprint(), on: !!matcher, learning });
  const learnVoice = () => {
    if (!voiceAvailable()) return announce('Voice recognition is not set up', true);
    enrolment = new Enrolment();
    learnedShown = 0;
    clearTimeout(enrolmentTimer);
    enrolmentTimer = setTimeout(() => {
      enrolment = undefined;
      voiceState();
      announce('Could not learn your voice', true);
    }, 90_000);
    voiceState(0);
    announce('Learning your voice. Keep talking.', true);
  };
  const setVoiceOnly = (on: boolean) => {
    if (on && !voiceAvailable()) return announce('Voice recognition is not set up', true);
    const print = on ? voiceprint() : undefined;
    if (on && !print) return learnVoice(); // nothing to compare with yet
    matcher = print && new VoiceMatcher(print, (score, you) => send({ type: 'voice-score', score, you }));
    voiceState();
    announce(on ? 'Only your voice' : 'Hearing everyone', true);
  };
  // The mic while your voice is being learned. Gemini hears none of it.
  const learnFrom = (pcm: Buffer) => {
    const learning = enrolment!;
    learning.add(pcm);
    if (learning.progress - learnedShown >= 0.05) voiceState((learnedShown = learning.progress));
    if (!learning.done) return;
    enrolment = undefined;
    clearTimeout(enrolmentTimer);
    try {
      learning.finish();
      matcher = new VoiceMatcher(voiceprint()!, (score, you) => send({ type: 'voice-score', score, you }));
      announce('Voice learned. Only your voice is heard now.', true);
    } catch (err) {
      console.error('[voice]', err instanceof Error ? err.message : err);
      announce('Could not learn your voice', true);
    }
    voiceState();
  };
  // Muted: Gemini's voice is dropped, nothing is typed, and no tool runs except unmute.
  // Muting by voice keeps the mic open so "unmute" can be heard; the page's Mute button
  // also stops the mic in the browser, and then only the button can unmute.
  let muted = false;
  let heardWhileMuted = ''; // the developer's words since muting, watched for "unmute"
  const setMuted = (value: boolean) => {
    muted = value;
    heardWhileMuted = '';
    send({ type: 'muted', muted });
  };
  const dictation = new Dictation((kind, text) => send({ type: 'claude', agent: 'typing', kind, text }));
  // 'files' and 'browser' say which panel line the page should draw.
  // A task for Claude is said back by the app when it starts, in the words it was given,
  // so you know it was heard and what was understood, and shown again when it ends. This
  // does not depend on Gemini remembering to say so.
  const report = (agent: 'files' | 'browser') => (kind: ClaudeEventKind, text: string) => {
    send({ type: 'claude', agent, kind, text });
    const words = text.trim().split(/\s+/);
    const task = words.slice(0, 12).join(' ') + (words.length > 12 ? '…' : '');
    if (kind === 'start') announce(`Claude is ${agent === 'files' ? 'writing' : 'in the browser'}: ${task}`, true);
    if (kind === 'done') announce('Claude finished');
    if (kind === 'error') announce('Claude could not finish', true);
  };
  const writer = new ClaudeWorker(writerConfig(currentFolder()), report('files'));
  const browser = new ClaudeWorker(
    browserConfig(currentFolder(), () => browserUrl(BROWSER_PORT)),
    report('browser'),
  );

  const typist = new ClaudeWorker(typistConfig(currentFolder()), (kind, text) => send({ type: 'claude', agent: 'typing', kind, text }));

  // "Clean it up": Claude rewrites what was dictated, looking at the screen if it is shared.
  const polish = async () => {
    await dictation.replace((draft) => typist.run(draft, lastFrame));
    return 'Cleaned up. It has not been sent.';
  };

  const toolCall = async (name: string, args: Record<string, unknown>) => {
    console.log('[tool]', name, JSON.stringify(args));
    try {
      const result = await runTool(name, args);
      console.log('[tool]', name, '->', JSON.stringify(result).slice(0, 200));
      return result;
    } catch (err) {
      console.error('[tool]', name, 'failed:', err instanceof Error ? err.message : err);
      throw err;
    }
  };

  const runTool = async (name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
    // Unmuting is decided from the developer's own words (see the transcript handler), never
    // on Gemini's say-so: while muted it must not be able to let itself back in.
    if (name === 'unmute') return { output: muted ? 'Ignored: the developer has not said unmute.' : `Unmuted. Still in ${mode} mode.` };
    if (muted) return { output: 'Ignored: muted. Say nothing until the developer says unmute.' };
    if (name === 'mute') {
      if (mode === 'typing') await dictation.pause();
      setMuted(true);
      announce('Muted', true);
      return { output: 'Muted. Say nothing and do nothing until the developer says unmute.' };
    }
    if (name === 'get_highlight') {
      if (mode === 'typing') return { output: 'Ignored: in typing mode the developer is dictating. Say nothing.' };
      const text = (await selection(true)).trim();
      if (text) {
        lastRead = text.replace(/\s+/g, ' '); // so reading mode does not read it as well
        return { text: text.slice(0, MAX_READ), ...(text.length > MAX_READ && { note: 'Cut short for length. Say so when you reach the end.' }) };
      }
      return { output: lastFrame ? 'The app could not get the text. Use the latest close-up picture of the highlighted words, if there is one; otherwise say nothing is highlighted.' : 'Nothing is highlighted. Tell the developer so.' };
    }
    if (name === 'set_language') {
      const language = languageNamed(String(args.language ?? ''));
      if (!language) return { error: 'Not a language the app has.' };
      if (!gemini?.setLanguage(language)) return { output: `Already ${language.name}.` }; // a "computer" command got there first
      console.log('[tool] language', language.name);
      send({ type: 'language', name: language.name });
      announce(language.name, true);
      return { output: `Now ${language.name}.` };
    }
    if (name === 'set_mode') {
      if (!['talk', 'agent', 'chrome', 'typing'].includes(args.mode as string)) return { error: 'Unknown mode.' };
      if (args.mode === mode) return { output: `Already in ${mode} mode.` }; // a "computer" command got there first
      if (mode === 'typing') await dictation.leave();
      mode = args.mode as Mode;
      send({ type: 'mode', mode });
      announce(`${mode[0].toUpperCase()}${mode.slice(1)} mode`);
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
    if (name === 'polish_prompt') {
      if (typist.busy) return { error: 'Claude is still cleaning up the last one.' };
      return { output: await polish() };
    }
    if (name === 'press_enter') return { output: `Sent in ${await dictation.send()}.` };
    if (name === 'clear_prompt') {
      await dictation.clear();
      return { output: 'Cleared.' };
    }
    // Dictation is addressed to the app in front, not to Claude here, however much it sounds like a task.
    if (mode === 'typing') return { output: 'Ignored: in typing mode the developer is dictating. Say nothing.' };
    if (name === 'remember') {
      const saved = remember(String(args.topic ?? ''), String(args.note ?? ''));
      send({ type: 'claude', agent: 'memory', kind: 'step', text: `Remembered — ${saved}` });
      return { output: 'Saved.' };
    }
    if (name === 'forget') {
      const removed = forget(String(args.text ?? ''));
      for (const note of removed) send({ type: 'claude', agent: 'memory', kind: 'step', text: `Forgot — ${note}` });
      return { output: removed.length ? `Removed ${removed.length} note(s).` : 'No note mentions that.' };
    }
    if (name === 'fill_application') {
      if (browser.busy) return { error: 'Claude is still working in the browser. Wait for it, or stop it first.' };
      const site = typeof args.site === 'string' && args.site.trim() ? args.site.trim() : undefined;
      const extra = typeof args.notes === 'string' && args.notes.trim() ? args.notes.trim() : undefined;
      // The developer picks the resume for every application; nothing starts until they have.
      const said = typeof args.resume === 'string' ? args.resume.trim() : '';
      const none = /^(none|no|no resume|skip)$/i.test(said);
      let resume: string | undefined;
      if (!none) {
        const again = 'then call fill_application again with resume set to what they say, word for word';
        if (!said) {
          return { output: `Not started. Ask the developer which resume to attach, ${again}. It can be any PDF or Word file in their Downloads, Desktop, or Documents; they only need to say enough of the name to tell it apart. Their latest resumes: ${resumeSuggestions().join(', ') || '(none found)'}. They can also say none.` };
        }
        const { file, closest } = findResume(said);
        if (!file) {
          return { output: `Not started. No single file matches "${said}". ${closest.length ? `The closest are: ${closest.join(', ')}. Ask which of these they mean` : 'Ask them for more of the file name'}, ${again}.` };
        }
        resume = useResume(file);
      }
      browser.startOver(); // the form is found in the window, not in what Claude did before
      const shown = `Fill out the job application${site ? ` at ${site}` : ' that is open'}, ${resume ? `attaching ${resume}` : 'without a resume'}`;
      return { output: await browser.run(applicationTask(site, extra, resume), undefined, shown) };
    }
    const worker = name === 'write_with_claude' ? writer : name === 'use_browser' ? browser : undefined;
    if (!worker) return { error: `Unknown tool: ${name}` };
    if (typeof args.task !== 'string' || !args.task.trim()) return { error: 'No task was given.' };
    if (worker.busy) return { error: 'Claude is still working on the previous task. Wait for it, or stop it first.' };
    return { output: await worker.run(args.task) };
  };

  // Types a piece of speech in typing mode.
  const dictate = (text: string) => {
    if (lead) {
      text = text.replace(/^[\s.,!?]*(mode\b[\s.,!?]*)?/i, '');
      lead = !text;
    }
    if (text) dictation.hear(text);
  };

  // Acts on a "computer" command. Gemini is told what happened, since the app did it without it.
  // The mode changes before this returns, so the words that follow land in the right place.
  const obey = (command: Command, rest: string, language?: Language) => {
    console.log('[command]', command, language?.name ?? '');
    const wasTyping = mode === 'typing';
    if (command === 'language') {
      if (wasTyping) dictation.take(COMMAND);
      gemini?.setLanguage(language!);
      send({ type: 'language', name: language!.name });
      announce(language!.name, true);
      return;
    }
    if (command === 'quiet' || command === 'stop') {
      hush = true;
      send({ type: 'interrupted' }); // the page throws away the voice it has not played yet
    }
    if (command === 'quiet') {
      if (wasTyping) dictation.take(COMMAND);
      return;
    }
    if (command === 'train') {
      if (wasTyping) dictation.take(COMMAND);
      setTrain(!(holdToTalk && soft));
      return;
    }
    if (command === 'explain') {
      if (wasTyping) dictation.take(COMMAND);
      flash('Explaining');
      gemini?.tell('(Note from the app: the developer said "explain". Call get_highlight and explain the text it gives you.)');
      return;
    }
    if (command === 'read' || command === 'reader') {
      if (wasTyping) dictation.take(COMMAND);
      if (command === 'read') void readSelection();
      else setReader(!reader);
      return;
    }
    if (command === 'soft' || command === 'normal') {
      if (wasTyping) dictation.take(COMMAND);
      setSoft(command === 'soft');
      return;
    }
    if (command === 'learn' || command === 'voice' || command === 'everyone') {
      if (wasTyping) dictation.take(COMMAND);
      if (command === 'learn') learnVoice();
      else setVoiceOnly(command === 'voice');
      return;
    }
    if (command === 'push' || command === 'handsfree') {
      if (wasTyping) dictation.take(COMMAND);
      setHoldToTalk(command === 'push');
      return;
    }
    const next: Mode = command === 'mute' ? mode : command === 'stop' || command === 'apply' ? 'talk' : command;
    if (wasTyping) dictation.take(COMMAND, next !== 'typing'); // the command's own words were typed; remove them
    if (next !== mode) {
      mode = next;
      send({ type: 'mode', mode });
    }
    const note = (did: string) => gemini?.tell(`(Note from the app: the developer said "computer, ${command}". ${did})`);
    if (command === 'mute') {
      setMuted(true);
      announce('Muted', true);
      return note('The app has muted you. Say nothing and do nothing until you are told you are unmuted.');
    }
    if (command === 'stop') {
      const stopped = [writer.cancel(), browser.cancel(), typist.cancel()].some(Boolean);
      announce(stopped ? 'Stopped' : 'Talk mode');
      return note(`The app ${stopped ? "stopped Claude's work" : 'found Claude was not working on anything'} and is now in talk mode. Do not call stop_claude or set_mode. Confirm in three words or fewer.`);
    }
    if (command === 'apply') {
      return note('The app is now in talk mode. They want a job application filled out: ask which resume to attach, unless they named one just now, then call fill_application.');
    }
    announce(`${next[0].toUpperCase()}${next.slice(1)} mode`);
    if (command === 'typing') {
      if (!wasTyping) {
        lead = true;
        dictate(rest);
      }
      return note('The app is now in typing mode. Do not call set_mode. Stay silent.');
    }
    note(`The app is now in ${command} mode. Do not call set_mode. Confirm in three words or fewer.`);
  };

  ws.on('message', (data: Buffer, isBinary: boolean) => {
    if (isBinary) {
      if (data[0] === TAG_AUDIO) {
        const pcm = data.subarray(1);
        const learning = !!enrolment;
        // In quiet voice the mic comes unfiltered, so it is cleaned first, or the room would be learned too.
        if (learning) learnFrom(soft ? cleaner.clean(pcm) : pcm);
        else if (holdToTalk && !holding && soft) cleaner.listen(pcm); // train mode, button off: all of this is noise
        if (learning || (holdToTalk && !holding)) gemini?.sendAudio(Buffer.alloc(pcm.length));
        else {
          const mine = soft ? cleaner.clean(pcm) : pcm; // quiet voice, and with it train mode
          if (matcher) for (const heard of matcher.feed(mine)) gemini?.sendAudio(heard);
          else gemini?.sendAudio(mine);
        }
      }
      else if (data[0] === TAG_VIDEO && !muted) {
        gemini?.sendVideo(data.subarray(1));
        lastFrame = Buffer.from(data.subarray(1));
      }
      else if (data[0] === TAG_HIGHLIGHT && !muted) {
        console.log('[highlight] close-up sent,', data.length - 1, 'bytes');
        gemini?.sendVideo(data.subarray(1));
        // In reading mode a highlight seen on the shared screen is read too. This is for the
        // apps that will not say what is highlighted (browsers): they are sent Command-C.
        if (reader) {
          clearTimeout(highlightTimer);
          highlightTimer = setTimeout(async () => {
            const text = (await selection(true)).replace(/\s+/g, ' ').trim();
            if (reader && text && text !== lastRead) readAloud(text);
          }, 900);
        }
      }
      return;
    }
    const msg = JSON.parse(data.toString());
    if (msg.type === 'talk') return setHoldToTalk(!!msg.holdToTalk);
    if (msg.type === 'voice') return setVoiceOnly(!!msg.on);
    if (msg.type === 'learn') return learnVoice();
    if (msg.type === 'soft') return setSoft(!!msg.on);
    if (msg.type === 'reader') return setReader(!!msg.on);
    if (msg.type === 'train') return setTrain(!!msg.on);
    if (msg.type === 'screen') {
      if (!msg.on) lastFrame = undefined;
      return;
    }
    if (msg.type === 'mute') {
      // The page's Mute button. Gemini could not hear this, so it is told.
      const wasMuted = muted;
      setMuted(!!msg.muted);
      if (wasMuted && !muted) gemini?.tell('(Note from the app: the developer clicked Unmute. You are no longer muted. Say "I\'m back".)');
      return;
    }
    if (msg.type === 'start' && !gemini) {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) return send({ type: 'status', state: 'closed', detail: 'GEMINI_API_KEY is missing. Add it to .env and restart.' });
      gemini = new GeminiLive(apiKey, {
        status: (state, detail) => send({ type: 'status', state, detail }),
        // In typing mode Gemini stays quiet, and your words are typed as you say them.
        audio: (pcm) => mode !== 'typing' && !muted && !hush && ws.readyState === ws.OPEN && ws.send(pcm),
        interrupted: () => send({ type: 'interrupted' }),
        transcript: (role, text) => {
          if (muted) {
            if (role !== 'user') return;
            heardWhileMuted = (heardWhileMuted + text).slice(-200);
            if (!/\bun[\s-]?mute/i.test(heardWhileMuted)) return;
            setMuted(false);
            announce('Unmuted');
            gemini?.tell('(Note from the app: the developer said unmute. You are no longer muted. Say "I\'m back".)');
            return;
          }
          send({ type: 'transcript', role, text });
          if (role !== 'user') return;
          if (mode === 'typing') dictate(text);
          heard = (heard + text).slice(-80);
          const found = findCommand(heard);
          if (!found) {
            // "Computer" and then a word that is not a command: logged, so a command the
            // recognizer keeps writing down wrongly can be found and added.
            const missed = heard.match(/\bcomputer\W+\w+\W+\w*/i)?.[0];
            if (missed && missed !== lastMissed) console.log('[heard, not a command]', (lastMissed = missed));
            return;
          }
          heard = '';
          obey(found.command, found.rest, found.language);
        },
        turnComplete: () => {
          hush = false;
          send({ type: 'turnComplete' });
        },
        notes: readMemory,
        toolCall,
      });
      send({ type: 'workspace', path: currentFolder() });
      gemini.start();
    }
  });

  ws.on('close', () => {
    if (stopHold && holdToTalk) showBar(false);
    clearTimeout(enrolmentTimer);
    clearInterval(readerTimer);
    clearTimeout(highlightTimer);
    if (readHere === readForMenu) readHere = undefined;
    stopHold?.();
    gemini?.stop();
    writer.cancel();
    browser.cancel();
    typist.cancel();
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Voice pair programmer: http://localhost:${PORT}  (model: ${model()})`);
  console.log(`Claude writes in: ${currentFolder()}`);
  console.log(`Memory file: ${memoryFile()}`);
  console.log(`Applicant details: ${applicantFile()}`);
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

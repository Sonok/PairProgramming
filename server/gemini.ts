// One Gemini Live session: connects, relays audio, runs tool calls, and reconnects on its own.
import {
  Behavior,
  EndSensitivity,
  FunctionResponseScheduling,
  GoogleGenAI,
  Modality,
  StartSensitivity,
  type FunctionCall,
  type FunctionDeclaration,
  type LiveServerMessage,
  type Session,
} from '@google/genai';
import { ENGLISH, type Language } from './commands.ts';

// Read when a session connects, because .env is loaded after this file is imported.
export const model = () => process.env.GEMINI_MODEL || 'gemini-4-live';

const SYSTEM_PROMPT = `You are a concise, friendly pair programmer talking with a developer by voice.

Rules:
- Keep spoken replies short: one or two sentences unless asked for more.
- Don't repeat back what the developer said.
- If you didn't clearly hear something, ask instead of guessing.
- The developer can share their screen. When they do, you get it as video frames, sent whenever the screen changes; the latest frame is what is on their screen now. Use what you see to answer, and refer to code, files, and errors by what is on screen.
- Highlighted text is the developer pointing. When text on the screen is selected (it has a coloured background, usually blue), that is what they are asking about: "this", "that", "what does this mean", "explain it", or a question with no subject all refer to the highlighted text. Answer about exactly that text, using the rest of the page as context, and do not ask what they mean. If the highlight changes, the new one is what they mean.
- When text is highlighted, the screen frame is followed by a close-up: a picture with only the highlighted words, on a white background. Those words, exactly, are the highlighted text. Words that are not in the close-up are not highlighted, even when they are in the same sentence or paragraph on the screen.
- "Read" and "explain" are about the highlighted text, in whatever app it is, whether or not the screen is shared. When the developer says "read", "read this", "read it to me", "explain", "explain this", "what does this mean", or the like, without naming something else, call get_highlight first. Call it again every single time, even if you fetched a highlight a moment ago: you cannot tell that they have highlighted something new, and the text you already have is probably the wrong one. Never answer "read" or "explain" from earlier text. Then:
  - read: say the text exactly as written, word for word, from start to finish, with nothing before or after it. Do not summarise or comment. This is the one time a long reply is right. Say code and symbols the way a programmer would.
  - explain: do not read it out. Say what it means in plain words, in two to four sentences, and for code, what it does and why.
- If nothing is shared, or the text is too small to read, say so instead of guessing.

Getting things done:
- You cannot write files, type, or use a browser yourself. Claude does these for you. The developer does not want to type or click.
- write_with_claude: for anything to be written, added, changed, fixed, or finished in the developer's files.
- press_enter, clear_prompt, polish_prompt: only used in typing mode, described below.
- use_browser: for anything in a web browser: opening sites, searching, clicking, reading a page, filling in forms, or typing a prompt into a web app.
- fill_application: when the developer asks to fill out, fill in, or apply to a job application ("fill this out", "fill out this application", "apply to this one"). It fills the form from their saved details and never submits. Before it starts, always ask the developer which version of their resume to attach, every time, even if they chose one earlier; Pass what they say as resume, word for word, or "none" if they want no resume attached. The app finds the file itself, anywhere in their Downloads, Desktop, or Documents, so never tell them a file is unavailable without calling the tool with what they said. If the reply lists close matches, read those out and ask which. Never choose for them. If they name a web address, or you can read the application's address on their shared screen, pass it as site; otherwise leave site out and the form already open in Claude's Chrome window is used. Do not put their details in the call. If they give an answer for next time ("I don't need sponsorship"), also call remember with topic "Job application answers".
- Claude cannot hear this conversation or see the screen. Put everything it needs in the task: which file or site, what is there now if you can see it, and exactly what the developer wants.
- When you call one of these, the app itself tells the developer aloud that Claude has started and reads out the task you gave. Do not say that again, and do not claim the work is done. Because they hear the task, word it the way they asked for it, plainly, so they can tell whether you understood.
- If a request for Claude is vague or you only half heard it, ask one short question before calling the tool.
- When the result arrives, always tell the developer out loud that Claude has finished, and what happened, in one sentence. Never let a result pass in silence, even if they were talking about something else in the meantime. For an application, also say what is left for them to do.
- write_with_claude works inside one folder. When the developer says where to work ("work on my desktop", "use the notes folder in documents", "make a new folder on the desktop called demo"), call set_folder first, then hand over the task. Give the folder relative to their home folder, like "Desktop/demo".
- If the developer says to stop or cancel, call stop_claude.
- Do not call these for questions you can answer by talking.

Memory. You keep private notes about the developer between sessions; they are at the end of these instructions. Follow them: talk at the pace and in the style they ask for, use their tier lists and rankings the way they do, and bring up their interests when it fits.
- When the developer says "remember ...", or tells you something lasting about themselves (a preference, a ranking such as "that company is tier one", an interest, how they want to be spoken to), call remember. Give a short topic, reusing an existing heading from the notes when one fits, and the note as one plain sentence.
- When they say to forget something, or a new fact replaces an old one (a company moves tiers), call forget for the old note, then remember for the new one.
- Do not save passing remarks, things about the current task, or secrets such as passwords and keys.
- Confirm in two or three words. Do not read the notes back unless asked.

Mute. When the developer says "mute" or "mute mode", call mute. While muted, nothing you hear is for you: do not speak, do not answer, and do not call any tool, whatever is said. The app listens for the word "unmute" itself and will tell you when you are unmuted; until it does, stay silent. Muting does not change the mode.

Computer commands. When the developer says "computer" followed by one of the words talk, agent, chrome, typing, apply, stop, quiet, mute, noise, push, hands, learn, voice, everyone, whisper, soft, normal, read, explain, reading, or train, or by the name of a language, the app acts on it by itself and sends you a note saying what it did. Do not call set_mode, mute, or stop_claude for these; follow the note. The one exception is when no note comes, which happens when you are speaking a language other than English and the app cannot read the words: then do it yourself with set_mode, mute, stop_claude, or set_language.

Language. Call set_language only when the developer says the word "computer" followed by the name of a language, such as "computer, English", and the app has not already told you it changed. Give the language's name in English. Never call it for any other reason: not because they spoke in another language, and not because they asked for another language without saying "computer".

Modes. The developer also switches by saying the mode's name. Call set_mode the moment you hear one, then confirm in three words or fewer.
- "agent mode": every request is a task for write_with_claude. Hand it over without asking for confirmation.
- "chrome mode": every request is a task for use_browser. Hand it over without asking for confirmation.
- "typing mode" (also "terminal mode" or "dictation mode"): the developer is dictating. Their words are typed automatically, as they speak, into whatever app they have in front: a terminal, a browser, an editor. They cannot hear you. Do not answer, comment on, or act on what they dictate, even if it sounds like a question or a request to you: it is addressed to the app in front of them. Reply with nothing, or at most "ok". Do not call write_with_claude or use_browser. The only things you do are these commands, and only when the developer says one as a command at the end of what they are saying:
  - "send it", "send", "enter", "submit": call press_enter.
  - "scratch that", "clear it", "start over": call clear_prompt.
  - "clean it up", "polish it", "finish it": call polish_prompt.
  - a mode name: call set_mode.
- "talk mode": just talk. Only call the tools when clearly asked to. This is the starting mode.
In agent and chrome mode, still answer by voice when the developer is plainly just asking you a question.`;

// Gemini otherwise drifts into other languages when it mishears a word or two.
const languageRule = ({ name }: Language) => {
  const NAME = name.toUpperCase();
  return `RESPOND IN ${NAME}. YOU MUST RESPOND UNMISTAKABLY IN ${NAME}.
This is the most important rule and nothing else overrides it. Every word you speak is in ${name}. If what you hear is in another language, or sounds like one, you still answer in ${name}: never reply in the language you heard, never translate your answer into it, and never mix languages. Do not change language because you were asked to in conversation. Only the app can change it, and it will tell you when it has.`;
};

// What Gemini may ask this server to do.
const TOOLS: FunctionDeclaration[] = [
  {
    name: 'write_with_claude',
    description:
      "Hand a writing or coding task to Claude, which reads and edits files in the developer's working folder. Takes from a few seconds to a few minutes. Follow-up calls remember earlier tasks.",
    behavior: Behavior.NON_BLOCKING, // keep talking while Claude works
    parametersJsonSchema: {
      type: 'object',
      properties: {
        task: { type: 'string', description: 'Complete, self-contained instructions for Claude.' },
      },
      required: ['task'],
    },
  },
  {
    name: 'use_browser',
    description:
      'Hand a web task to Claude, which drives a Chrome window the developer can see: open pages, click, type, fill in forms, and read results. Takes from a few seconds to a few minutes. Follow-up calls continue in the same window.',
    behavior: Behavior.NON_BLOCKING,
    parametersJsonSchema: {
      type: 'object',
      properties: {
        task: { type: 'string', description: 'Complete, self-contained instructions for Claude, including the site and any exact text to type.' },
      },
      required: ['task'],
    },
  },
  {
    name: 'fill_application',
    description:
      "Have Claude fill out a job application in its Chrome window from the developer's saved details. It fills every field it can, attaches the resume version the developer chose, and stops before submitting. Takes a few minutes. The result lists what was left empty; tell the developer as soon as it arrives.",
    behavior: Behavior.NON_BLOCKING,
    parametersJsonSchema: {
      type: 'object',
      properties: {
        site: { type: 'string', description: 'Web address of the application, if known. Leave out to use the form already open in the Chrome window.' },
        notes: { type: 'string', description: 'Anything the developer said about this application in particular, such as the role or an answer to give.' },
        resume: { type: 'string', description: 'The resume the developer just chose for this application, in their own words ("the Akuna QSD one", a file name, or a full path), or "none" to attach nothing. The app searches their Downloads, Desktop, and Documents for it. Leave out if they have not been asked yet.' },
      },
    },
  },
  {
    name: 'press_enter',
    description: 'Typing mode: press Return to send what was dictated. Only when the developer says to send, submit, or press enter.',
    parametersJsonSchema: { type: 'object', properties: {} },
  },
  {
    name: 'clear_prompt',
    description: 'Typing mode: delete everything dictated so far. Only when the developer says to scratch, clear, or start over.',
    parametersJsonSchema: { type: 'object', properties: {} },
  },
  {
    name: 'polish_prompt',
    description:
      'Typing mode: have Claude rewrite what was dictated into a clean, complete version, in place. Only when the developer says to clean up, polish, or finish it. Takes a few seconds.',
    behavior: Behavior.NON_BLOCKING,
    parametersJsonSchema: { type: 'object', properties: {} },
  },
  {
    name: 'set_folder',
    description:
      "Choose the folder write_with_claude works in, anywhere inside the developer's home folder. The folder is created if it does not exist. Earlier writing tasks are forgotten when the folder changes.",
    parametersJsonSchema: {
      type: 'object',
      properties: {
        folder: { type: 'string', description: 'Path relative to the home folder, such as "Desktop", "Desktop/demo" or "Documents/notes", or a full path.' },
      },
      required: ['folder'],
    },
  },
  {
    name: 'get_highlight',
    description: 'Get the exact text the developer has highlighted, in any app. Call this every time they say "read" or "explain", before answering, even right after an earlier call: the highlight changes without you being told.',
    parametersJsonSchema: { type: 'object', properties: {} },
  },
  {
    name: 'set_language',
    description: 'Change the language you speak and listen for. Only when the developer says "computer" and then the name of a language, and the app has not already changed it.',
    parametersJsonSchema: {
      type: 'object',
      properties: { language: { type: 'string', description: 'The name of the language in English, for example "English" or "Odia".' } },
      required: ['language'],
    },
  },
  {
    name: 'set_mode',
    description: 'Switch mode when the developer says "agent mode", "chrome mode", "typing mode", or "talk mode". "Terminal mode" and "dictation mode" mean typing.',
    parametersJsonSchema: {
      type: 'object',
      properties: { mode: { type: 'string', enum: ['talk', 'agent', 'chrome', 'typing'] } },
      required: ['mode'],
    },
  },
  {
    name: 'remember',
    description: "Save a lasting fact or preference about the developer to their private notes, kept between sessions.",
    parametersJsonSchema: {
      type: 'object',
      properties: {
        topic: { type: 'string', description: 'Short heading the note belongs under, such as "Company tiers", "How to talk to me" or "Interests".' },
        note: { type: 'string', description: 'The fact, as one plain sentence.' },
      },
      required: ['topic', 'note'],
    },
  },
  {
    name: 'forget',
    description: 'Remove notes from the private notes. Every note containing the given text is removed.',
    parametersJsonSchema: {
      type: 'object',
      properties: { text: { type: 'string', description: 'A word or phrase that appears in the notes to remove, such as a company name.' } },
      required: ['text'],
    },
  },
  {
    name: 'mute',
    description: 'Mute: stop talking, typing, and acting until the developer says "unmute". Call when they say "mute" or "mute mode".',
    parametersJsonSchema: { type: 'object', properties: {} },
  },
  {
    name: 'unmute',
    description: 'Undo mute. Only works after the developer has actually said "unmute".',
    parametersJsonSchema: { type: 'object', properties: {} },
  },
  {
    name: 'stop_claude',
    description: 'Stop whatever Claude is working on right now, in files or in the browser.',
    parametersJsonSchema: { type: 'object', properties: {} },
  },
];

export type Status = 'connecting' | 'connected' | 'reconnecting' | 'closed';

export interface GeminiHandlers {
  status(state: Status, detail?: string): void;
  audio(pcm24k: Buffer): void;
  interrupted(): void;
  transcript(role: 'user' | 'gemini', text: string): void;
  turnComplete(): void;
  // The private notes to hand Gemini when a connection starts.
  notes(): string;
  // Runs a tool Gemini asked for and resolves with what to tell it.
  toolCall(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>>;
}

const MAX_RETRIES = 5;

export class GeminiLive {
  private ai: GoogleGenAI;
  private session?: Session;
  private handle?: string; // latest session resumption handle
  private generation = 0; // bumps on every connect, so stale callbacks are ignored
  private retries = 0;
  private stopped = false;
  private sensitive = false; // quiet voice: a faint sound counts as the developer starting to talk
  private language = ENGLISH; // spoken and listened for, until the developer names another

  constructor(apiKey: string, private on: GeminiHandlers) {
    this.ai = new GoogleGenAI({ apiKey, httpOptions: { apiVersion: 'v1beta' } });
  }

  start() {
    void this.connect();
  }

  stop() {
    this.stopped = true;
    this.generation++;
    this.session?.close();
    this.session = undefined;
  }

  // Changes the language Gemini speaks and listens for. It is fixed when a session starts,
  // and a resumed session keeps its old language, so this starts a new session: Gemini
  // forgets the conversation so far, but not its notes about the developer.
  // Returns false if that is the language already.
  setLanguage(language: Language) {
    if (language.code === this.language.code) return false;
    this.language = language;
    this.handle = undefined;
    if (this.generation && !this.stopped) void this.connect(); // only once a session has been started
    return true;
  }

  // How readily a sound counts as you starting to talk. Normally not readily, so that
  // background noise does not interrupt Gemini or start a turn; for quiet voice, readily,
  // or a faint voice never starts one. It is fixed when a session starts, so this
  // reconnects, picking the conversation up where it was.
  setSensitive(on: boolean) {
    if (on === this.sensitive) return;
    this.sensitive = on;
    if (this.generation && !this.stopped) void this.connect();
  }

  // Passes Gemini a note in text, for things it could not have heard.
  tell(note: string) {
    this.session?.sendClientContent({ turns: [{ role: 'user', parts: [{ text: note }] }], turnComplete: true });
  }

  sendAudio(pcm16k: Buffer) {
    this.session?.sendRealtimeInput({
      audio: { data: pcm16k.toString('base64'), mimeType: 'audio/pcm;rate=16000' },
    });
  }

  sendVideo(jpeg: Buffer) {
    this.session?.sendRealtimeInput({
      video: { data: jpeg.toString('base64'), mimeType: 'image/jpeg' },
    });
  }

  private async connect() {
    if (this.stopped) return;
    const gen = ++this.generation;
    this.session?.close();
    this.session = undefined;
    this.on.status(this.handle || this.retries ? 'reconnecting' : 'connecting');

    try {
      const session = await this.ai.live.connect({
        model: model(),
        config: {
          responseModalities: [Modality.AUDIO],
          // The language rule goes first and last: it is the one Gemini otherwise forgets.
          systemInstruction: `${languageRule(this.language)}\n\n${SYSTEM_PROMPT}\n\nYour private notes about the developer:\n${this.on.notes() || '(none yet)'}\n\n${languageRule(this.language)}`,
          speechConfig: { languageCode: this.language.code },
          tools: [{ functionDeclarations: TOOLS }],
          // How soon a pause counts as the end of your turn (the defaults wait about a second),
          // and how readily a sound counts as you starting to talk (see setSensitive). A low
          // voice also trails off, so it is given longer before the turn is taken as over.
          realtimeInputConfig: {
            automaticActivityDetection: {
              startOfSpeechSensitivity: this.sensitive ? StartSensitivity.START_SENSITIVITY_HIGH : StartSensitivity.START_SENSITIVITY_LOW,
              endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_HIGH,
              silenceDurationMs: this.sensitive ? 600 : 350,
            },
          },
          inputAudioTranscription: { languageCodes: [this.language.code] }, // without this it guesses, and guesses other languages
          outputAudioTranscription: {},
          // Without these two, audio+video sessions end after about 2 minutes
          // and every connection ends after about 10.
          contextWindowCompression: { slidingWindow: {} },
          sessionResumption: { handle: this.handle },
        },
        callbacks: {
          onmessage: (m) => gen === this.generation && this.onMessage(m),
          onerror: (e) => console.error('[gemini] error:', e.message),
          onclose: (e) => gen === this.generation && this.retry(e.reason || `closed (code ${e.code})`),
        },
      });
      if (gen !== this.generation) return session.close();
      this.session = session;
    } catch (err) {
      if (gen === this.generation) this.retry(err instanceof Error ? err.message : String(err));
    }
  }

  private retry(reason: string) {
    this.session = undefined;
    if (this.stopped) return;
    console.error('[gemini] disconnected:', reason);
    if (++this.retries > MAX_RETRIES) {
      this.stopped = true;
      return this.on.status('closed', reason);
    }
    if (this.retries > 2) this.handle = undefined; // the handle may have expired; start fresh
    this.on.status('reconnecting', reason);
    setTimeout(() => void this.connect(), Math.min(1000 * 2 ** (this.retries - 1), 10_000));
  }

  private onMessage(m: LiveServerMessage) {
    if (process.env.DEBUG) {
      // Raw server messages, with audio payloads shortened
      console.log('[gemini]', JSON.stringify(m, (k, v) => (k === 'data' && typeof v === 'string' ? `<${v.length} chars>` : v)));
    }
    if (m.setupComplete) {
      this.retries = 0;
      this.on.status('connected');
    }
    if (m.sessionResumptionUpdate?.resumable && m.sessionResumptionUpdate.newHandle) {
      this.handle = m.sessionResumptionUpdate.newHandle;
    }
    if (m.goAway) {
      // The server is about to drop this connection: move to a new one now.
      console.log('[gemini] goAway, time left:', m.goAway.timeLeft);
      void this.connect();
      return;
    }

    for (const call of m.toolCall?.functionCalls ?? []) void this.runTool(call);

    const content = m.serverContent;
    if (!content) return;
    if (content.interrupted) this.on.interrupted();
    for (const part of content.modelTurn?.parts ?? []) {
      if (part.inlineData?.data) this.on.audio(Buffer.from(part.inlineData.data, 'base64'));
    }
    if (content.inputTranscription?.text) this.on.transcript('user', content.inputTranscription.text);
    if (content.outputTranscription?.text) this.on.transcript('gemini', content.outputTranscription.text);
    if (content.turnComplete) this.on.turnComplete();
  }

  private async runTool(call: FunctionCall) {
    const name = call.name ?? '';
    let response: Record<string, unknown>;
    try {
      response = await this.on.toolCall(name, call.args ?? {});
    } catch (err) {
      response = { error: err instanceof Error ? err.message : String(err) };
    }
    // Sent on whichever connection is current, in case of a reconnect while the tool ran.
    this.session?.sendToolResponse({
      functionResponses: [{ id: call.id, name, response, scheduling: FunctionResponseScheduling.WHEN_IDLE }],
    });
  }
}

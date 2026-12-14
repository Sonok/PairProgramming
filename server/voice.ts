// Voice recognition: tells your voice from other people's, so that in a noisy place only
// you are passed on to Gemini.
//
// A small model (models/speaker.onnx, run on this machine by sherpa-onnx) turns a second
// or so of speech into a list of numbers, an "embedding", that is close for the same
// speaker and far apart for different ones. Learning your voice saves the embedding of
// about twelve seconds of your speech in voiceprint.json. After that, each time someone
// starts talking, the first second is held back and compared with it: if it is you, it
// is sent on and the rest follows live; if not, Gemini gets silence in its place.
//
// Nothing here leaves the machine. voiceprint.json is not in git.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const MODEL = path.join(ROOT, 'models', 'speaker.onnx');
const PRINT = path.join(ROOT, 'voiceprint.json');
const RATE = 16000; // samples a second, as the page sends them

const seconds = (s: number) => Math.round(s * RATE);
const DECIDE = seconds(1); // speech held back before deciding whose it is
const SHORT = seconds(0.5); // less than this is too little to tell
const WINDOW = seconds(1.6); // speech looked at when checking again
const RECHECK = seconds(0.5); // how often it checks again while someone talks
const END = seconds(0.6); // this much silence ends what someone was saying
const RECENT_MS = 4000; // a word too short to tell is taken as yours this soon after you spoke
const LEARN = seconds(12); // speech needed to learn a voice
const PIECE = seconds(3); // learned in pieces this long, then averaged

// How alike two voices must be, from -1 to 1, to count as the same person. PASS starts
// you being heard; KEEP, a little lower, is what it takes to stay heard, so that one odd
// second does not cut you off. Set VOICE_MATCH to move both.
const PASS = Number(process.env.VOICE_MATCH) || 0.5;
const KEEP = PASS - 0.12;

interface Stream {
  acceptWaveform(wave: { samples: Float32Array; sampleRate: number }): void;
  inputFinished(): void;
}
interface Extractor {
  createStream(): Stream;
  isReady(stream: Stream): boolean;
  compute(stream: Stream, external?: boolean): Float32Array;
}

let extractor: Extractor | null | undefined; // null once it has failed to load
function load(): Extractor | null {
  if (extractor !== undefined) return extractor;
  extractor = null;
  if (!existsSync(MODEL)) return null;
  try {
    const sherpa = createRequire(import.meta.url)('sherpa-onnx-node');
    extractor = new sherpa.SpeakerEmbeddingExtractor({ model: MODEL, numThreads: 2, debug: false }) as Extractor;
  } catch (err) {
    console.error('[voice] could not load the model:', err instanceof Error ? err.message : err);
  }
  return extractor;
}

// True when the model is there and loads. Without it there is no voice recognition.
export const voiceAvailable = () => !!load();

// The embedding of some speech, scaled to length 1, or undefined if there is too little.
export function embed(samples: Float32Array): Float32Array | undefined {
  const model = load();
  if (!model) return undefined;
  const stream = model.createStream();
  stream.acceptWaveform({ samples, sampleRate: RATE });
  stream.inputFinished();
  if (!model.isReady(stream)) return undefined;
  return unit(Float32Array.from(model.compute(stream, false)));
}

function unit(v: Float32Array) {
  const length = Math.hypot(...v) || 1;
  return v.map((x) => x / length);
}

// How alike two embeddings are: 1 is identical, 0 is unrelated.
export function alike(a: Float32Array, b: Float32Array) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

// The page sends 16-bit samples, with everything that is not speech already set to zero.
const isSilent = (pcm: Buffer) => pcm.every((byte) => byte === 0);
function toFloat(chunks: Buffer[]) {
  const out = new Float32Array(chunks.reduce((n, c) => n + c.length / 2, 0));
  let at = 0;
  for (const c of chunks) for (let i = 0; i + 1 < c.length; i += 2) out[at++] = c.readInt16LE(i) / 0x8000;
  return out;
}

// Your saved voice, if it has been learned (and by this model).
export function voiceprint(): Float32Array | undefined {
  try {
    const saved = JSON.parse(readFileSync(PRINT, 'utf8')) as { model: string; embedding: number[] };
    return saved.model === path.basename(MODEL) ? Float32Array.from(saved.embedding) : undefined;
  } catch {
    return undefined;
  }
}
export function forgetVoice() {
  rmSync(PRINT, { force: true });
}

// Learning a voice: give it the mic as it comes in until `done` is true, then call finish.
export class Enrolment {
  private speech: Buffer[] = [];
  private samples = 0;

  add(pcm: Buffer) {
    if (isSilent(pcm)) return;
    this.speech.push(Buffer.from(pcm));
    this.samples += pcm.length / 2;
  }
  // From 0 to 1: how much of the speech it needs has been heard.
  get progress() {
    return Math.min(1, this.samples / LEARN);
  }
  get done() {
    return this.samples >= LEARN;
  }
  // Saves the voice and returns it. Throws if it could not be worked out.
  finish(): Float32Array {
    const all = toFloat(this.speech);
    const pieces: Float32Array[] = [];
    for (let at = 0; at + PIECE <= all.length; at += PIECE) {
      const piece = embed(all.subarray(at, at + PIECE));
      if (piece) pieces.push(piece);
    }
    if (!pieces.length) throw new Error('Too little speech to learn a voice from.');
    const mean = unit(pieces[0].map((_, i) => pieces.reduce((sum, p) => sum + p[i], 0) / pieces.length));
    writeFileSync(PRINT, JSON.stringify({ model: path.basename(MODEL), learned: new Date().toISOString(), embedding: [...mean] }));
    return mean;
  }
}

// Passes on only the speech that sounds like `print`. Give it each piece of mic audio as
// it arrives; it returns what to send to Gemini in its place, which is nothing while it
// is still deciding, and then everything it held back at once.
export class VoiceMatcher {
  private state: 'idle' | 'deciding' | 'you' | 'other' = 'idle';
  private held: Buffer[] = []; // heard but not yet sent on
  private heldSpeech = 0;
  private recent: Buffer[] = []; // the latest speech, for checking again
  private recentSpeech = 0;
  private sinceCheck = 0;
  private quiet = 0; // silent samples in a row
  private misses = 0;
  private lastYou = 0; // when speech was last found to be yours

  constructor(
    private print: Float32Array,
    private onScore: (score: number | undefined, you: boolean) => void = () => {},
  ) {}

  feed(pcm: Buffer): Buffer[] {
    const silent = isSilent(pcm);
    const count = pcm.length / 2;
    this.quiet = silent ? this.quiet + count : 0;

    if (this.state === 'idle') {
      if (silent) return [pcm];
      this.state = 'deciding';
      this.held = [Buffer.from(pcm)];
      this.heldSpeech = count;
      return [];
    }
    if (this.state === 'deciding') {
      this.held.push(Buffer.from(pcm));
      if (!silent) this.heldSpeech += count;
      return this.heldSpeech >= DECIDE || this.quiet >= END ? this.decide() : [];
    }
    if (this.quiet >= END) {
      this.state = 'idle';
      return [pcm];
    }
    if (!silent) {
      this.remember(pcm);
      this.sinceCheck += count;
      if (this.sinceCheck >= RECHECK && this.recentSpeech >= DECIDE) this.checkAgain();
    }
    return [this.state === 'you' ? pcm : Buffer.alloc(pcm.length)];
  }

  private remember(pcm: Buffer) {
    this.recent.push(Buffer.from(pcm));
    this.recentSpeech += pcm.length / 2;
    while (this.recentSpeech - this.recent[0].length / 2 >= WINDOW) this.recentSpeech -= this.recent.shift()!.length / 2;
  }

  // The start of what someone said has been held back; now it is sent on, or silenced.
  private decide(): Buffer[] {
    const held = this.held;
    const spoken = held.filter((pcm) => !isSilent(pcm));
    let you: boolean;
    let score: number | undefined;
    if (this.heldSpeech < SHORT) {
      you = Date.now() - this.lastYou < RECENT_MS; // a "yes" or "stop": goes by who was just talking
    } else {
      const voice = embed(toFloat(spoken));
      score = voice ? alike(voice, this.print) : undefined;
      you = score !== undefined && score >= PASS;
    }
    if (you) this.lastYou = Date.now();
    this.onScore(score, you);
    this.held = [];
    this.recent = [];
    this.recentSpeech = 0;
    for (const pcm of spoken) this.remember(pcm);
    this.sinceCheck = 0;
    this.misses = 0;
    this.state = this.quiet >= END ? 'idle' : you ? 'you' : 'other';
    return you ? held : held.map((pcm) => Buffer.alloc(pcm.length));
  }

  // Someone is still talking: is it still (or now) you?
  private checkAgain() {
    this.sinceCheck = 0;
    const voice = embed(toFloat(this.recent));
    if (!voice) return;
    const score = alike(voice, this.print);
    if (this.state === 'you') {
      this.misses = score < KEEP ? this.misses + 1 : 0;
      if (this.misses >= 2) this.state = 'other'; // twice running: someone else has taken over
    } else if (score >= PASS) {
      this.state = 'you';
    }
    if (this.state === 'you') this.lastYou = Date.now();
    this.onScore(score, this.state === 'you');
  }
}

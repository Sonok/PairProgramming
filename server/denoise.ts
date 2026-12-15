// Cleans up the mic for quiet voice and train mode: a low voice, in a quiet place or a
// loud one. A small model (models/denoise.onnx, GTCRN, run on this machine by sherpa-onnx)
// takes the noise out and leaves the speech. What is left is how it tells when you are
// talking: with the room, the keyboard, and the engine gone, anything still there is a
// voice, however faint. That is turned up to a normal speaking level, and the rest is
// sent as silence, so Gemini can tell where your sentences end.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const MODEL = path.join(import.meta.dirname, '..', 'models', 'denoise.onnx');
const RATE = 16000;
const LEVEL = 0.1; // the cleaned voice is turned up to about this (a normal voice is 0.05 to 0.2)
const MOST = 10; // but never by more than this many times: past that it is the leftover noise being turned up
const FLOOR = 0.0025; // what is left under this is the noise that got through, not a voice
const ABOVE = 3; // and a voice is at least this many times what the noise leaves behind
const ONSET = 3; // pieces in a row over that before it counts as you talking (a piece is 40 ms), so a key press does not
const GRACE = 40; // pieces sent on whatever they hold after you click to talk: you are about to
const HOLD = 15; // pieces sent on after the last one that did, so the ends of words are kept
const UNKNOWN = 4; // how much it is turned up before your voice has been heard

interface Model {
  run(audio: { samples: Float32Array; sampleRate: number }): { samples: Float32Array };
  reset(): void;
}

let model: Model | null | undefined; // null once it has failed to load
function load(): Model | null {
  if (model !== undefined) return model;
  model = null;
  if (!existsSync(MODEL)) return null;
  try {
    const sherpa = createRequire(import.meta.url)('sherpa-onnx-node');
    model = new sherpa.OnlineSpeechDenoiser({ model: { gtcrn: { model: MODEL }, numThreads: 1, debug: false } }) as Model;
  } catch (err) {
    console.error('[denoise] could not load the model:', err instanceof Error ? err.message : err);
  }
  return model;
}

// True when the model is there and loads. Without it train mode sends the mic as it is.
export const cleanerAvailable = () => !!load();

export class Cleaner {
  private voice = 0; // how loud the cleaned voice has been lately
  private run = 0; // pieces in a row with a voice in them
  private open = 0; // pieces still to send after the last one with a voice
  private before?: Buffer; // the piece before this one, sent too when you start talking
  private left = 0; // how loud what the noise leaves behind has been lately

  // Runs the model over 16-bit mic audio and returns what is left, and how loud it is.
  private denoise(pcm: Buffer) {
    const samples = new Float32Array(pcm.length / 2);
    for (let i = 0; i < samples.length; i++) samples[i] = pcm.readInt16LE(i * 2) / 0x8000;
    const out = load()!.run({ samples, sampleRate: RATE }).samples;
    let sum = 0;
    for (const s of out) sum += s * s;
    return { out, level: out.length ? Math.sqrt(sum / out.length) : 0 };
  }

  // The mic while the talk button is off. None of this is you, so it is the best
  // measure there is of what the noise around you leaves behind after cleaning, and a
  // voice is then whatever stands clear of that. Nothing is sent on.
  listen(pcm: Buffer) {
    if (!load()) return;
    const { level } = this.denoise(pcm);
    this.left += (level - this.left) * 0.05;
  }

  // You clicked to talk, so you are about to: everything is sent on for a moment,
  // whether or not a voice has been found in it yet.
  start() {
    this.open = GRACE;
    this.run = 0;
  }

  // Takes 16-bit mic audio and returns it cleaned and turned up. What comes back can be
  // a little shorter or longer than what went in, since the model works in its own steps.
  clean(pcm: Buffer): Buffer {
    if (!load()) return pcm;
    const { out, level } = this.denoise(pcm);
    // Follows your voice up quickly and down slowly, so the gaps between words do not
    // pull the level down and get the leftover noise turned up.
    this.run = level > Math.max(FLOOR, this.left * ABOVE) ? this.run + 1 : 0;
    const talking = this.run >= ONSET || (this.open > 0 && this.run > 0);
    if (talking) this.voice += (level - this.voice) * (level > this.voice ? 0.3 : 0.02);
    const times = this.voice ? Math.min(MOST, Math.max(1, LEVEL / this.voice)) : UNKNOWN;
    const cleaned = Buffer.alloc(out.length * 2);
    for (let i = 0; i < out.length; i++) cleaned.writeInt16LE(Math.max(-0x8000, Math.min(0x7fff, Math.round(out[i] * times * 0x8000))), i * 2);
    // With no button to say so, what is heard between your words is the noise's leftovers.
    if (!talking && !this.run) this.left += (level - this.left) * 0.01;
    const starting = talking && !this.open && this.before;
    const before = this.before;
    this.before = cleaned;
    if (talking) this.open = HOLD;
    else if (this.open) this.open--;
    else return Buffer.alloc(cleaned.length); // nobody is talking: silence
    return starting ? Buffer.concat([before!, cleaned]) : cleaned;
  }
}

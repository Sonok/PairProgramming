// Cleans up the mic for train mode: a low voice in a loud place. A small model
// (models/denoise.onnx, GTCRN, run on this machine by sherpa-onnx) takes the noise out
// and leaves the speech, and what is left is turned up to a normal speaking level.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const MODEL = path.join(import.meta.dirname, '..', 'models', 'denoise.onnx');
const RATE = 16000;
const LEVEL = 0.1; // the cleaned voice is turned up to about this (a normal voice is 0.05 to 0.2)
const MOST = 10; // but never by more than this many times: past that it is the leftover noise being turned up
const FLOOR = 0.003; // what is left under this is the noise that got through, and says nothing about your voice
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

  // Call when you start talking again: what came before has nothing to do with this.
  reset() {
    load()?.reset();
  }

  // Takes 16-bit mic audio and returns it cleaned and turned up. What comes back can be
  // a little shorter or longer than what went in, since the model works in its own steps.
  clean(pcm: Buffer): Buffer {
    const denoiser = load();
    if (!denoiser) return pcm;
    const samples = new Float32Array(pcm.length / 2);
    for (let i = 0; i < samples.length; i++) samples[i] = pcm.readInt16LE(i * 2) / 0x8000;
    const out = denoiser.run({ samples, sampleRate: RATE }).samples;
    let sum = 0;
    for (const s of out) sum += s * s;
    const level = out.length ? Math.sqrt(sum / out.length) : 0;
    // Follows your voice up quickly and down slowly, so the gaps between words do not
    // pull the level down and get the leftover noise turned up.
    if (level > FLOOR) this.voice += (level - this.voice) * (level > this.voice ? 0.3 : 0.02);
    const times = this.voice ? Math.min(MOST, Math.max(1, LEVEL / this.voice)) : UNKNOWN;
    const cleaned = Buffer.alloc(out.length * 2);
    for (let i = 0; i < out.length; i++) cleaned.writeInt16LE(Math.max(-0x8000, Math.min(0x7fff, Math.round(out[i] * times * 0x8000))), i * 2);
    return cleaned;
  }
}

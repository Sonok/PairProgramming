// Noise gate for the mic. Steady background noise (a fan, a hum, a room) is replaced with
// silence, so Gemini hears where your sentences start and stop instead of one long noise.
// It learns the noise level by itself and lets through anything clearly louder than it,
// except beeps: a pure tone does not open the gate, however loud it is.
const OPEN_AT = 3; // times louder than the noise counts as speech
const QUIETEST = 0.006; // never treat anything below this as speech (full scale is 1)
const HOLD = 12; // chunks kept open after the last loud one (about half a second)
const LEAD = 3; // chunks from just before speech that are sent too, so first sounds are kept

// True for a beep or other pure tone: the wave crosses zero at an even pace. In a voice
// the gaps between crossings vary a lot.
function isTone(chunk) {
  const gaps = [];
  let last = -1;
  for (let i = 1; i < chunk.length; i++) {
    if (chunk[i - 1] < 0 && chunk[i] >= 0) {
      if (last >= 0) gaps.push(i - last);
      last = i;
    }
  }
  if (gaps.length < 6) return false;
  const mean = gaps.reduce((a, b) => a + b) / gaps.length;
  const spread = Math.sqrt(gaps.reduce((a, b) => a + (b - mean) ** 2, 0) / gaps.length);
  return spread / mean < 0.2;
}

export function createGate() {
  let noise = 0.01; // running estimate of the background level
  let open = 0; // chunks left before closing
  let before = []; // the last few chunks heard while closed

  // Takes one chunk of 16-bit samples and returns the chunks to send in its place.
  return (chunk) => {
    let sum = 0;
    for (const s of chunk) sum += s * s;
    const level = Math.sqrt(sum / chunk.length) / 0x8000;
    const loud = level > Math.max(noise * OPEN_AT, QUIETEST) && !isTone(chunk);
    // The estimate falls quickly and rises slowly, and barely rises at all while you talk.
    noise = Math.max(0.0005, level < noise ? (noise + level) / 2 : noise + (level - noise) * (open ? 0.0005 : 0.02));

    if (loud) {
      const out = open ? [chunk] : [...before, chunk];
      before = [];
      open = HOLD;
      return out;
    }
    if (open) {
      open--;
      return [chunk];
    }
    before.push(chunk);
    if (before.length > LEAD) before.shift();
    return [new Int16Array(chunk.length)];
  };
}
